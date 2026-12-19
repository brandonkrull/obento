// Every signed-in page: the mark, search and Write along the top; the folders beside the content on wide screens
// and in a row under the top on phones.

import { PenLine, Search } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { signOut } from "@/app/signin/actions";
import { DRAFTS, EVERYTHING } from "@/mail/folders";
import { folderHref } from "@/mail/links";
import type { Account, Folder } from "@/mail/types";
import { calendarEnabled } from "@/server/calendar";
import { liveEnabled } from "@/server/live";
import { Mark } from "./Mark";

interface Props {
  readonly person: string;
  readonly folders: readonly Folder[];
  /** The person's accounts, for their live inboxes (none: the archive only). */
  readonly accounts?: readonly Account[];
  /** The folder's path, or an inbox's address (/inbox, /inbox/Gmail), or null. */
  readonly current: string | null;
  readonly query?: string;
  /** Where the search box searches (the current folder, or the inbox). */
  readonly searchAction?: string;
  readonly children: ReactNode;
}

function NavLink({ href, label, current, depth = 0, title }: { readonly href: string; readonly label: string; readonly current: boolean; readonly depth?: number; readonly title?: string }) {
  return (
    <Link
      href={href}
      aria-current={current ? "page" : undefined}
      className={`block truncate rounded-lg px-3 py-1.5 text-sm ${current ? "bg-accent-soft font-medium text-accent" : "text-ink-soft hover:bg-card-hover hover:text-ink"}`}
      style={{ paddingLeft: `${0.75 + depth * 0.9}rem` }}
      title={title}
    >
      {label}
    </Link>
  );
}

function Heading({ children }: { readonly children: ReactNode }) {
  return <li className="hidden px-3 pb-1 pt-3 text-xs font-medium uppercase tracking-wide text-ink-soft/80 first:pt-0 md:block">{children}</li>;
}

export function Shell({ person, folders, accounts = [], current, query, searchAction, children }: Props) {
  const live = liveEnabled() && accounts.length > 0;
  const searchIn = searchAction ?? folderHref(current !== null && !current.startsWith("/") ? current : EVERYTHING);
  return (
    <div className="mx-auto flex min-h-dvh max-w-6xl flex-col px-4 sm:px-6 lg:px-8">
      <a href="#main" className="sr-only rounded-lg bg-card px-3 py-2 focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-10">
        Skip to your mail
      </a>
      <header className="flex flex-wrap items-center gap-x-4 gap-y-3 py-4 sm:py-5">
        <Link href={folderHref(EVERYTHING)} className="rounded-lg">
          <Mark title="Mail" />
        </Link>
        <form action={searchIn} method="get" role="search" className="order-last flex w-full items-center gap-2 rounded-full border border-line bg-card px-4 py-2 sm:order-none sm:ml-4 sm:w-auto sm:flex-1">
          <Search className="size-4 shrink-0 text-ink-soft" aria-hidden="true" />
          <label className="sr-only" htmlFor="q">Search your mail</label>
          <input
            id="q"
            name="q"
            type="search"
            defaultValue={query ?? ""}
            placeholder="Search mail"
            className="min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-ink-soft/70 sm:text-sm"
          />
        </form>
        <div className="ml-auto flex items-center gap-2 sm:ml-0">
          <Link href="/write" data-shortcut="c" className="inline-flex items-center gap-2 rounded-full bg-accent px-4 py-2 text-sm font-medium text-paper hover:opacity-90">
            <PenLine className="size-4" aria-hidden="true" />
            Write
          </Link>
          <form action={signOut}>
            <button type="submit" className="rounded-full px-3 py-2 text-sm text-ink-soft hover:bg-card-hover hover:text-ink" title={`Signed in as ${person}`}>
              Sign out
            </button>
          </form>
        </div>
      </header>
      <div className="flex flex-1 flex-col gap-4 pb-10 md:flex-row md:gap-8">
        <nav aria-label="Folders" className="-mx-4 overflow-x-auto px-4 md:mx-0 md:w-56 md:shrink-0 md:overflow-visible md:px-0">
          <ul className="flex gap-1 md:sticky md:top-4 md:flex-col">
            {calendarEnabled() ? (
              <li className="shrink-0 md:shrink md:pb-2">
                <NavLink href="/calendar" label="Calendar" current={current === "/calendar"} />
              </li>
            ) : null}
            {live ? (
              <>
                <Heading>Inboxes</Heading>
                <li className="shrink-0 md:shrink">
                  <NavLink href="/inbox" label={accounts.length > 1 ? "All inboxes" : "Inbox"} current={current === "/inbox"} />
                </li>
                {accounts.length > 1
                  ? accounts.map((account) => {
                      const href = `/inbox/${encodeURIComponent(account.folder)}`;
                      return (
                        <li key={href} className="shrink-0 md:shrink">
                          <NavLink href={href} label={account.address} current={current === href} depth={1} />
                        </li>
                      );
                    })
                  : null}
                <Heading>Kept at home</Heading>
              </>
            ) : null}
            {folders.map((folder) => (
              <li key={folder.path} className="shrink-0 md:shrink">
                <NavLink href={folderHref(folder.path)} label={folder.label} current={folder.path === current} depth={folder.depth} title={folder.path} />
              </li>
            ))}
          </ul>
        </nav>
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 outline-none">
          {children}
        </main>
      </div>
      {/* Targets for g a, g d and g i, and the hint for the shortcut list (wide screens, where there's a keyboard). */}
      <Link href={folderHref(EVERYTHING)} data-shortcut="g a" className="hidden" tabIndex={-1} aria-hidden="true" />
      <Link href={folderHref(DRAFTS)} data-shortcut="g d" className="hidden" tabIndex={-1} aria-hidden="true" />
      {live ? <Link href="/inbox" data-shortcut="g i" className="hidden" tabIndex={-1} aria-hidden="true" /> : null}
      {calendarEnabled() ? <Link href="/calendar" data-shortcut="g k" className="hidden" tabIndex={-1} aria-hidden="true" /> : null}
      <p className="hidden pb-6 text-xs text-ink-soft md:block">Press <kbd className="rounded border border-line bg-card px-1">?</kbd> for keyboard shortcuts.</p>

    </div>
  );
}
