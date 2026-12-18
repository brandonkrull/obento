import { CheckMail } from "@/components/CheckMail";
import { LiveNotice } from "@/components/LiveNotice";
import { MessageList } from "@/components/MessageList";
import { Shell } from "@/components/Shell";
import { Unavailable } from "@/components/Unavailable";
import { DRAFTS, folderLabel } from "@/mail/folders";
import { folderFromSegments, folderHref } from "@/mail/links";
import { parseSearch } from "@/mail/search";
import { liveEnabled } from "@/server/live";
import { forPerson } from "@/server/pages";
import { mailEnv } from "@/server/mail";

export const dynamic = "force-dynamic";

interface Props {
  readonly params: Promise<{ folder: string[] }>;
  readonly searchParams: Promise<{ q?: string; page?: string; sent?: string; done?: string; problem?: string }>;
}

// Read with the list, so dates like "Tue" are relative to when the list was fetched.
function load(folder: string, q: string, page: string) {
  return forPerson(async ({ credentials, accounts, folders, archive }) => ({
    person: credentials.person,
    accounts,
    folders,
    result: await (await archive()).page(folder, parseSearch(q), Number.parseInt(page, 10) || 1),
    now: Date.now(),
  }));
}

export default async function FolderPage({ params, searchParams }: Props) {
  const folder = folderFromSegments((await params).folder);
  const { q = "", page = "1", sent, done, problem } = await searchParams;
  const loaded = await load(folder, q, page);
  if (!loaded.ok) return <Unavailable />;
  const { person, accounts, folders, result, now } = loaded.value;
  const label = folderLabel(folder, folders);
  return (
    <Shell person={person} folders={folders} accounts={accounts} current={folder} query={q}>
      {sent !== undefined ? (
        <p role="status" className="mb-4 rounded-xl bg-accent-soft px-4 py-2.5 text-sm">
          Sent. It went out from your own account, and its copy shows up here within a few minutes.
        </p>
      ) : null}
      <LiveNotice done={done} problem={problem} />
      <MessageList
        folder={folder}
        label={label}
        query={q}
        page={result}
        now={now}
        timeZone={mailEnv().timeZone}
        aside={liveEnabled() && folder !== DRAFTS ? <CheckMail back={folderHref(folder)} /> : null}
      />
    </Shell>
  );
}
