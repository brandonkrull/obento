// The archive, as one person sees it: Dovecot over IMAP, signed in with their own name and password, so
// Dovecot's rules decide what they may do (read, search, mark read and starred, and change only Drafts).
// One connection per request; the sorted list of a folder is kept for a minute so paging stays quick.

import { ImapFlow, type FetchMessageObject, type MessageAddressObject } from "imapflow";
import { simpleParser, type AddressObject } from "mailparser";
import type { Credentials } from "@/mail/session";
import type { SearchTerm } from "@/mail/search";
import type { Address, Attachment, MessagePage, MessageSummary, MessageView, RawFolder } from "@/mail/types";
import type { Seen } from "@/mail/contacts";
import { DRAFTS, EVERYTHING } from "@/mail/folders";
import { noteIfSlow } from "./slow";

export const PAGE_SIZE = 50;
/** How many of the newest sent and received messages the address suggestions are worked out from. */
const CONTACT_MESSAGES = 3000;
const SORT_CACHE_MS = 60_000;

export class SignInRefused extends Error {}
export class ArchiveUnavailable extends Error {}
export class NotFound extends Error {}

interface ImapAtom { readonly type: "ATOM" | "STRING"; readonly value: string }
type ImapAttribute = ImapAtom | ImapAttribute[];

// SORT and PREVIEW, which ImapFlow has no method for, go through its own command runner (exec, not in its
// published types). The untagged handlers receive Dovecot's answers; next() lets ImapFlow carry on with the
// next command. Pinned with ImapFlow's version, and covered by the tests against Dovecot (dev/).
interface CommandRunner {
  exec(
    command: string,
    attributes: ImapAttribute[],
    options: { untagged: Record<string, (untagged: { attributes?: unknown[] }) => Promise<void>> },
  ): Promise<{ next(): void }>;
}

function runner(client: ImapFlow): CommandRunner {
  return client as unknown as CommandRunner;
}

const sortCache = new Map<string, { readonly at: number; readonly uids: readonly number[] }>();

function criteria(terms: readonly SearchTerm[]): ImapAttribute[] {
  if (terms.length === 0) return [{ type: "ATOM", value: "ALL" }];
  return terms.flatMap((term): ImapAttribute[] => {
    switch (term.kind) {
      case "unread":
        return [{ type: "ATOM", value: "UNSEEN" }];
      case "starred":
        return [{ type: "ATOM", value: "FLAGGED" }];
      default:
        return [{ type: "ATOM", value: term.kind.toUpperCase() }, { type: "STRING", value: term.value }];
    }
  });
}

function address(entry: MessageAddressObject | undefined): Address | null {
  if (entry?.address === undefined) return null;
  return { name: entry.name ?? "", address: entry.address };
}

function addresses(list: readonly MessageAddressObject[] | undefined): Address[] {
  return (list ?? []).map(address).filter((a): a is Address => a !== null);
}

function parsedAddresses(value: AddressObject | AddressObject[] | undefined): Address[] {
  const groups = value === undefined ? [] : Array.isArray(value) ? value : [value];
  return groups.flatMap((group) => group.value).flatMap((entry) =>
    entry.group ? entry.group.map((g) => ({ name: g.name, address: g.address ?? "" })) : [{ name: entry.name, address: entry.address ?? "" }],
  ).filter((a) => a.address !== "");
}

function summary(message: FetchMessageObject, preview: string): MessageSummary {
  const envelope = message.envelope;
  return {
    uid: message.uid,
    from: address(envelope?.from?.[0]),
    to: addresses(envelope?.to),
    subject: envelope?.subject?.trim() || "(no subject)",
    arrived: message.internalDate instanceof Date ? message.internalDate.getTime() : Date.parse(String(message.internalDate ?? "")) || 0,
    seen: message.flags?.has("\\Seen") ?? false,
    flagged: message.flags?.has("\\Flagged") ?? false,
    preview,
  };
}

function references(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === "string") return value.split(/\s+/).filter(Boolean);
  return [];
}

export class Archive {
  private constructor(
    private readonly client: ImapFlow,
    private readonly person: string,
  ) {}

  /** Signs in as the person; SignInRefused when Dovecot says no, ArchiveUnavailable when it can't be reached. */
  public static async open(host: string, port: number, credentials: Credentials): Promise<Archive> {
    const started = performance.now();
    const client = new ImapFlow({
      host,
      port,
      secure: false,
      doSTARTTLS: false, // Docker's network only; Traefik adds TLS for mail apps outside
      auth: { user: credentials.person, pass: credentials.password },
      logger: false,
      connectionTimeout: 10_000,
      socketTimeout: 60_000,
      disableAutoIdle: true,
    });
    client.on("error", () => undefined); // a dropped connection fails the request in progress instead
    try {
      await client.connect();
    } catch (error) {
      const refused = (error as { authenticationFailed?: boolean }).authenticationFailed === true;
      if (refused) throw new SignInRefused();
      throw new ArchiveUnavailable(error instanceof Error ? error.message : String(error));
    } finally {
      noteIfSlow("archive sign-in", started, { person: credentials.person });
    }
    return new Archive(client, credentials.person);
  }

  public async close(): Promise<void> {
    try {
      await this.client.logout();
    } catch {
      this.client.close();
    }
  }

  /** The folders, with messages counted only where counted(folder) says: counting All mail, a virtual folder
   * over every account, makes Dovecot catch up on each account's newest mail first. */
  public async folders(counted: (folder: Pick<RawFolder, "path" | "specialUse">) => boolean): Promise<RawFolder[]> {
    const started = performance.now();
    const list = await this.client.list();
    const folders = await Promise.all(
      list.map(async (box) => {
        const specialUse = box.specialUse ?? null;
        const selectable = !box.flags.has("\\Noselect") && !box.flags.has("\\NonExistent");
        const count = selectable && counted({ path: box.path, specialUse }) ? await this.client.status(box.path, { messages: true }) : null;
        return { path: box.path, specialUse, selectable, messages: count ? (count.messages ?? null) : null };
      }),
    );
    noteIfSlow("archive folders", started, { person: this.person });
    return folders;
  }

  /** The folder's UIDs matching the terms, newest arrival first. */
  private async sorted(folder: string, terms: readonly SearchTerm[]): Promise<readonly number[]> {
    const key = JSON.stringify([this.person, folder, terms, this.client.mailbox ? this.client.mailbox.exists : 0, this.client.mailbox ? this.client.mailbox.uidNext : 0]);
    // Flags change without new mail, so a search by flag is always asked afresh.
    const cacheable = terms.every((term) => term.kind !== "unread" && term.kind !== "starred");
    const cached = cacheable ? sortCache.get(key) : undefined;
    if (cached !== undefined && Date.now() - cached.at < SORT_CACHE_MS) return cached.uids;
    const uids: number[] = [];
    const response = await runner(this.client).exec(
      "UID SORT",
      [[{ type: "ATOM", value: "REVERSE" }, { type: "ATOM", value: "ARRIVAL" }], { type: "ATOM", value: "UTF-8" }, ...criteria(terms)],
      {
        untagged: {
          SORT: async (untagged) => {
            for (const attribute of untagged.attributes ?? []) uids.push(Number((attribute as { value?: unknown }).value));
          },
        },
      },
    );
    response.next();
    for (const [stale, entry] of sortCache) if (Date.now() - entry.at >= SORT_CACHE_MS) sortCache.delete(stale);
    if (cacheable) sortCache.set(key, { at: Date.now(), uids });
    return uids;
  }

  public async page(folder: string, terms: readonly SearchTerm[], page: number): Promise<MessagePage> {
    const started = performance.now();
    const lock = await this.lock(folder, true);
    try {
      const uids = await this.sorted(folder, terms);
      const pages = Math.max(1, Math.ceil(uids.length / PAGE_SIZE));
      const current = Math.min(Math.max(1, page), pages);
      const wanted = uids.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
      if (wanted.length === 0) return { messages: [], total: uids.length, page: current, pages };
      const previews = await this.previews(wanted);
      const fetched = await this.client.fetchAll(wanted.join(","), { uid: true, envelope: true, flags: true, internalDate: true }, { uid: true });
      const byUid = new Map(fetched.map((message) => [message.uid, message]));
      const messages = wanted.flatMap((uid) => {
        const message = byUid.get(uid);
        return message ? [summary(message, previews.get(uid) ?? "")] : [];
      });
      return { messages, total: uids.length, page: current, pages };
    } finally {
      lock.release();
      noteIfSlow("archive list", started, { person: this.person, folder, searched: terms.length });
    }
  }

  /** Dovecot's short text preview of each message (PREVIEW, RFC 8970), which it keeps in its cache. */
  private async previews(uids: readonly number[]): Promise<Map<number, string>> {
    const found = new Map<number, string>();
    const response = await runner(this.client).exec(
      "UID FETCH",
      [{ type: "ATOM", value: uids.join(",") }, [{ type: "ATOM", value: "UID" }, { type: "ATOM", value: "PREVIEW" }]],
      {
        untagged: {
          FETCH: async (untagged) => {
            const list = untagged.attributes?.[1];
            if (!Array.isArray(list)) return;
            let uid = 0;
            let preview = "";
            for (let i = 0; i + 1 < list.length; i += 2) {
              const name = String((list[i] as { value?: unknown }).value ?? "").toUpperCase();
              const value = (list[i + 1] as { value?: unknown } | null)?.value;
              if (name === "UID") uid = Number(value);
              if (name === "PREVIEW" && value !== undefined && value !== null) preview = Buffer.isBuffer(value) ? value.toString("utf8") : String(value);
            }
            if (uid) found.set(uid, preview.replace(/\s+/g, " ").trim());
          },
        },
      },
    );
    response.next();
    return found;
  }

  /** Who the person's newest mail went to (what they sent, from one of `own`) and came from, for address
   * suggestions (src/mail/contacts.ts). */
  public async contactsSeen(own: readonly string[]): Promise<Seen[]> {
    const started = performance.now();
    const lock = await this.lock(EVERYTHING, true);
    try {
      const newest = await this.sorted(EVERYTHING, []);
      const query = own.length === 1 ? { from: own[0] } : { or: own.map((address) => ({ from: address })) };
      const sentUids = own.length === 0 ? [] : (await this.client.search(query, { uid: true })) || [];
      const isSent = new Set(sentUids);
      const sent = newest.filter((uid) => isSent.has(uid)).slice(0, CONTACT_MESSAGES);
      const received = newest.filter((uid) => !isSent.has(uid)).slice(0, CONTACT_MESSAGES);
      const seen: Seen[] = [];
      const wanted = [...sent, ...received];
      if (wanted.length > 0) {
        for await (const message of this.client.fetch(wanted.join(","), { uid: true, envelope: true, internalDate: true }, { uid: true })) {
          const at = message.internalDate instanceof Date ? message.internalDate.getTime() : 0;
          const envelope = message.envelope;
          seen.push(
            isSent.has(message.uid)
              ? { sent: true, at, people: [...addresses(envelope?.to), ...addresses(envelope?.cc)] }
              : { sent: false, at, people: addresses(envelope?.from) },
          );
        }
      }
      noteIfSlow("archive contacts", started, { person: this.person, messages: seen.length });
      return seen;
    } finally {
      lock.release();
    }
  }

  private async lock(folder: string, readOnly: boolean) {
    try {
      return await this.client.getMailboxLock(folder, { readOnly });
    } catch {
      throw new NotFound(`No folder ${folder}`);
    }
  }

  private async source(uid: number): Promise<{ raw: Buffer; flags: Set<string>; arrived: number }> {
    const message = await this.client.fetchOne(String(uid), { uid: true, source: true, flags: true, internalDate: true }, { uid: true });
    if (!message || !message.source) throw new NotFound(`No message ${uid}`);
    const arrived = message.internalDate instanceof Date ? message.internalDate.getTime() : 0;
    return { raw: message.source, flags: message.flags ?? new Set(), arrived };
  }

  /** The whole message, read (and marked read: the archive's own flag, Gmail's stays as it was). */
  public async message(folder: string, uid: number): Promise<MessageView> {
    const started = performance.now();
    const lock = await this.lock(folder, false);
    try {
      const { raw, flags, arrived } = await this.source(uid);
      if (!flags.has("\\Seen")) await this.client.messageFlagsAdd(String(uid), ["\\Seen"], { uid: true }).catch(() => false);
      return await parse(raw, folder, uid, flags.has("\\Flagged"), arrived);
    } finally {
      lock.release();
      noteIfSlow("archive message", started, { person: this.person, folder });
    }
  }

  /** The raw message, for a reply, a forward's attachments or an attachment download. */
  public async raw(folder: string, uid: number): Promise<Buffer> {
    const lock = await this.lock(folder, true);
    try {
      return (await this.source(uid)).raw;
    } finally {
      lock.release();
    }
  }

  public async setFlag(folder: string, uid: number, flag: "\\Seen" | "\\Flagged", on: boolean): Promise<void> {
    const lock = await this.lock(folder, false);
    try {
      if (on) await this.client.messageFlagsAdd(String(uid), [flag], { uid: true });
      else await this.client.messageFlagsRemove(String(uid), [flag], { uid: true });
    } finally {
      lock.release();
    }
  }

  /** Saves a draft in Drafts (the one folder people can change), replacing an earlier version. Its new UID. */
  public async saveDraft(raw: Buffer, replaces: number | null): Promise<number | null> {
    const saved = await this.client.append(DRAFTS, raw, ["\\Draft", "\\Seen"]);
    if (replaces !== null) await this.deleteDraft(replaces);
    return saved && typeof saved.uid === "number" ? saved.uid : null;
  }

  public async deleteDraft(uid: number): Promise<void> {
    const lock = await this.lock(DRAFTS, false);
    try {
      await this.client.messageDelete(String(uid), { uid: true });
    } finally {
      lock.release();
    }
  }
}

/** A raw message as the app shows it. */
export async function parse(raw: Buffer, folder: string, uid: number, flagged: boolean, arrived: number): Promise<MessageView> {
  const mail = await simpleParser(raw, { skipHtmlToText: false, skipTextLinks: true });
  const inline = mail.attachments
    .filter((part) => part.contentId && part.contentType.startsWith("image/") && part.size <= 5_000_000)
    .map((part) => ({ contentId: part.contentId ?? "", contentType: part.contentType, base64: part.content.toString("base64") }));
  const inlineIds = new Set(inline.map((image) => image.contentId));
  const attachments: Attachment[] = mail.attachments
    .map((part, index) => ({ part, index }))
    .filter(({ part }) => !(part.related && part.contentId && inlineIds.has(part.contentId)))
    // An invitation's own calendar part (not a file someone attached): the invitation card shows it.
    .filter(({ part }) => !(part.contentType === "text/calendar" && !part.filename))
    .map(({ part, index }) => ({
      index,
      filename: part.filename ?? `attachment-${index + 1}`,
      contentType: part.contentType,
      size: part.size,
    }));
  // An invitation's calendar part: text/calendar (Google, Outlook, Apple) or an attached .ics.
  const calendarPart = mail.attachments.find((part) => part.contentType === "text/calendar")
    ?? mail.attachments.find((part) => part.contentType === "application/ics" || /\.ics$/i.test(part.filename ?? ""));
  const calendarText = calendarPart && calendarPart.size <= 1_000_000 ? calendarPart.content.toString("utf8") : null;
  return {
    uid,
    folder,
    invite: calendarText !== null && /BEGIN:VEVENT/.test(calendarText) ? calendarText : null,
    messageId: mail.messageId ?? null,
    references: references(mail.references),
    from: parsedAddresses(mail.from)[0] ?? null,
    to: parsedAddresses(mail.to),
    cc: parsedAddresses(mail.cc),
    replyTo: parsedAddresses(mail.replyTo),
    subject: mail.subject?.trim() || "(no subject)",
    date: mail.date?.getTime() ?? arrived,
    flagged,
    text: mail.text ?? "",
    html: typeof mail.html === "string" ? mail.html : null,
    inline,
    attachments,
  };
}

/** One attachment of a raw message, by its place among the message's parts. */
export async function attachmentOf(raw: Buffer, index: number): Promise<{ filename: string; contentType: string; content: Buffer } | null> {
  const mail = await simpleParser(raw, { skipHtmlToText: true, skipTextLinks: true, skipTextToHtml: true });
  const part = mail.attachments[index];
  if (part === undefined) return null;
  return { filename: part.filename ?? `attachment-${index + 1}`, contentType: part.contentType, content: part.content };
}
