"use client";

// The home screen: the mark, the date and search; a greeting and how the home is doing; the bento board; the
// owner's corner. The server sends the first greeting and date (in the computer's time zone); the browser then
// keeps them in its own.

import { useEffect, useState } from "react";
import { formatToday } from "@/home/format";
import { greetingFor } from "@/home/greeting";
import type { Tile } from "@/home/types";
import { Board } from "./Board";
import { CareCorner } from "./CareCorner";
import { Mark } from "./Mark";
import { QuickSearch } from "./QuickSearch";
import { StatusLine } from "./StatusLine";
import { useStatus } from "./useStatus";

interface Props {
  readonly title: string;
  readonly tiles: readonly Tile[];
  readonly appsDomain: string | null;
  readonly initialGreeting: string;
  readonly initialDate: string;
}

function useClock(initialGreeting: string, initialDate: string) {
  const [clock, setClock] = useState({ greeting: initialGreeting, date: initialDate });
  useEffect(() => {
    function tick(): void {
      const now = Date.now();
      setClock({ greeting: greetingFor(new Date(now).getHours()), date: formatToday(now) });
    }
    tick();
    const timer = setInterval(tick, 60_000);
    return () => clearInterval(timer);
  }, []);
  return clock;
}

export function HomeScreen({ title, tiles, appsDomain, initialGreeting, initialDate }: Props) {
  const snapshot = useStatus();
  const { greeting, date } = useClock(initialGreeting, initialDate);
  return (
    <div className="mx-auto flex min-h-dvh max-w-5xl flex-col px-4 sm:px-6 lg:px-8">
      <a
        href="#main"
        className="sr-only rounded-lg bg-card px-3 py-2 focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-10"
      >
        Skip to your apps
      </a>
      <header className="flex items-center justify-between gap-4 py-5 sm:py-6">
        <Mark title={title} />
        <div className="flex items-center gap-4">
          <p className="hidden text-sm text-ink-soft sm:block">{date}</p>
          <QuickSearch tiles={tiles} />
        </div>
      </header>
      <main id="main" tabIndex={-1} className="flex-1 pb-12 pt-4 outline-none sm:pt-8">
        <h1 className="font-serif text-4xl font-medium leading-tight tracking-tight sm:text-5xl">{greeting}</h1>
        <p className="mt-1 text-sm text-ink-soft sm:hidden">{date}</p>
        <StatusLine snapshot={snapshot} tiles={tiles} />
        <Board tiles={tiles} snapshot={snapshot} />
        <CareCorner tiles={tiles} snapshot={snapshot} />
      </main>
      <footer className="border-t border-line py-6 text-sm text-ink-soft">
        <p>
          On a phone, add this page to your home screen to open it like an app.
          {appsDomain !== null ? <span className="whitespace-nowrap"> It lives at {appsDomain}.</span> : null}
        </p>
      </footer>
    </div>
  );
}
