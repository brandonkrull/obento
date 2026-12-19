import { ChevronLeft, ChevronRight, Plus, Repeat } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Shell } from "@/components/Shell";
import { Unavailable } from "@/components/Unavailable";
import { WeekView } from "@/components/WeekView";
import { addDays, dayLabel, dayStart, isDay, timeLabel, todayIn } from "@/calendar/days";
import { agenda } from "@/calendar/events";
import { minutesNow, week, weekStart } from "@/calendar/week";
import { CalendarRefused, CalendarUnavailable, calendarEnabled, calendars, events, type CalendarEvent, type CalendarInfo } from "@/server/calendar";
import { mailEnv } from "@/server/mail";
import { forPerson } from "@/server/pages";

export const dynamic = "force-dynamic";

/** Days the list shows at once, and how far Earlier and Later go there; the week view goes a week. */
const DAYS = 28;

const DONE: Record<string, string> = {
  saved: "Saved. Phones and Google Calendar get it within a few minutes.",
  deleted: "Deleted. Phones and Google Calendar drop it within a few minutes.",
};

interface Props {
  readonly searchParams: Promise<{ from?: string; view?: string; done?: string; problem?: string }>;
}

function eventHref(event: CalendarEvent): string {
  return `/calendar/${encodeURIComponent(event.calendar)}/${encodeURIComponent(event.file)}`;
}

function When({ event, timeZone }: { readonly event: CalendarEvent; readonly timeZone: string }) {
  if (event.allDay) return <span>All day</span>;
  return (
    <span>
      {timeLabel(event.start, timeZone)}
      {event.end > event.start ? <span className="hidden sm:inline">&ndash;{timeLabel(event.end, timeZone)}</span> : null}
    </span>
  );
}

export default async function CalendarPage({ searchParams }: Props) {
  if (!calendarEnabled()) notFound();
  const { from, view, done, problem } = await searchParams;
  const timeZone = mailEnv().timeZone ?? "UTC";
  const today = todayIn(timeZone);
  const list = view === "list";
  const asked = from !== undefined && isDay(from) ? from : today;
  const first = list ? asked : weekStart(asked);
  const span = list ? DAYS : 7;
  const here = (day: string) => `/calendar?from=${day}${list ? "&view=list" : ""}`;
  const loaded = await forPerson(async ({ credentials, accounts, folders }) => {
    try {
      const all = await calendars(credentials);
      // A day either side, for all-day events (kept in UTC days) and events crossing midnight.
      const found = await events(credentials, all, dayStart(addDays(first, -1), timeZone), dayStart(addDays(first, span + 1), timeZone));
      return { person: credentials.person, accounts, folders, all, found, failed: null };
    } catch (error) {
      if (!(error instanceof CalendarUnavailable || error instanceof CalendarRefused)) throw error;
      return { person: credentials.person, accounts, folders, all: [] as CalendarInfo[], found: [] as CalendarEvent[], failed: error.message };
    }
  });
  if (!loaded.ok) return <Unavailable />;
  const { person, accounts, folders, all, found, failed } = loaded.value;
  const colours = new Map(all.map((c) => [c.id, c.color]));
  const names = new Map(all.map((c) => [c.id, c.name]));
  const days = agenda(found, first, DAYS, timeZone);
  const thisWeek = weekStart(today);
  const tool = "inline-flex items-center gap-1 rounded-full border border-line bg-card px-3 py-1.5 text-sm hover:bg-card-hover";

  return (
    <Shell person={person} folders={folders} accounts={accounts} current="/calendar">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-2xl font-medium tracking-tight sm:text-3xl">Calendar</h1>
        <nav aria-label="Weeks" className="flex flex-wrap items-center gap-2">
          <span className="inline-flex rounded-full border border-line bg-card p-0.5 text-sm">
            <Link href={`/calendar?from=${first}`} aria-current={list ? undefined : "page"} className="rounded-full px-3 py-1 hover:bg-card-hover aria-[current=page]:bg-accent-soft aria-[current=page]:font-medium">Week</Link>
            <Link href={`/calendar?from=${first}&view=list`} aria-current={list ? "page" : undefined} className="rounded-full px-3 py-1 hover:bg-card-hover aria-[current=page]:bg-accent-soft aria-[current=page]:font-medium">List</Link>
          </span>
          <Link href={here(addDays(first, -span))} data-shortcut="p" className={tool} aria-label={list ? "Earlier four weeks" : "Earlier week"}>
            <ChevronLeft className="size-4" aria-hidden="true" /> Earlier
          </Link>
          {(list ? first !== today : first !== thisWeek) ? <Link href={list ? "/calendar?view=list" : "/calendar"} className={tool}>Today</Link> : null}
          <Link href={here(addDays(first, span))} data-shortcut="n" className={tool} aria-label={list ? "Later four weeks" : "Later week"}>
            Later <ChevronRight className="size-4" aria-hidden="true" />
          </Link>
          <Link href={`/calendar/new?day=${first}`} className="inline-flex items-center gap-1.5 rounded-full bg-accent px-4 py-1.5 text-sm font-medium text-paper hover:opacity-90">
            <Plus className="size-4" aria-hidden="true" /> New event
          </Link>
        </nav>
      </div>

      {done && DONE[done] ? <p role="status" className="mb-4 rounded-xl bg-accent-soft px-4 py-2.5 text-sm">{DONE[done]}</p> : null}
      {problem ? <p role="alert" className="mb-4 rounded-xl bg-accent-soft px-4 py-2.5 text-sm text-attention">That didn&rsquo;t work: {problem}</p> : null}

      {failed !== null ? (
        <p role="alert" className="rounded-2xl border border-line bg-card px-5 py-8 text-center text-ink-soft">
          Your calendars can&rsquo;t be reached right now ({failed}). Try again in a minute.
        </p>
      ) : (
        <>
          <ul aria-label="Your calendars" className="mb-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-soft">
            {all.map((c) => (
              <li key={c.id} className="inline-flex items-center gap-1.5">
                <span aria-hidden="true" className="size-2.5 rounded-full bg-accent" style={c.color ? { backgroundColor: c.color } : undefined} />
                {c.name}
                {c.readOnly ? <span className="sr-only"> (read only)</span> : null}
              </li>
            ))}
          </ul>
          {!list ? (
            <WeekView week={week(found, first, timeZone)} today={today} timeZone={timeZone} colours={colours} nowMinutes={minutesNow(timeZone)} />
          ) : days.length === 0 ? (
            <p className="rounded-2xl border border-line bg-card px-5 py-8 text-center text-ink-soft">Nothing in these four weeks.</p>
          ) : (
            <ol className="flex flex-col gap-4">
              {days.map(({ day, events: on }) => (
                <li key={day}>
                  <h2 className={`mb-1.5 text-sm font-medium ${day === today ? "text-accent" : "text-ink-soft"}`}>{dayLabel(day, today)}</h2>
                  <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card">
                    {on.map((event) => (
                      <li key={`${event.calendar}/${event.file}/${event.start}`}>
                        <Link href={eventHref(event)} className="flex items-baseline gap-3 px-4 py-2 hover:bg-card-hover sm:px-5">
                          <span aria-hidden="true" className="size-2.5 shrink-0 translate-y-[-1px] self-center rounded-full bg-accent" style={colours.get(event.calendar) ? { backgroundColor: colours.get(event.calendar) } : undefined} />
                          <span className="w-[4.75rem] shrink-0 whitespace-nowrap text-sm tabular-nums text-ink-soft sm:w-40"><When event={event} timeZone={timeZone} /></span>
                          <span className="min-w-0 flex-1 truncate text-sm">
                            <span className="font-medium">{event.title}</span>
                            {event.recurring ? <Repeat className="ml-1.5 inline size-3.5 text-ink-soft" aria-label="Repeats" /> : null}
                            {event.location ? <span className="text-ink-soft"> &middot; {event.location}</span> : null}
                          </span>
                          <span className="hidden max-w-40 shrink-0 truncate text-xs text-ink-soft sm:inline">{names.get(event.calendar)}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
    </Shell>
  );
}
