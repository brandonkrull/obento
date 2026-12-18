"use client";

// A live inbox: conversations newest first, each with a box to choose it; with any chosen, the toolbar acts on
// them (archive, delete, read, unread, spam). x chooses the focused one; e, #, Shift-I, Shift-U and ! act on the
// chosen ones, or on the focused one when none is (components/Shortcuts.tsx). It shows itself again when the
// mail changes (new mail, or read or archived elsewhere), but not while something is chosen: then once nothing is.

import { Archive, ChevronLeft, ChevronRight, MailOpen, Mail, Paperclip, ShieldAlert, Star, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { act } from "@/app/live/actions";
import { listDate } from "@/mail/format";
import { ownLabels } from "@/mail/labels";
import { selectionKey } from "@/mail/selection";
import type { LiveInbox } from "@/mail/types";
import { RememberList } from "./RememberList";
import { useLiveChanges } from "./useLiveChanges";

interface Props {
  readonly inbox: LiveInbox;
  /** The inbox's own address in the app (for paging and coming back). */
  readonly here: string;
  readonly query: string;
  readonly showAccount: boolean;
  readonly now: number;
  readonly timeZone: string | undefined;
}

const AHEAD_MS = 120;

const tool = "inline-flex items-center gap-1.5 rounded-full border border-line bg-card px-3 py-1.5 text-sm hover:bg-card-hover disabled:opacity-50";

function conversationHref(account: string, thread: string, here: string): string {
  return `/c/${encodeURIComponent(account)}/${thread}${here === "/inbox" ? "" : "?from=account"}`;
}

function pageHref(here: string, query: string, page: number): string {
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  if (page > 1) params.set("page", String(page));
  const search = params.toString();
  return `${here}${search ? `?${search}` : ""}`;
}

export function LiveList({ inbox, here, query, showAccount, now, timeZone }: Props) {
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const router = useRouter();
  // A conversation that stays focused (j/k) or under the pointer a moment is fetched ahead, so opening it is
  // instant. Fetching doesn't mark it read: the conversation page does that once it's shown (MarkRead).
  const ahead = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const fetchAhead = useCallback(
    (href: string) => {
      clearTimeout(ahead.current);
      ahead.current = setTimeout(() => router.prefetch(href, { kind: "full" }), AHEAD_MS);
    },
    [router],
  );
  useEffect(() => () => clearTimeout(ahead.current), []);
  // News while something is chosen waits (behind) until nothing is, so the list doesn't change under the choice.
  const choosing = useRef(false);
  const behind = useRef(false);
  useEffect(() => {
    choosing.current = chosen.size > 0;
    if (choosing.current || !behind.current) return;
    behind.current = false;
    router.refresh();
  }, [chosen, router]);
  useLiveChanges(
    useCallback(() => {
      if (choosing.current) behind.current = true;
      else router.refresh();
    }, [router]),
  );
  const back = pageHref(here, query, inbox.page);
  const toggle = (key: string, on: boolean) =>
    setChosen((current) => {
      const next = new Set(current);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  return (
    <form action={act} data-live-list className="flex flex-col gap-3">
      <RememberList hrefs={inbox.threads.map((t) => conversationHref(t.account, t.thread, here))} />
      <input type="hidden" name="back" value={back} />
      {/* On phones the toolbar shows once something is chosen; wider screens always show it. */}
      <div className={`${chosen.size === 0 ? "hidden sm:flex" : "flex"} flex-wrap items-center gap-2`} role="toolbar" aria-label="With the chosen conversations">
        <button type="submit" name="action" value="archive" data-shortcut="e" disabled={chosen.size === 0} className={tool}>
          <Archive className="size-4" aria-hidden="true" /> Archive
        </button>
        <button type="submit" name="action" value="trash" data-shortcut="#" disabled={chosen.size === 0} className={tool}>
          <Trash2 className="size-4" aria-hidden="true" /> Delete
        </button>
        <button type="submit" name="action" value="read" data-shortcut="I" disabled={chosen.size === 0} className={tool}>
          <MailOpen className="size-4" aria-hidden="true" /> Mark read
        </button>
        <button type="submit" name="action" value="unread" data-shortcut="U" disabled={chosen.size === 0} className={tool}>
          <Mail className="size-4" aria-hidden="true" /> Mark unread
        </button>
        <button type="submit" name="action" value="spam" data-shortcut="!" disabled={chosen.size === 0} className={tool}>
          <ShieldAlert className="size-4" aria-hidden="true" /> Spam
        </button>
        {chosen.size > 0 ? <span className="text-sm text-ink-soft">{chosen.size} chosen</span> : null}
      </div>

      {inbox.threads.length === 0 ? (
        <p className="rounded-2xl border border-line bg-card px-5 py-8 text-center text-ink-soft">
          {query ? "Nothing in the inbox matches. Try All mail, which has everything." : "Nothing in the inbox. Nicely done."}
        </p>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card">
          {inbox.threads.map((thread) => {
            const key = selectionKey(thread.account, thread.thread);
            const labels = ownLabels(thread.latest.labels);
            const people = thread.people.length ? thread.people.join(", ") : thread.latest.from?.address ?? "Unknown sender";
            const href = conversationHref(thread.account, thread.thread, here);
            return (
              // The whole row (checkbox included) lights up when its conversation is focused (j/k, Tab).
              <li
                key={key}
                className={`flex items-stretch hover:bg-card-hover has-[[data-row]:focus-visible]:bg-card-hover has-[[data-row]:focus-visible]:outline-2 has-[[data-row]:focus-visible]:-outline-offset-2 has-[[data-row]:focus-visible]:outline-accent ${chosen.has(key) ? "bg-accent-soft" : ""}`}
              >
                <label className="flex cursor-pointer items-center pl-4 pr-1 sm:pl-5">
                  <span className="sr-only">Choose {thread.latest.subject}</span>
                  <input
                    type="checkbox"
                    name="chosen"
                    value={key}
                    checked={chosen.has(key)}
                    onChange={(event) => toggle(key, event.currentTarget.checked)}
                    className="size-4 accent-[var(--accent)]"
                  />
                </label>
                <Link
                  href={href}
                  onFocus={() => fetchAhead(href)}
                  onMouseEnter={() => fetchAhead(href)}
                  onMouseLeave={() => clearTimeout(ahead.current)}
                  data-row
                  className="grid min-w-0 flex-1 grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 py-3 pl-2 pr-4 focus-visible:outline-none sm:pr-5"
                >
                  <span className={`truncate ${thread.unread ? "font-semibold text-ink" : "text-ink-soft"}`}>
                    {thread.unread ? <span className="sr-only">Unread. </span> : null}
                    {people}
                    {thread.count > 1 ? <span className="ml-1 text-xs font-normal text-ink-soft">{thread.count}</span> : null}
                  </span>
                  <span className="flex items-center gap-1.5 whitespace-nowrap text-xs text-ink-soft">
                    {thread.attachments ? <Paperclip className="size-3.5" aria-label="Has attachments" /> : null}
                    {thread.starred ? <Star className="size-3.5 fill-current text-accent" aria-label="Starred" /> : null}
                    {showAccount ? <span className="hidden max-w-40 truncate sm:inline">{thread.address}</span> : null}
                    <time dateTime={new Date(thread.latest.arrived * 1000).toISOString()}>{listDate(thread.latest.arrived * 1000, now, timeZone)}</time>
                  </span>
                  <span className="col-span-2 flex min-w-0 items-center gap-1.5 text-sm">
                    {labels.map((label) => (
                      <span key={label} className="shrink-0 rounded-md bg-paper-deep px-1.5 py-0.5 text-xs text-ink-soft">{label}</span>
                    ))}
                    <span className="truncate">
                      <span className={thread.unread ? "font-semibold text-ink" : "text-ink"}>{thread.latest.subject}</span>
                      {thread.latest.preview ? <span className="text-ink-soft"> — {thread.latest.preview}</span> : null}
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {inbox.page > 1 || inbox.more ? (
        <nav aria-label="Pages" className="flex items-center justify-between text-sm">
          {inbox.page > 1 ? (
            <Link href={pageHref(here, query, inbox.page - 1)} data-shortcut="p" className={tool}>
              <ChevronLeft className="size-4" aria-hidden="true" /> Newer
            </Link>
          ) : <span />}
          <span className="text-ink-soft">Page {inbox.page}</span>
          {inbox.more ? (
            <Link href={pageHref(here, query, inbox.page + 1)} data-shortcut="n" className={tool}>
              Older <ChevronRight className="size-4" aria-hidden="true" />
            </Link>
          ) : <span />}
        </nav>
      ) : null}
    </form>
  );
}
