import { AwaitSent } from "@/components/AwaitSent";
import { Conversation, type ConversationMessage } from "@/components/Conversation";
import { LiveNotice } from "@/components/LiveNotice";
import { MarkRead } from "@/components/MarkRead";
import { Shell } from "@/components/Shell";
import { Unavailable } from "@/components/Unavailable";
import { sameMessageId } from "@/mail/compose";
import { safeHtml } from "@/mail/html";
import { inInbox } from "@/mail/labels";
import { parse } from "@/server/archive";
import { liveLabels, liveThread, LiveRefused, LiveUnavailable } from "@/server/live";
import { mailEnv } from "@/server/mail";
import { inviteCard, type InviteCard } from "@/server/invites";
import { forPerson } from "@/server/pages";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

interface Props {
  readonly params: Promise<{ account: string; thread: string }>;
  readonly searchParams: Promise<{ pictures?: string; done?: string; problem?: string; sent?: string; from?: string; answered?: string }>;
}

export default async function ConversationPage({ params, searchParams }: Props) {
  const { account: rawAccount, thread } = await params;
  const account = decodeURIComponent(rawAccount);
  if (!/^\d{1,20}$/.test(thread)) notFound();
  const { pictures, done, problem, sent, from, answered } = await searchParams;
  const showPictures = pictures === "1";
  const loaded = await forPerson(async ({ credentials, accounts, folders }) => {
    if (!accounts.some((a) => a.folder === account)) return null;
    // Gmail's labels are asked for alongside the conversation (other accounts have none, which costs nothing).
    const allLabels = liveLabels(credentials, account).catch((): readonly string[] => []);
    try {
      const answer = await liveThread(credentials, account, thread);
      const messages: ConversationMessage[] = await Promise.all(
        answer.messages.map(async (live) => {
          const view = await parse(Buffer.from(live.raw, "base64"), account, 0, live.flagged, live.arrived * 1000);
          return {
            id: live.id,
            seen: live.seen,
            labels: live.labels,
            view,
            html: view.html === null ? null : safeHtml(view.html, view.inline, showPictures),
          };
        }),
      );
      const labels = answer.kind === "gmail" ? await allLabels : [];
      const invites: Record<string, InviteCard> = {};
      for (const message of messages) {
        const card = message.view.invite === null ? null : await inviteCard(credentials, accounts, message.view.invite);
        if (card !== null) invites[message.id] = card;
      }
      return { person: credentials.person, accounts, folders, answer, messages, labels, invites, failed: null };
    } catch (error) {
      if (!(error instanceof LiveUnavailable || error instanceof LiveRefused)) throw error;
      return { person: credentials.person, accounts, folders, answer: null, messages: [], labels: [], invites: {}, failed: error.message };
    }
  });
  if (!loaded.ok) return <Unavailable />;
  if (loaded.value === null) notFound();
  const { person, accounts, folders, answer, messages, labels, invites, failed } = loaded.value;
  // Where "back" goes: the inbox it was opened from (one account's, or all of them).
  const inboxHref = from === "all" || from === undefined ? "/inbox" : `/inbox/${encodeURIComponent(account)}`;
  // A reply just sent (sent is its Message-ID) shows up once the provider has it; until then the page looks again.
  const waiting = answer !== null && sent !== undefined && sent !== "1" && !messages.some((m) => sameMessageId(m.view.messageId, sent));
  return (
    <Shell person={person} folders={folders} accounts={accounts} current={inboxHref}>
      {waiting ? (
        <AwaitSent />
      ) : sent !== undefined ? (
        <p role="status" className="mb-4 rounded-xl bg-accent-soft px-4 py-2.5 text-sm">Sent from your own account.</p>
      ) : null}
      <LiveNotice done={done} problem={problem} />
      {answer === null ? (
        <p role="alert" className="rounded-2xl border border-line bg-card px-5 py-8 text-center text-ink-soft">
          This conversation can&rsquo;t be reached right now ({failed}). Its messages up to a few minutes ago are in All mail.
        </p>
      ) : (
        <>
          {/* Opening a conversation reads it, as in Gmail: marked once it's on screen, so the page doesn't wait
              for Gmail, and a conversation fetched ahead (a focused row in the inbox) isn't marked unseen. */}
          {messages.some((m) => !m.seen) ? <MarkRead account={account} thread={thread} /> : null}
          <Conversation
          account={account}
          address={answer.address}
          kind={answer.kind}
          thread={thread}
          messages={messages}
          total={answer.total}
          allLabels={labels}
          inInbox={inInbox(messages.map((m) => m.labels)) || answer.kind !== "gmail"}
          showPictures={showPictures}
          inboxHref={inboxHref}
          timeZone={mailEnv().timeZone}
          invites={invites}
          answered={answered}
          />
        </>
      )}
    </Shell>
  );
}
