// Events as the calendar page shows them, from the iCalendar text the calendar server keeps (RFC 5545), and back:
// a repeating event becomes each of its occurrences in the weeks shown (with its exceptions and cancellations),
// times are turned into instants by their own time zone, and new or changed events are written as iCalendar.
// Pure: the calendar server (src/server/calendar.ts) fetches and stores the text.

import ICAL from "ical.js";

export interface Occurrence {
  readonly uid: string;
  readonly title: string;
  readonly location: string;
  readonly description: string;
  /** Milliseconds since 1970. An all-day event starts at 00:00 UTC on its first day and ends (exclusive) at
   * 00:00 UTC after its last. */
  readonly start: number;
  readonly end: number;
  readonly allDay: boolean;
  readonly recurring: boolean;
}

/** What the event form edits. Days are YYYY-MM-DD, times HH:MM, both as the person reads them in timeZone. */
export interface EventFields {
  readonly title: string;
  readonly location: string;
  readonly description: string;
  readonly allDay: boolean;
  readonly startDay: string;
  readonly startTime: string;
  readonly endDay: string;
  readonly endTime: string;
}

/** Occurrences of a repeating event looked at, at most: a daily event over decades is still quick. */
const MOST_STEPS = 20_000;

function offsetAt(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(instant));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second")) - Math.floor(instant / 1000) * 1000;
}

/** The instant a wall-clock time in an IANA time zone stands for (the later one in a DST overlap). */
export function zonedToUtc(year: number, month: number, day: number, hour: number, minute: number, second: number, timeZone: string): number {
  const wall = Date.UTC(year, month - 1, day, hour, minute, second);
  const first = wall - offsetAt(wall, timeZone);
  return wall - offsetAt(first, timeZone);
}

function knownZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** An iCalendar time as an instant: UTC, by its TZID when the browser knows that zone, else by the VTIMEZONE the
 * file carried (or the server's own zone for a floating time). */
function instant(time: ICAL.Time, tzid: string | null): number {
  if (time.isDate) return Date.UTC(time.year, time.month - 1, time.day);
  if (time.zone === ICAL.Timezone.utcTimezone) return Date.UTC(time.year, time.month - 1, time.day, time.hour, time.minute, time.second);
  if (tzid && knownZone(tzid)) return zonedToUtc(time.year, time.month, time.day, time.hour, time.minute, time.second, tzid);
  return time.toJSDate().getTime();
}

function text(component: ICAL.Component, name: string): string {
  const value = component.getFirstPropertyValue(name);
  return typeof value === "string" ? value.trim() : "";
}

function tzidOf(component: ICAL.Component, name: string): string | null {
  const parameter = component.getFirstProperty(name)?.getParameter("tzid");
  return typeof parameter === "string" ? parameter : null;
}

function parsed(ics: string): ICAL.Component {
  const calendar = new ICAL.Component(ICAL.parse(ics));
  for (const zone of calendar.getAllSubcomponents("vtimezone")) {
    const timezone = new ICAL.Timezone(zone);
    if (!ICAL.TimezoneService.has(timezone.tzid)) ICAL.TimezoneService.register(timezone);
  }
  return calendar;
}

function occurrence(event: ICAL.Event, start: ICAL.Time, end: ICAL.Time, item: ICAL.Event, recurring: boolean): Occurrence {
  const component = item.component;
  const allDay = start.isDate;
  const startAt = instant(start, tzidOf(component, "dtstart"));
  let endAt = instant(end, tzidOf(component, "dtend") ?? tzidOf(component, "dtstart"));
  // No DTEND: a day for an all-day event, the moment itself otherwise.
  if (endAt <= startAt) endAt = allDay ? startAt + 86_400_000 : startAt;
  return {
    uid: event.uid,
    title: text(component, "summary") || "(no title)",
    location: text(component, "location"),
    description: text(component, "description"),
    start: startAt,
    end: endAt,
    allDay,
    recurring,
  };
}

/** The events in one calendar object (an .ics file) that overlap [from, to): each occurrence of a repeating one. */
export function occurrences(ics: string, from: number, to: number): Occurrence[] {
  const calendar = parsed(ics);
  const components = calendar.getAllSubcomponents("vevent");
  const masters = components.filter((c) => !c.hasProperty("recurrence-id"));
  const out: Occurrence[] = [];
  for (const master of masters) {
    const event = new ICAL.Event(master);
    if (text(master, "status").toUpperCase() === "CANCELLED") continue;
    for (const exception of components.filter((c) => c.hasProperty("recurrence-id") && text(c, "uid") === event.uid)) {
      event.relateException(new ICAL.Event(exception));
    }
    if (!event.isRecurring()) {
      const once = occurrence(event, event.startDate, event.endDate, event, false);
      if (once.start < to && (once.end > from || (once.end === once.start && once.start >= from))) out.push(once);
      continue;
    }
    const steps = event.iterator();
    for (let n = 0, next = steps.next(); next && n < MOST_STEPS; n++, next = steps.next()) {
      const details = event.getOccurrenceDetails(next);
      const one = occurrence(event, details.startDate, details.endDate, details.item, true);
      if (one.start >= to) break;
      if (one.end > from && text(details.item.component, "status").toUpperCase() !== "CANCELLED") out.push(one);
    }
  }
  // Changed dates without their series: Google's file for an invitation to some dates of someone else's series.
  const series = new Set(masters.map((c) => text(c, "uid")));
  for (const lone of components.filter((c) => c.hasProperty("recurrence-id") && !series.has(text(c, "uid")))) {
    if (text(lone, "status").toUpperCase() === "CANCELLED") continue;
    const event = new ICAL.Event(lone);
    const one = occurrence(event, event.startDate, event.endDate, event, true);
    if (one.start < to && (one.end > from || (one.end === one.start && one.start >= from))) out.push(one);
  }
  return out;
}

/** A calendar object's main event, as the form shows it. */
export function fieldsOf(ics: string, timeZone: string): (EventFields & { readonly recurring: boolean; readonly seriesElsewhere: boolean }) | null {
  const events = parsed(ics).getAllSubcomponents("vevent");
  // Without its series (some dates of someone else's), the first date stands for the file, which isn't changed here.
  const master = events.find((c) => !c.hasProperty("recurrence-id")) ?? events[0];
  if (master === undefined) return null;
  const seriesElsewhere = master.hasProperty("recurrence-id");
  const event = new ICAL.Event(master);
  const one = occurrence(event, event.startDate, event.endDate, event, seriesElsewhere || event.isRecurring());
  const day = (at: number, zone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
  const time = (at: number) => new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
  return {
    title: one.title === "(no title)" ? "" : one.title,
    location: one.location,
    description: one.description,
    allDay: one.allDay,
    startDay: day(one.start, one.allDay ? "UTC" : timeZone),
    startTime: one.allDay ? "09:00" : time(one.start),
    // The form's end day is the last day, not the day after.
    endDay: day(one.allDay ? one.end - 86_400_000 : one.end, one.allDay ? "UTC" : timeZone),
    endTime: one.allDay ? "10:00" : time(one.end),
    recurring: one.recurring,
    seriesElsewhere,
  };
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^(\d{2}):(\d{2})$/;

/** Why the fields can't make an event, or null. */
export function problemWith(fields: EventFields): string | null {
  if (!fields.title.trim()) return "Give the event a title.";
  if (!DAY.test(fields.startDay) || !DAY.test(fields.endDay)) return "Choose the days it's on.";
  if (!fields.allDay && (!TIME.test(fields.startTime) || !TIME.test(fields.endTime))) return "Choose when it starts and ends.";
  if (fields.endDay < fields.startDay) return "It can't end before it starts.";
  if (!fields.allDay && fields.endDay === fields.startDay && fields.endTime < fields.startTime) return "It can't end before it starts.";
  return null;
}

function dayTime(day: string, time: string, timeZone: string): number {
  const [, y, m, d] = DAY.exec(day) ?? [];
  const [, h, min] = TIME.exec(time) ?? [];
  return zonedToUtc(Number(y), Number(m), Number(d), Number(h), Number(min), 0, timeZone);
}

function asTime(fields: EventFields, which: "start" | "end", timeZone: string): ICAL.Time {
  const day = which === "start" ? fields.startDay : fields.endDay;
  if (fields.allDay) {
    const date = ICAL.Time.fromDateString(day);
    // iCalendar's all-day end is the day after the last.
    if (which === "end") date.adjust(1, 0, 0, 0);
    return date;
  }
  const at = new Date(dayTime(day, which === "start" ? fields.startTime : fields.endTime, timeZone));
  return ICAL.Time.fromData({
    year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, day: at.getUTCDate(),
    hour: at.getUTCHours(), minute: at.getUTCMinutes(), second: 0, isDate: false,
  }, ICAL.Timezone.utcTimezone);
}

function stamp(now: number): ICAL.Time {
  return ICAL.Time.fromJSDate(new Date(now), true);
}

function setText(event: ICAL.Component, name: string, value: string): void {
  if (value.trim()) event.updatePropertyWithValue(name, value.trim());
  else event.removeAllProperties(name);
}

function setTimes(event: ICAL.Component, fields: EventFields, timeZone: string): void {
  event.removeAllProperties("dtstart");
  event.removeAllProperties("dtend");
  event.removeAllProperties("duration");
  event.addPropertyWithValue("dtstart", asTime(fields, "start", timeZone));
  event.addPropertyWithValue("dtend", asTime(fields, "end", timeZone));
}

/** A new calendar object holding one event. Timed events are written in UTC, which every calendar reads alike. */
export function newEvent(fields: EventFields, uid: string, now: number, timeZone: string): string {
  const calendar = new ICAL.Component(["vcalendar", [], []]);
  calendar.updatePropertyWithValue("prodid", "-//obento//mail app calendar//EN");
  calendar.updatePropertyWithValue("version", "2.0");
  const event = new ICAL.Component("vevent");
  event.updatePropertyWithValue("uid", uid);
  event.updatePropertyWithValue("dtstamp", stamp(now));
  event.updatePropertyWithValue("created", stamp(now));
  setTimes(event, fields, timeZone);
  setText(event, "summary", fields.title);
  setText(event, "location", fields.location);
  setText(event, "description", fields.description);
  calendar.addSubcomponent(event);
  return calendar.toString();
}

/** The calendar object with its main event changed. A repeating event keeps its times (the form doesn't offer them):
 * changing when a series happens is for the phone or Google Calendar. Everything else in the file stays. */
export function changedEvent(ics: string, fields: EventFields, now: number, timeZone: string): string {
  const calendar = parsed(ics);
  const event = calendar.getAllSubcomponents("vevent").find((c) => !c.hasProperty("recurrence-id"));
  if (event === undefined) throw new Error("no event in that calendar object");
  if (!new ICAL.Event(event).isRecurring()) setTimes(event, fields, timeZone);
  setText(event, "summary", fields.title);
  setText(event, "location", fields.location);
  setText(event, "description", fields.description);
  const sequence = Number(event.getFirstPropertyValue("sequence") ?? 0);
  event.updatePropertyWithValue("sequence", Number.isFinite(sequence) ? sequence + 1 : 1);
  event.updatePropertyWithValue("dtstamp", stamp(now));
  event.updatePropertyWithValue("last-modified", stamp(now));
  return calendar.toString();
}

/** The days from `first` (YYYY-MM-DD) for `days` days that have events, each with its events: all-day ones
 * first (on every day they cover), then by start. */
export function agenda<T extends Occurrence>(events: readonly T[], first: string, days: number, timeZone: string): { day: string; events: T[] }[] {
  const dayOf = (at: number, zone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
  const [, y, m, d] = DAY.exec(first) ?? [];
  const out: { day: string; events: T[] }[] = [];
  for (let n = 0; n < days; n++) {
    const midnight = Date.UTC(Number(y), Number(m) - 1, Number(d) + n);
    const day = new Date(midnight).toISOString().slice(0, 10);
    const on = events.filter((e) =>
      e.allDay ? e.start <= midnight && e.end > midnight : dayOf(e.start, timeZone) === day,
    );
    if (on.length === 0) continue;
    on.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start - b.start || a.title.localeCompare(b.title));
    out.push({ day, events: on });
  }
  return out;
}
