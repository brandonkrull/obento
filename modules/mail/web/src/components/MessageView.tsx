// One message: subject, who and when, what to do with it, the message itself and its attachments.

import { ArrowLeft, Forward, Reply, ReplyAll, Star, Trash2 } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { discardDraft, markUnread, setStar } from "@/app/actions";
import { formatAddresses } from "@/mail/compose";
import { DRAFTS } from "@/mail/folders";
import { displayName, fullDate } from "@/mail/format";
import type { SafeHtml } from "@/mail/html";
import { folderHref, messageHref } from "@/mail/links";
import type { MessageView as Message } from "@/mail/types";
import { archiveAttachments, Attachments } from "./Attachments";
import { Invite } from "./Invite";
import { MessageFrame } from "./MessageFrame";
import type { InviteCard } from "@/server/invites";
import { TextBody } from "./TextBody";

interface Props {
  readonly message: Message;
  readonly html: SafeHtml | null;
  readonly showPictures: boolean;
  readonly timeZone: string | undefined;
  /** The folder's name, for the way back to its list. */
  readonly folderLabel: string;
  /** The message's invitation, if it carries one, and what the page was just told about answering it. */
  readonly invite?: InviteCard | null;
  readonly answered?: string;
  readonly problem?: string;
}

const button = "inline-flex items-center gap-1.5 rounded-full border border-line bg-card px-3.5 py-1.5 text-sm hover:bg-card-hover";

function writeHref(message: Message, mode: string): string {
  const params = new URLSearchParams({ mode, folder: message.folder, uid: String(message.uid) });
  return `/write?${params.toString()}`;
}

function Hidden({ message }: { readonly message: Message }) {
  return (
    <>
      <input type="hidden" name="folder" value={message.folder} />
      <input type="hidden" name="uid" value={message.uid} />
    </>
  );
}

function Line({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex gap-2">
      <dt className="w-10 shrink-0 text-ink-soft">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

export function MessageView({ message, html, showPictures, timeZone, folderLabel, invite, answered, problem }: Props) {
  const isDraft = message.folder === DRAFTS;
  return (
    <article aria-labelledby="subject" className="flex flex-col gap-4">
      <Link href={folderHref(message.folder)} data-shortcut="u" className="inline-flex w-fit items-center gap-1.5 text-sm text-ink-soft hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden="true" /> {folderLabel}
      </Link>
      <h1 id="subject" className="font-serif text-2xl font-medium leading-snug tracking-tight sm:text-3xl">
        {message.subject}
      </h1>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <dl className="flex min-w-0 flex-col gap-0.5 text-sm">
          <Line label="From">
            <span className="font-medium">{displayName(message.from)}</span>
            {message.from && message.from.name ? <span className="text-ink-soft"> &lt;{message.from.address}&gt;</span> : null}
          </Line>
          {message.to.length ? <Line label="To">{formatAddresses(message.to)}</Line> : null}
          {message.cc.length ? <Line label="Cc">{formatAddresses(message.cc)}</Line> : null}
          <Line label="Date">
            <time dateTime={new Date(message.date).toISOString()}>{fullDate(message.date, timeZone)}</time>
          </Line>
        </dl>
        <form action={setStar}>
          <Hidden message={message} />
          <input type="hidden" name="on" value={message.flagged ? "0" : "1"} />
          <button type="submit" data-shortcut="s" className="rounded-full p-2 text-ink-soft hover:bg-card-hover hover:text-ink" aria-pressed={message.flagged} aria-label={message.flagged ? "Remove star" : "Star"}>
            <Star className={`size-5 ${message.flagged ? "fill-current text-accent" : ""}`} aria-hidden="true" />
          </button>
        </form>
      </div>

      <div className="flex flex-wrap gap-2">
        {isDraft ? (
          <>
            <Link href={`/write?${new URLSearchParams({ draft: String(message.uid) }).toString()}`} className={button}>
              Carry on writing
            </Link>
            <form action={discardDraft}>
              <Hidden message={message} />
              <button type="submit" className={button}>
                <Trash2 className="size-4" aria-hidden="true" /> Throw away
              </button>
            </form>
          </>
        ) : (
          <>
            <Link href={writeHref(message, "reply")} data-shortcut="r" className={button}>
              <Reply className="size-4" aria-hidden="true" /> Reply
            </Link>
            {message.to.length + message.cc.length > 1 ? (
              <Link href={writeHref(message, "all")} data-shortcut="a" className={button}>
                <ReplyAll className="size-4" aria-hidden="true" /> Reply all
              </Link>
            ) : null}
            <Link href={writeHref(message, "forward")} data-shortcut="f" className={button}>
              <Forward className="size-4" aria-hidden="true" /> Forward
            </Link>
            <form action={markUnread}>
              <Hidden message={message} />
              <button type="submit" data-shortcut="U" className={button}>Mark unread</button>
            </form>
          </>
        )}
      </div>

      {html !== null && html.hasRemote && !showPictures ? (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-accent-soft px-4 py-2.5 text-sm">
          <span>Pictures from the internet are hidden, so the sender can&rsquo;t tell you opened this.</span>
          <Link href={`${messageHref(message.folder, message.uid)}?pictures=1`} className="font-medium text-accent underline-offset-2 hover:underline">
            Show pictures
          </Link>
        </p>
      ) : null}

      {invite ? (
        <Invite card={invite} source={{ folder: message.folder, uid: message.uid }} back={messageHref(message.folder, message.uid)} answered={answered} problem={problem} timeZone={timeZone} />
      ) : null}

      <div className="overflow-hidden rounded-2xl border border-line bg-card">
        {html !== null ? <MessageFrame document={html.document} title={`Message: ${message.subject}`} /> : <TextBody text={message.text} />}
      </div>

      {message.attachments.length ? <Attachments {...archiveAttachments(message.uid, message.folder)} attachments={message.attachments} /> : null}
    </article>
  );
}
