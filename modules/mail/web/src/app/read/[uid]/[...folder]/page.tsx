import { MessageView } from "@/components/MessageView";
import { Shell } from "@/components/Shell";
import { Unavailable } from "@/components/Unavailable";
import { safeHtml } from "@/mail/html";
import { folderLabel } from "@/mail/folders";
import { folderFromSegments } from "@/mail/links";
import { forPerson } from "@/server/pages";
import { mailEnv } from "@/server/mail";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

interface Props {
  readonly params: Promise<{ uid: string; folder: string[] }>;
  readonly searchParams: Promise<{ pictures?: string }>;
}

export default async function ReadPage({ params, searchParams }: Props) {
  const { uid: rawUid, folder: segments } = await params;
  const uid = Number(rawUid);
  if (!Number.isSafeInteger(uid) || uid <= 0) notFound();
  const folder = folderFromSegments(segments);
  const showPictures = (await searchParams).pictures === "1";
  const loaded = await forPerson(async ({ credentials, accounts, folders, archive }) => ({
    person: credentials.person,
    accounts,
    folders,
    message: await (await archive()).message(folder, uid),
  }));
  if (!loaded.ok) return <Unavailable />;
  const { person, accounts, folders, message } = loaded.value;
  const html = message.html === null ? null : safeHtml(message.html, message.inline, showPictures);
  return (
    <Shell person={person} folders={folders} accounts={accounts} current={folder}>
      <MessageView message={message} html={html} showPictures={showPictures} timeZone={mailEnv().timeZone} folderLabel={folderLabel(folder, folders)} />
    </Shell>
  );
}
