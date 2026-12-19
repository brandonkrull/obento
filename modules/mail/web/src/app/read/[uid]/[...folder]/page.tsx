import { MessageView } from "@/components/MessageView";
import { Shell } from "@/components/Shell";
import { Unavailable } from "@/components/Unavailable";
import { safeHtml } from "@/mail/html";
import { folderLabel } from "@/mail/folders";
import { folderFromSegments } from "@/mail/links";
import { inviteCard } from "@/server/invites";
import { forPerson } from "@/server/pages";
import { mailEnv } from "@/server/mail";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

interface Props {
  readonly params: Promise<{ uid: string; folder: string[] }>;
  readonly searchParams: Promise<{ pictures?: string; answered?: string; problem?: string }>;
}

export default async function ReadPage({ params, searchParams }: Props) {
  const { uid: rawUid, folder: segments } = await params;
  const uid = Number(rawUid);
  if (!Number.isSafeInteger(uid) || uid <= 0) notFound();
  const folder = folderFromSegments(segments);
  const { pictures, answered, problem } = await searchParams;
  const showPictures = pictures === "1";
  const loaded = await forPerson(async ({ credentials, accounts, folders, archive }) => {
    const message = await (await archive()).message(folder, uid);
    const invite = message.invite === null ? null : await inviteCard(credentials, accounts, message.invite);
    return { person: credentials.person, accounts, folders, message, invite };
  });
  if (!loaded.ok) return <Unavailable />;
  const { person, accounts, folders, message, invite } = loaded.value;
  const html = message.html === null ? null : safeHtml(message.html, message.inline, showPictures);
  return (
    <Shell person={person} folders={folders} accounts={accounts} current={folder}>
      <MessageView message={message} html={html} showPictures={showPictures} timeZone={mailEnv().timeZone} folderLabel={folderLabel(folder, folders)} invite={invite} answered={answered} problem={problem} />
    </Shell>
  );
}
