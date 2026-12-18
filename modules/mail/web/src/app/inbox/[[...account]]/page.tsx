import { CheckMail } from "@/components/CheckMail";
import { LiveList } from "@/components/LiveList";
import { LiveNotice } from "@/components/LiveNotice";
import { Shell } from "@/components/Shell";
import { Unavailable } from "@/components/Unavailable";
import { liveInbox, LiveRefused, LiveUnavailable } from "@/server/live";
import { mailEnv } from "@/server/mail";
import { forPerson } from "@/server/pages";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

interface Props {
  readonly params: Promise<{ account?: string[] }>;
  readonly searchParams: Promise<{ q?: string; page?: string; done?: string; problem?: string; sent?: string }>;
}

// Read with the list, so dates like "Tue" are relative to when the list was fetched.
function load(account: string, q: string, page: number) {
  return forPerson(async ({ credentials, accounts, folders }) => {
    if (account !== "*" && !accounts.some((a) => a.folder === account)) return null;
    try {
      return { person: credentials.person, accounts, folders, inbox: await liveInbox(credentials, account, q, page), failed: null, now: Date.now() };
    } catch (error) {
      if (!(error instanceof LiveUnavailable || error instanceof LiveRefused)) throw error;
      return { person: credentials.person, accounts, folders, inbox: null, failed: error.message, now: Date.now() };
    }
  });
}

export default async function InboxPage({ params, searchParams }: Props) {
  const account = (await params).account?.[0] ?? "*";
  const { q = "", page = "1", done, problem, sent } = await searchParams;
  const loaded = await load(account, q.trim(), Number.parseInt(page, 10) || 1);
  if (!loaded.ok) return <Unavailable />;
  if (loaded.value === null) notFound();
  const { person, accounts, folders, inbox, failed, now } = loaded.value;
  const here = account === "*" ? "/inbox" : `/inbox/${encodeURIComponent(account)}`;
  const title = account === "*" ? "Inbox" : accounts.find((a) => a.folder === account)?.address ?? account;
  return (
    <Shell person={person} folders={folders} accounts={accounts} current={here} query={q} searchAction={here}>
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="font-serif text-2xl font-medium tracking-tight sm:text-3xl">{q ? `Results in ${title}` : title}</h1>
        <div className="flex items-center gap-2">
          {inbox !== null ? (
            <p className="text-sm text-ink-soft">
              {q ? `${inbox.total.toLocaleString("en-US")} found` : `${inbox.unread.toLocaleString("en-US")} unread of ${inbox.total.toLocaleString("en-US")}`}
            </p>
          ) : null}
          <CheckMail back={here} />
        </div>
      </div>
      {sent !== undefined ? (
        <p role="status" className="mb-4 rounded-xl bg-accent-soft px-4 py-2.5 text-sm">Sent from your own account.</p>
      ) : null}
      <LiveNotice done={done} problem={problem} />
      {inbox?.problems.map((p) => (
        <p key={p.account} role="alert" className="mb-4 rounded-xl bg-accent-soft px-4 py-2.5 text-sm text-attention">
          {p.address} can&rsquo;t be reached right now, so its mail isn&rsquo;t shown. If this keeps happening, its
          app password may need renewing: tell whoever looks after the computer.
        </p>
      ))}
      {inbox === null ? (
        <p role="alert" className="rounded-2xl border border-line bg-card px-5 py-8 text-center text-ink-soft">
          Your inbox can&rsquo;t be reached right now ({failed}). Everything up to a few minutes ago is in All mail.
        </p>
      ) : (
        <LiveList inbox={inbox} here={here} query={q} showAccount={account === "*" && accounts.length > 1} now={now} timeZone={mailEnv().timeZone} />
      )}
    </Shell>
  );
}
