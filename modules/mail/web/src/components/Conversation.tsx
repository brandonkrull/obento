// A live conversation: its subject and labels, what to do with it (archive, delete, spam, star, unread,
// labels), then each message, older ones folded to a line, and replying from the newest.

import { Archive, ArrowLeft, Forward, Inbox, Mail, Reply, ReplyAll, ShieldAlert, Star, Tag, Trash2, X } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { act } from "@/app/live/actions";
import { formatAddresses } from "@/mail/compose";
import { displayName, fullDate } from "@/mail/format";
import type { SafeHtml } from "@/mail/html";
import { ownLabels } from "@/mail/labels";
import { selectionKey } from "@/mail/selection";
import type { MessageView } from "@/mail/types";
import { Attachments } from "./Attachments";
import { ConversationActions } from "./ConversationActions";
import { Invite } from "./Invite";
import type { InviteCard } from "@/server/invites";
import { MessageFrame } from "./MessageFrame";
import { TextBody } from "./TextBody";

export interface ConversationMessage {
  readonly id: string;
  readonly seen: boolean;
  readonly labels: readonly string[];
  readonly view: MessageView;
  readonly html: SafeHtml | null;
}

interface Props {
  readonly account: string;
  readonly address: string;
  readonly kind: "gmail" | "imap";
  readonly thread: string;
  readonly messages: readonly ConversationMessage[];
  /** All of the conversation's messages, when only the newest are shown. */
  readonly total: number;
  readonly allLabels: readonly string[];
  readonly inInbox: boolean;
  readonly showPictures: boolean;
  readonly inboxHref: string;
  readonly timeZone: string | undefined;
  /** Invitations among the messages, by message id. */
  readonly invites?: Readonly<Record<string, InviteCard>>;
  /** An invitation just answered (?answered=…). */
  readonly answered?: string;
}

const button = "inline-flex items-center gap-1.5 rounded-full border border-line bg-card px-3.5 py-1.5 text-sm hover:bg-card-hover";

function ActionButton({ action, shortcut, children }: { readonly action: string; readonly shortcut?: string; readonly children: ReactNode }) {
  return (
    <button type="submit" name="action" value={action} data-shortcut={shortcut} className={button}>
      {children}
    </button>
  );
}

function writeHref(account: string, thread: string, id: string, mode: string): string {
  return `/write?${new URLSearchParams({ mode, account, id, thread }).toString()}`;
}

export function Conversation(props: Props) {
  const { account, kind, thread, messages, total, allLabels, inInbox, showPictures, inboxHref, timeZone, invites, answered } = props;
  const here = `/c/${encodeURIComponent(account)}/${thread}${inboxHref === "/inbox" ? "" : "?from=account"}`;
  const latest = messages.at(-1);
  const subject = messages[0]?.view.subject ?? "(no subject)";
  const labels = [...new Set(messages.flatMap((m) => ownLabels(m.labels)))];
  const starred = messages.some((m) => m.view.flagged);
  const hasRemote = messages.some((m) => m.html?.hasRemote);
  const key = selectionKey(account, thread);
  const addable = allLabels.filter((label) => !labels.includes(label));

  return (
    <article aria-labelledby="subject" className="flex flex-col gap-4">
      <Link href={inboxHref} data-shortcut="u" className="inline-flex w-fit items-center gap-1.5 text-sm text-ink-soft hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden="true" /> Inbox
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 id="subject" className="font-serif text-2xl font-medium leading-snug tracking-tight sm:text-3xl">{subject}</h1>
        <form action={act}>
          <input type="hidden" name="chosen" value={key} />
          <input type="hidden" name="back" value={here} />
          <button
            type="submit"
            name="action"
            value={starred ? "unstar" : "star"}
            data-shortcut="s"
            className="rounded-full p-2 text-ink-soft hover:bg-card-hover hover:text-ink"
            aria-pressed={starred}
            aria-label={starred ? "Remove star" : "Star"}
          >
            <Star className={`size-5 ${starred ? "fill-current text-accent" : ""}`} aria-hidden="true" />
          </button>
        </form>
      </div>

      {labels.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" aria-label="Labels">
          {labels.map((label) => (
            <li key={label}>
              <form action={act} className="inline-flex items-center gap-1 rounded-md bg-paper-deep py-0.5 pl-2 pr-1 text-xs text-ink-soft">
                <input type="hidden" name="chosen" value={key} />
                <input type="hidden" name="back" value={here} />
                <input type="hidden" name="label" value={label} />
                {label}
                <button type="submit" name="action" value="unlabel" aria-label={`Remove the label ${label}`} className="rounded p-0.5 hover:bg-card-hover hover:text-ink">
                  <X className="size-3" aria-hidden="true" />
                </button>
              </form>
            </li>
          ))}
        </ul>
      ) : null}

      <ConversationActions chosen={key} back={here} afterwards={inboxHref} className="flex flex-wrap items-center gap-2">
        {inInbox ? (
          <ActionButton action="archive" shortcut="e"><Archive className="size-4" aria-hidden="true" /> Archive</ActionButton>
        ) : kind === "gmail" ? (
          <ActionButton action="inbox"><Inbox className="size-4" aria-hidden="true" /> Back to inbox</ActionButton>
        ) : null}
        <ActionButton action="trash" shortcut="#"><Trash2 className="size-4" aria-hidden="true" /> Delete</ActionButton>
        <ActionButton action="unread" shortcut="U"><Mail className="size-4" aria-hidden="true" /> Mark unread</ActionButton>
        <ActionButton action="spam" shortcut="!"><ShieldAlert className="size-4" aria-hidden="true" /> Spam</ActionButton>
        {kind === "gmail" && addable.length > 0 ? (
          <span className="inline-flex items-center gap-1 rounded-full border border-line bg-card pl-3 text-sm">
            <Tag className="size-4 text-ink-soft" aria-hidden="true" />
            <label htmlFor="label" className="sr-only">Label</label>
            <select id="label" name="label" defaultValue="" className="max-w-40 cursor-pointer bg-transparent py-1.5 outline-none">
              <option value="" disabled>Label…</option>
              {addable.map((label) => <option key={label} value={label}>{label}</option>)}
            </select>
            <button type="submit" name="action" value="label" className="rounded-full px-3 py-1.5 hover:bg-card-hover">Add</button>
          </span>
        ) : null}
      </ConversationActions>

      {hasRemote && !showPictures ? (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-accent-soft px-4 py-2.5 text-sm">
          <span>Pictures from the internet are hidden, so senders can&rsquo;t tell you opened this.</span>
          <Link href={`${here}${here.includes("?") ? "&" : "?"}pictures=1`} className="font-medium text-accent underline-offset-2 hover:underline">
            Show pictures
          </Link>
        </p>
      ) : null}

      {total > messages.length ? (
        <p className="text-sm text-ink-soft">
          {total - messages.length} earlier {total - messages.length === 1 ? "message" : "messages"} in this conversation {total - messages.length === 1 ? "is" : "are"} in All mail.
        </p>
      ) : null}

      <ol className="flex flex-col gap-3">
        {messages.map((message, index) => {
          const last = index === messages.length - 1;
          const view = message.view;
          return (
            <li key={message.id}>
              <details open={last || !message.seen} className="group overflow-hidden rounded-2xl border border-line bg-card">
                <summary className="flex cursor-pointer list-none flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-5 py-3 hover:bg-card-hover [&::-webkit-details-marker]:hidden">
                  <span className="min-w-0">
                    <span className={message.seen ? "font-medium" : "font-semibold"}>{displayName(view.from)}</span>
                    <span className="ml-2 text-sm text-ink-soft group-open:hidden">{view.text.replace(/\s+/g, " ").slice(0, 120)}</span>
                    <span className="ml-2 hidden text-sm text-ink-soft group-open:inline">to {formatAddresses([...view.to, ...view.cc]) || "no one"}</span>
                  </span>
                  <time className="whitespace-nowrap text-xs text-ink-soft" dateTime={new Date(view.date).toISOString()}>{fullDate(view.date, timeZone)}</time>
                </summary>
                {invites?.[message.id] ? (
                  <div className="border-t border-line px-5 py-3">
                    <Invite card={invites[message.id]!} source={{ account, id: message.id }} back={here} answered={answered} timeZone={timeZone} />
                  </div>
                ) : null}
                <div className="border-t border-line">
                  {message.html !== null ? <MessageFrame document={message.html.document} title={`Message from ${displayName(view.from)}`} /> : <TextBody text={view.text} />}
                </div>
                {view.attachments.length ? (
                  <div className="border-t border-line px-5 py-3">
                    <Attachments prefix={`/live-attachment/${encodeURIComponent(account)}/${message.id}`} attachments={view.attachments} />
                  </div>
                ) : null}
              </details>
            </li>
          );
        })}
      </ol>

      {latest !== undefined ? (
        <div className="flex flex-wrap gap-2">
          <Link href={writeHref(account, thread, latest.id, "reply")} data-shortcut="r" className={button}>
            <Reply className="size-4" aria-hidden="true" /> Reply
          </Link>
          {latest.view.to.length + latest.view.cc.length > 1 ? (
            <Link href={writeHref(account, thread, latest.id, "all")} data-shortcut="a" className={button}>
              <ReplyAll className="size-4" aria-hidden="true" /> Reply all
            </Link>
          ) : null}
          <Link href={writeHref(account, thread, latest.id, "forward")} data-shortcut="f" className={button}>
            <Forward className="size-4" aria-hidden="true" /> Forward
          </Link>
        </div>
      ) : null}
    </article>
  );
}
