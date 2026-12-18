// How dates, people and sizes read in the list and the message.

import type { Address } from "./types";

const DAY = 86_400_000;

/** For the list: the time today, the weekday this week, the month and day this year, else the date with year. */
export function listDate(when: number, now: number, timeZone?: string): string {
  const options = timeZone === undefined ? {} : { timeZone };
  const day = (ms: number) => new Date(ms).toLocaleDateString("en-CA", options);
  if (day(when) === day(now)) return new Date(when).toLocaleTimeString("en-US", { ...options, hour: "numeric", minute: "2-digit" });
  if (now - when < 6 * DAY && when < now) return new Date(when).toLocaleDateString("en-US", { ...options, weekday: "short" });
  const year = (ms: number) => new Date(ms).toLocaleDateString("en-US", { ...options, year: "numeric" });
  if (year(when) === year(now)) return new Date(when).toLocaleDateString("en-US", { ...options, month: "short", day: "numeric" });
  return new Date(when).toLocaleDateString("en-US", { ...options, month: "short", day: "numeric", year: "numeric" });
}

/** For the message: the full date and time. */
export function fullDate(when: number, timeZone?: string): string {
  return new Date(when).toLocaleString("en-US", {
    ...(timeZone === undefined ? {} : { timeZone }),
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** A person's name, or their address when the mail gives no name. */
export function displayName(address: Address | null): string {
  if (address === null) return "Unknown sender";
  return address.name.trim() || address.address;
}

export function fileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
