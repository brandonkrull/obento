// Days as the calendar page counts them: YYYY-MM-DD in the household's time zone.

import { zonedToUtc } from "./events";

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isDay(value: string): boolean {
  const found = DAY.exec(value);
  return found !== null && !Number.isNaN(Date.UTC(Number(found[1]), Number(found[2]) - 1, Number(found[3])));
}

export function todayIn(timeZone: string, now = Date.now()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function addDays(day: string, days: number): string {
  const [, y, m, d] = DAY.exec(day) ?? [];
  return new Date(Date.UTC(Number(y), Number(m) - 1, Number(d) + days)).toISOString().slice(0, 10);
}

/** The instant the day begins in the time zone. */
export function dayStart(day: string, timeZone: string): number {
  const [, y, m, d] = DAY.exec(day) ?? [];
  return zonedToUtc(Number(y), Number(m), Number(d), 0, 0, 0, timeZone);
}

/** "Today", "Tomorrow", or "Friday, December 25". */
export function dayLabel(day: string, today: string): string {
  if (day === today) return "Today";
  if (day === addDays(today, 1)) return "Tomorrow";
  const [, y, m, d] = DAY.exec(day) ?? [];
  const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  const sameYear = day.slice(0, 4) === today.slice(0, 4);
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) }).format(date);
}

export function timeLabel(at: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(at);
}
