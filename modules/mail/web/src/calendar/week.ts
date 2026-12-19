// A week as the calendar page draws it: seven days from Sunday, each with its all-day events and its timed ones
// placed on the day's hours, side by side where they overlap. Pure: the page draws it (src/app/calendar/page.tsx).

import { addDays, dayStart } from "./days";
import type { Occurrence } from "./events";

const MINUTES = 24 * 60;
/** The shortest an event is drawn, so a moment or a five-minute call stays readable. */
const SHORTEST = 20;

export interface Placed<T> {
  readonly event: T;
  /** Minutes from the day's midnight where it's drawn: from its start (or 0 when it began the day before) to its
   * end (or 1440 when it goes on into the next day). */
  readonly top: number;
  readonly bottom: number;
  /** Which of the side-by-side columns it takes, of how many, among the events it overlaps. */
  readonly lane: number;
  readonly lanes: number;
}

export interface WeekDay<T> {
  readonly day: string;
  readonly allDay: T[];
  readonly timed: Placed<T>[];
}

export interface Week<T> {
  readonly days: WeekDay<T>[];
  /** The hours to draw, [from, to): the working day at least, more when events are earlier or later. */
  readonly from: number;
  readonly to: number;
}

/** The Sunday on or before the day. */
export function weekStart(day: string): string {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return addDays(day, -weekday);
}

/** Minutes since midnight on the clock in the time zone. */
export function clockMinutes(at: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return part("hour") * 60 + part("minute");
}

/** The time now, as minutes since midnight on the household's clock. */
export function minutesNow(timeZone: string, now = Date.now()): number {
  return clockMinutes(now, timeZone);
}

/** Side-by-side columns for events that overlap: each takes the first column free at its start, and every event
 * in a run of overlapping ones is drawn as wide as that run's columns allow. */
function lanesFor<T>(spans: { event: T; top: number; bottom: number }[]): Placed<T>[] {
  const sorted = [...spans].sort((a, b) => a.top - b.top || b.bottom - a.bottom);
  const placed: Placed<T>[] = [];
  let run: { event: T; top: number; bottom: number; lane: number }[] = [];
  let runEnd = -1;
  const close = () => {
    const lanes = Math.max(1, ...run.map((r) => r.lane + 1));
    for (const r of run) placed.push({ event: r.event, top: r.top, bottom: r.bottom, lane: r.lane, lanes });
    run = [];
  };
  for (const span of sorted) {
    if (span.top >= runEnd) close();
    const ends: number[] = [];
    for (const r of run) ends[r.lane] = Math.max(ends[r.lane] ?? -1, r.bottom);
    let lane = 0;
    while (ends[lane] !== undefined && (ends[lane] ?? 0) > span.top) lane++;
    run.push({ ...span, lane });
    runEnd = Math.max(runEnd, span.bottom);
  }
  close();
  return placed;
}

export function week<T extends Occurrence>(events: readonly T[], first: string, timeZone: string): Week<T> {
  const days: WeekDay<T>[] = [];
  let from = 7;
  let to = 21;
  for (let n = 0; n < 7; n++) {
    const day = addDays(first, n);
    const midnight = Date.parse(`${day}T00:00:00Z`);
    const begins = dayStart(day, timeZone);
    const ends = dayStart(addDays(day, 1), timeZone);
    const allDay = events
      .filter((e) => e.allDay && e.start <= midnight && e.end > midnight)
      .sort((a, b) => a.start - b.start || a.title.localeCompare(b.title));
    const spans = events
      .filter((e) => !e.allDay && e.start < ends && (e.end > begins || (e.end === e.start && e.start >= begins)))
      .map((event) => {
        const top = event.start <= begins ? 0 : clockMinutes(event.start, timeZone);
        const bottom = event.end >= ends ? MINUTES : clockMinutes(event.end, timeZone);
        return { event, top, bottom: Math.min(MINUTES, Math.max(bottom, top + SHORTEST)) };
      });
    for (const s of spans) {
      from = Math.min(from, Math.floor(s.top / 60));
      to = Math.max(to, Math.ceil(s.bottom / 60));
    }
    days.push({ day, allDay, timed: lanesFor(spans) });
  }
  return { days, from, to: Math.min(24, to) };
}
