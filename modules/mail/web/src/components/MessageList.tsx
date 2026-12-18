// A folder's messages, newest first, a page at a time: who, subject and preview, when; unread in bold.

import { ChevronLeft, ChevronRight, Star } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { displayName, listDate } from "@/mail/format";
import { folderHref, messageHref } from "@/mail/links";
import type { MessagePage } from "@/mail/types";
import { RememberList } from "./RememberList";

interface Props {
  readonly folder: string;
  readonly label: string;
  readonly query: string;
  readonly page: MessagePage;
  readonly now: number;
  readonly timeZone: string | undefined;
  /** Beside the count (Check for new mail). */
  readonly aside?: ReactNode;
}

function count(total: number): string {
  return `${total.toLocaleString("en-US")} ${total === 1 ? "message" : "messages"}`;
}

export function MessageList({ folder, label, query, page, now, timeZone, aside }: Props) {
  const searching = query.trim() !== "";
  return (
    <section aria-labelledby="list-title">
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h1 id="list-title" className="font-serif text-2xl font-medium tracking-tight sm:text-3xl">
          {searching ? `Results in ${label}` : label}
        </h1>
        <div className="flex items-center gap-2">
          <p className="text-sm text-ink-soft">
            {searching ? `${count(page.total)} for “${query.trim()}”` : count(page.total)}
          </p>
          {aside}
        </div>
      </div>
      <RememberList hrefs={page.messages.map((message) => messageHref(folder, message.uid))} />
      {page.messages.length === 0 ? (
        <p className="rounded-2xl border border-line bg-card px-5 py-8 text-center text-ink-soft">
          {searching ? "Nothing matches. Try fewer or different words." : "Nothing here yet."}
        </p>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card">
          {page.messages.map((message) => (
            <li key={message.uid} className="group">
              <Link
                href={messageHref(folder, message.uid)}
                data-row
                className="grid grid-cols-[1fr_auto] items-center group-first:rounded-t-2xl group-last:rounded-b-2xl gap-x-3 gap-y-0.5 px-4 py-3 hover:bg-card-hover focus-visible:bg-card-hover focus-visible:outline-offset-[-3px] sm:grid-cols-[12rem_1fr_auto] sm:px-5 sm:py-1.5"
              >
                <span className={`truncate sm:col-start-1 sm:row-start-1 sm:text-sm ${message.seen ? "text-ink-soft" : "font-semibold text-ink"}`}>
                  {!message.seen ? <span className="sr-only">Unread. </span> : null}
                  {displayName(message.from)}
                </span>
                <span className="flex items-center gap-1.5 whitespace-nowrap text-xs text-ink-soft sm:col-start-3 sm:row-start-1">
                  {message.flagged ? <Star className="size-3.5 fill-current text-accent" aria-label="Starred" /> : null}
                  <time dateTime={new Date(message.arrived).toISOString()}>{listDate(message.arrived, now, timeZone)}</time>
                </span>
                <span className="col-span-2 truncate text-sm sm:col-span-1 sm:col-start-2 sm:row-start-1">
                  <span className={message.seen ? "text-ink" : "font-semibold text-ink"}>{message.subject}</span>
                  {message.preview ? <span className="text-ink-soft"> — {message.preview}</span> : null}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {page.pages > 1 ? (
        <nav aria-label="Pages" className="mt-4 flex items-center justify-between text-sm">
          {page.page > 1 ? (
            <Link href={folderHref(folder, { q: query, page: page.page - 1 })} data-shortcut="p" className="inline-flex items-center gap-1 rounded-full border border-line bg-card px-4 py-2 hover:bg-card-hover">
              <ChevronLeft className="size-4" aria-hidden="true" /> Newer
            </Link>
          ) : <span />}
          <span className="text-ink-soft">Page {page.page} of {page.pages.toLocaleString("en-US")}</span>
          {page.page < page.pages ? (
            <Link href={folderHref(folder, { q: query, page: page.page + 1 })} data-shortcut="n" className="inline-flex items-center gap-1 rounded-full border border-line bg-card px-4 py-2 hover:bg-card-hover">
              Older <ChevronRight className="size-4" aria-hidden="true" />
            </Link>
          ) : <span />}
        </nav>
      ) : null}
    </section>
  );
}
