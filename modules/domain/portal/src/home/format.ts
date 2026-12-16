// Numbers and dates the way a person says them. Sizes use 1000 (as drives are sold), times round to what matters.

const SIZE_UNITS = ["bytes", "KB", "MB", "GB", "TB", "PB"] as const;

export function formatBytes(bytes: number): string {
  let value = bytes;
  let unit = 0;
  while (value >= 1000 && unit < SIZE_UNITS.length - 1) {
    value /= 1000;
    unit += 1;
  }
  const digits = unit === 0 || value >= 10 ? 0 : 1;
  return `${value.toFixed(digits)} ${SIZE_UNITS[unit]}`;
}

const NBSP = "\u00a0";

/** Battery time left: "1 h 40", "25 min" (with no-break spaces, so it never splits across lines). */
export function formatRuntime(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes}${NBSP}min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours}${NBSP}h` : `${hours}${NBSP}h${NBSP}${String(rest).padStart(2, "0")}`;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** How long the computer has been on: "3 days", "5 hours", "12 minutes". */
export function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / 86_400);
  if (days >= 1) return plural(days, "day");
  const hours = Math.floor(seconds / 3600);
  if (hours >= 1) return plural(hours, "hour");
  return plural(Math.max(1, Math.floor(seconds / 60)), "minute");
}

function dayKey(millis: number, timeZone: string | undefined): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(millis);
}

/** When something happened: "today", "yesterday", "on Tuesday", "on 2 December", "on 2 December 2025". */
export function formatWhen(millis: number, now: number, timeZone?: string): string {
  if (dayKey(millis, timeZone) === dayKey(now, timeZone)) return "today";
  if (dayKey(millis, timeZone) === dayKey(now - 86_400_000, timeZone)) return "yesterday";
  const age = now - millis;
  if (age > 0 && age < 6 * 86_400_000) {
    return `on ${new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "long" }).format(millis)}`;
  }
  const sameYear =
    new Intl.DateTimeFormat("en", { timeZone, year: "numeric" }).format(millis) ===
    new Intl.DateTimeFormat("en", { timeZone, year: "numeric" }).format(now);
  const options: Intl.DateTimeFormatOptions = sameYear
    ? { timeZone, day: "numeric", month: "long" }
    : { timeZone, day: "numeric", month: "long", year: "numeric" };
  return `on ${new Intl.DateTimeFormat("en-GB", options).format(millis)}`;
}

/** The date in the header: "Wednesday 16 December". */
export function formatToday(now: number, timeZone?: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "long", day: "numeric", month: "long" }).format(now);
}
