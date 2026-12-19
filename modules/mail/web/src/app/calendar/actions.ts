"use server";

// Making, changing and deleting events in the person's calendars (src/server/calendar.ts), from the event form.
// The calendar sync takes a change to a Google calendar's copy on to Google within five minutes.

import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { changedEvent, newEvent, problemWith, type EventFields } from "@/calendar/events";
import { CalendarRefused, CalendarUnavailable, calendars, deleteEvent, eventFile, putEvent, safeName } from "@/server/calendar";
import { mailEnv, renewSession, requirePerson } from "@/server/mail";

export interface EventState {
  readonly error: string | null;
}

function fieldsFrom(form: FormData): EventFields {
  const get = (name: string) => String(form.get(name) ?? "").trim();
  const startDay = get("startDay");
  return {
    title: get("title").slice(0, 500),
    location: get("location").slice(0, 500),
    description: String(form.get("description") ?? "").replace(/\r\n?/g, "\n").slice(0, 20_000),
    allDay: form.get("allDay") === "on",
    startDay,
    startTime: get("startTime"),
    endDay: get("endDay") || startDay,
    endTime: get("endTime"),
  };
}

function weekOf(day: string): string {
  return `/calendar?from=${encodeURIComponent(day)}`;
}

export async function saveEvent(_previous: EventState, form: FormData): Promise<EventState> {
  const credentials = await requirePerson();
  const fields = fieldsFrom(form);
  const problem = problemWith(fields);
  if (problem !== null) return { error: problem };
  const timeZone = mailEnv().timeZone ?? "UTC";
  const calendar = safeName(String(form.get("calendar") ?? ""));
  const file = safeName(String(form.get("file") ?? ""));
  try {
    const writable = (await calendars(credentials)).filter((c) => !c.readOnly).map((c) => c.id);
    if (calendar === null || !writable.includes(calendar)) return { error: "Choose one of your calendars." };
    if (file === null) {
      const uid = `${randomUUID()}@obento`;
      await putEvent(credentials, calendar, `${uid.replace("@", "-")}.ics`, newEvent(fields, uid, Date.now(), timeZone), null);
    } else {
      const current = await eventFile(credentials, calendar, file);
      if (current === null) return { error: "That event isn't there any more." };
      await putEvent(credentials, calendar, file, changedEvent(current.ics, fields, Date.now(), timeZone), current.etag);
    }
  } catch (error) {
    if (error instanceof CalendarRefused || error instanceof CalendarUnavailable) {
      return { error: `It wasn't saved: ${error.message}.` };
    }
    throw error;
  }
  await renewSession();
  redirect(`${weekOf(fields.startDay)}&done=saved`);
}

export async function removeEvent(form: FormData): Promise<void> {
  const credentials = await requirePerson();
  const calendar = safeName(String(form.get("calendar") ?? ""));
  const file = safeName(String(form.get("file") ?? ""));
  const back = String(form.get("back") ?? "/calendar");
  const safeBack = back.startsWith("/calendar") ? back : "/calendar";
  let problem: string | null = null;
  try {
    if (calendar === null || file === null) throw new CalendarRefused("there's no such event");
    const current = await eventFile(credentials, calendar, file);
    if (current !== null) await deleteEvent(credentials, calendar, file, current.etag);
  } catch (error) {
    if (!(error instanceof CalendarRefused || error instanceof CalendarUnavailable)) throw error;
    problem = error.message;
  }
  await renewSession();
  const separator = safeBack.includes("?") ? "&" : "?";
  redirect(problem === null ? `${safeBack}${separator}done=deleted` : `${safeBack}${separator}problem=${encodeURIComponent(problem)}`);
}
