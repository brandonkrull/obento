import { ComposeForm, type ComposeStart } from "@/components/ComposeForm";
import { Shell } from "@/components/Shell";
import { Unavailable } from "@/components/Unavailable";
import { sendingAddresses } from "@/mail/accounts";
import { formatAddresses, startReply, type ReplyMode } from "@/mail/compose";
import { DRAFTS } from "@/mail/folders";
import { forPerson } from "@/server/pages";

export const dynamic = "force-dynamic";

interface Props {
  readonly searchParams: Promise<{ mode?: string; folder?: string; uid?: string; draft?: string; to?: string; cc?: string; bcc?: string; subject?: string; body?: string; saved?: string }>;
}

const MODES = new Set<ReplyMode>(["reply", "all", "forward"]);

export default async function WritePage({ searchParams }: Props) {
  const query = await searchParams;
  const loaded = await forPerson(async ({ credentials, accounts, folders, archive }): Promise<{ person: string; folders: typeof folders; start: ComposeStart }> => {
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
      heading: "New message",
    };
    const draftUid = Number(query.draft);
    if (Number.isSafeInteger(draftUid) && draftUid > 0) {
      const draft = await archive.message(DRAFTS, draftUid);
      return {
        person: credentials.person,
        folders,
        start: {
          ...blank,
          from: draft.from?.address ?? blank.from,
          to: formatAddresses(draft.to),
          cc: formatAddresses(draft.cc),
          subject: draft.subject === "(no subject)" ? "" : draft.subject,
          body: draft.text,
          inReplyTo: draft.references.at(-1) ?? null,
          references: draft.references,
          source: { folder: DRAFTS, uid: draftUid },
          sourceAttachments: draft.attachments,
          draftUid,
          heading: "Draft",
        },
      };
    }
    const uid = Number(query.uid);
    const mode = query.mode as ReplyMode;
    if (query.folder && Number.isSafeInteger(uid) && uid > 0 && MODES.has(mode)) {
      const original = await archive.message(query.folder, uid);
      const draft = startReply(original, mode, accounts);
      return {
        person: credentials.person,
        folders,
        start: {
          ...blank,
          ...draft,
          from: draft.from || blank.from,
          source: mode === "forward" ? { folder: query.folder, uid } : null,
          sourceAttachments: mode === "forward" ? original.attachments : [],
          heading: mode === "forward" ? "Forward" : "Reply",
        },
      };
    }
    return { person: credentials.person, folders, start: blank };
  });
  if (!loaded.ok) return <Unavailable />;
  const { person, folders, start } = loaded.value;
  return (
    <Shell person={person} folders={folders} current={null}>
      {query.saved !== undefined ? (
        <p role="status" className="mb-4 rounded-xl bg-accent-soft px-4 py-2.5 text-sm">Saved in Drafts.</p>
      ) : null}
      <ComposeForm start={start} />
    </Shell>
  );
}
