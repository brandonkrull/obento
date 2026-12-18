"use server";

// Sending and saving what's written. Sending goes through mail-send as the person (src/server/outgoing.ts);
// saving puts the draft in the archive's Drafts, replacing the version it was opened from.

import { redirect } from "next/navigation";
import { sendingAddresses } from "@/mail/accounts";
import { parseAddressList } from "@/mail/compose";
import { DRAFTS, EVERYTHING } from "@/mail/folders";
import { folderHref } from "@/mail/links";
import { attachmentOf, ArchiveUnavailable } from "@/server/archive";
import { liveEnabled, liveMessage, LiveRefused, LiveUnavailable } from "@/server/live";
import { accountsFor, mailEnv, renewSession, requirePerson, withArchive } from "@/server/mail";
import { buildDraft, send, SendRefused, type Outgoing } from "@/server/outgoing";

export interface WriteState {
  readonly error: string | null;
}

const MAX_ATTACHMENTS = 18 * 1024 * 1024;

function positive(value: FormDataEntryValue | null): number | null {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

export async function write(_previous: WriteState, form: FormData): Promise<WriteState> {
  const credentials = await requirePerson();
  const intent = form.get("intent") === "save" ? "save" : "send";
  const accounts = await accountsFor(credentials.person);
  const from = String(form.get("from") ?? "");
  if (!sendingAddresses(accounts).includes(from)) {
    return { error: "Choose one of your addresses to send from." };
  }
  const to = parseAddressList(String(form.get("to") ?? ""));
  const cc = parseAddressList(String(form.get("cc") ?? ""));
  const bcc = parseAddressList(String(form.get("bcc") ?? ""));
  if (to === null || cc === null || bcc === null) {
    return { error: "One of the addresses doesn't look right. Separate addresses with commas." };
  }
  if (intent === "send" && to.length + cc.length + bcc.length === 0) {
    return { error: "Add someone to send this to." };
  }

  const sourceKind = String(form.get("sourceKind") ?? "");
  const sourceFolder = String(form.get("sourceFolder") ?? "");
  const sourceUid = positive(form.get("sourceUid"));
  const sourceAccount = String(form.get("sourceAccount") ?? "");
  const sourceId = String(form.get("sourceId") ?? "");
  const backValue = String(form.get("back") ?? "");
  const back = backValue.startsWith("/") && !backValue.startsWith("//") ? backValue : null;
  const draftUid = positive(form.get("draftUid"));
  const keep = form.getAll("keep").map(Number).filter((n) => Number.isSafeInteger(n) && n >= 0);
  const files = form.getAll("files").filter((file): file is File => file instanceof File && file.size > 0);

  try {
    return await withArchive(credentials, async (archive) => {
      const attachments: Outgoing["attachments"][number][] = [];
      if (keep.length && ((sourceKind === "archive" && sourceFolder && sourceUid !== null) || (sourceKind === "live" && sourceAccount && /^\d{1,20}$/.test(sourceId)))) {
        const raw =
          sourceKind === "live"
            ? Buffer.from((await liveMessage(credentials, sourceAccount, sourceId)).raw, "base64")
            : await archive.raw(sourceFolder, sourceUid ?? 0);
        for (const index of keep) {
          const attachment = await attachmentOf(raw, index);
          if (attachment) attachments.push(attachment);
        }
      }
      for (const file of files) {
        attachments.push({ filename: file.name, contentType: file.type || "application/octet-stream", content: Buffer.from(await file.arrayBuffer()) });
      }
      const total = attachments.reduce((sum, a) => sum + a.content.length, 0);
      if (total > MAX_ATTACHMENTS) {
        return { error: "The attachments are too big to send together (18 MB at most). Share large files with a link instead." };
      }
      const mail: Outgoing = {
        from,
        to,
        cc,
        bcc,
        subject: String(form.get("subject") ?? "").trim(),
        text: String(form.get("body") ?? "").replace(/\r\n?/g, "\n"),
        inReplyTo: String(form.get("inReplyTo") ?? "") || null,
        references: String(form.get("references") ?? "").split(/\s+/).filter(Boolean),
        attachments,
      };

      if (intent === "save") {
        const saved = await archive.saveDraft(await buildDraft(mail), draftUid);
        await renewSession();
        redirect(saved === null ? folderHref(DRAFTS) : `/write?draft=${saved}&saved=1`);
      }

      const { smtpHost, smtpPort } = mailEnv();
      let sent: string;
      try {
        sent = await send(smtpHost, smtpPort, credentials.person, credentials.password, mail);
      } catch (error) {
        if (error instanceof SendRefused) {
          console.warn(JSON.stringify({ msg: "send refused", person: credentials.person, detail: error.message }));
          return { error: "Your mail wasn't sent: the computer refused it. Check the addresses, or tell whoever looks after the computer." };
        }
        console.warn(JSON.stringify({ msg: "send failed", person: credentials.person, detail: error instanceof Error ? error.message : String(error) }));
        return { error: "Your mail couldn't be sent right now. Nothing went out; try again in a minute." };
      }
      if (draftUid !== null) await archive.deleteDraft(draftUid).catch(() => undefined);
      await renewSession();
      const after = back ?? (liveEnabled() ? "/inbox" : folderHref(EVERYTHING));
      // The conversation is shown before the provider has the reply (mail-send passes it on a moment later), so
      // it's told which message to wait for.
      redirect(`${after}${after.includes("?") ? "&" : "?"}sent=${encodeURIComponent(sent)}`);
    });
  } catch (error) {
    if (error instanceof ArchiveUnavailable || error instanceof LiveUnavailable || error instanceof LiveRefused) {
      return { error: "Your mail can't be reached right now. Nothing was sent; try again in a minute." };
    }
    throw error;
  }
}
