import { ComposeForm, type ComposeStart } from "@/components/ComposeForm";
import { Shell } from "@/components/Shell";
import { Unavailable } from "@/components/Unavailable";
import { sendingAddresses } from "@/mail/accounts";
import { formatAddresses, startReply, type ReplyMode } from "@/mail/compose";
import { DRAFTS } from "@/mail/folders";
import type { Credentials } from "@/mail/session";
import type { Account } from "@/mail/types";
import { parse, type Archive } from "@/server/archive";
import { liveMessage } from "@/server/live";
import { forPerson } from "@/server/pages";

export const dynamic = "force-dynamic";

interface Query {
  readonly mode?: string;
  /** Replying to a message in the archive: its folder and uid. */
  readonly folder?: string;
  readonly uid?: string;
  /** Replying to a live message: its account, id and conversation. */
  readonly account?: string;
  readonly id?: string;
  readonly thread?: string;
  readonly draft?: string;
  readonly to?: string;
  readonly cc?: string;
  readonly bcc?: string;
  readonly subject?: string;
  readonly body?: string;
  readonly saved?: string;
}

const MODES = new Set<ReplyMode>(["reply", "all", "forward"]);

function heading(mode: ReplyMode): string {
  return mode === "forward" ? "Forward" : "Reply";
}

/** What the form starts with: a draft being finished, a reply or forward, or a new message. */
async function startFor(query: Query, credentials: Credentials, accounts: readonly Account[], archive: () => Promise<Archive>): Promise<ComposeStart> {
  const addresses = sendingAddresses(accounts);
  const blank: ComposeStart = {
    addresses,
    from: addresses[0] ?? "",
    // A message started elsewhere (Chat's "open it in the mail app" link) arrives filled in.
    to: query.to ?? "",
    cc: query.cc ?? "",
    bcc: query.bcc ?? "",
    subject: query.subject ?? "",
    body: query.body ?? "",
    inReplyTo: null,
    references: [],
    source: null,
    sourceAttachments: [],
    draftUid: null,
    back: null,
    heading: "New message",
  };
  const mode = query.mode as ReplyMode;

  const draftUid = Number(query.draft);
  if (Number.isSafeInteger(draftUid) && draftUid > 0) {
    const draft = await (await archive()).message(DRAFTS, draftUid);
    return {
      ...blank,
      from: draft.from?.address ?? blank.from,
      to: formatAddresses(draft.to),
      cc: formatAddresses(draft.cc),
      subject: draft.subject === "(no subject)" ? "" : draft.subject,
      body: draft.text,
      inReplyTo: draft.references.at(-1) ?? null,
      references: draft.references,
      source: { kind: "archive", folder: DRAFTS, uid: draftUid },
      sourceAttachments: draft.attachments,
      draftUid,
      heading: "Draft",
    };
  }

  const live = query.account !== undefined && accounts.some((a) => a.folder === query.account);
  if (live && query.account && query.id && /^\d{1,20}$/.test(query.id) && MODES.has(mode)) {
    const message = await liveMessage(credentials, query.account, query.id);
    const original = await parse(Buffer.from(message.raw, "base64"), query.account, 0, message.flagged, message.arrived * 1000);
    const draft = startReply(original, mode, accounts);
    const back = query.thread && /^\d{1,20}$/.test(query.thread) ? `/c/${encodeURIComponent(query.account)}/${query.thread}` : null;
    return {
      ...blank,
      ...draft,
      from: draft.from || blank.from,
      source: mode === "forward" ? { kind: "live", account: query.account, id: query.id } : null,
      sourceAttachments: mode === "forward" ? original.attachments : [],
      back,
      heading: heading(mode),
    };
  }

  const uid = Number(query.uid);
  if (query.folder && Number.isSafeInteger(uid) && uid > 0 && MODES.has(mode)) {
    const original = await (await archive()).message(query.folder, uid);
    const draft = startReply(original, mode, accounts);
    return {
      ...blank,
      ...draft,
      from: draft.from || blank.from,
      source: mode === "forward" ? { kind: "archive", folder: query.folder, uid } : null,
      sourceAttachments: mode === "forward" ? original.attachments : [],
      heading: heading(mode),
    };
  }
  return blank;
}

export default async function WritePage({ searchParams }: { readonly searchParams: Promise<Query> }) {
  const query = await searchParams;
  const loaded = await forPerson(async ({ credentials, accounts, folders, archive }) => ({
    person: credentials.person,
    accounts,
    folders,
    start: await startFor(query, credentials, accounts, archive),
  }));
  if (!loaded.ok) return <Unavailable />;
  const { person, accounts, folders, start } = loaded.value;
  return (
    <Shell person={person} folders={folders} accounts={accounts} current={null}>
      {query.saved !== undefined ? (
        <p role="status" className="mb-4 rounded-xl bg-accent-soft px-4 py-2.5 text-sm">Saved in Drafts.</p>
      ) : null}
      <ComposeForm start={start} />
    </Shell>
  );
}
