// The person's calendars on the calendar server (module calendar, Radicale, over CalDAV), signed in as them with
// the same password as the mail app, so the server's rules decide what they see and change. Their own Calendar,
// the shared Family calendar and the copies of their Google calendars, which the calendar sync keeps in step
// with Google.

import type { Credentials } from "@/mail/session";
import { occurrences, type Occurrence } from "@/calendar/events";
import { mailEnv } from "./mail";
import { noteIfSlow } from "./slow";

export interface CalendarInfo {
  /** The calendar's name on the server: calendar, family, google-<account>-<id>, or one made on a phone. */
  readonly id: string;
  readonly name: string;
  /** #rrggbb, or "" for the app's own colour. */
  readonly color: string;
  /** A Google calendar shared read-only: changes here would be put back. */
  readonly readOnly: boolean;
}

export interface CalendarEvent extends Occurrence {
  readonly calendar: string;
  /** The event's file in its calendar. */
  readonly file: string;
}

export class CalendarUnavailable extends Error {}
export class CalendarRefused extends Error {}

const TIMEOUT_MS = 15_000;
const SAFE = /^[A-Za-z0-9@._%+=-]+$/;

export function calendarEnabled(): boolean {
  return mailEnv().calendarUrl !== undefined;
}

/** A calendar or file name from a link, or null when it isn't one (no slashes, no dot-dot). */
export function safeName(value: string): string | null {
  return SAFE.test(value) && value !== "." && value !== ".." ? value : null;
}

function base(credentials: Credentials): string {
  const url = mailEnv().calendarUrl;
  if (url === undefined) throw new CalendarUnavailable("calendars aren't set up here");
  return `${url}/${encodeURIComponent(credentials.person)}/`;
}

async function dav(credentials: Credentials, method: string, path: string, init: { body?: string; headers?: Record<string, string> } = {}): Promise<Response> {
  const auth = Buffer.from(`${credentials.person}:${credentials.password}`).toString("base64");
  try {
    const response = await fetch(base(credentials) + path, {
      method,
      body: init.body,
      headers: { Authorization: `Basic ${auth}`, ...init.headers },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    if (response.status === 401 || response.status === 403) throw new CalendarRefused("the calendar server didn't accept your sign-in");
    return response;
  } catch (error) {
    if (error instanceof CalendarRefused) throw error;
    throw new CalendarUnavailable(error instanceof Error ? error.message : String(error));
  }
}

function decode(text: string): string {
  return text
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(Number.parseInt(n, 16)))
    .replace(/&amp;/g, "&");
}

/** Each <response> of a multistatus answer, as its raw XML. Radicale's answers are regular; prefixes vary. */
function responses(xml: string): string[] {
  return [...xml.matchAll(/<(?:[\w-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?response>/g)].map((m) => m[1] ?? "");
}

function element(xml: string, name: string): string | null {
  const found = new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*?(?:/>|>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>)`).exec(xml);
  return found === null ? null : decode(found[1] ?? "");
}

function lastSegment(href: string): string {
  const parts = decodeURIComponent(href).split("/").filter(Boolean);
  return parts.at(-1) ?? "";
}

const LIST = `<?xml version="1.0" encoding="utf-8"?>
<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/" xmlns:o="https://obento.dev/ns">
  <d:prop><d:resourcetype/><d:displayname/><a:calendar-color/><o:read-only/><c:supported-calendar-component-set/></d:prop>
</d:propfind>`;

/** The person's calendars, theirs first, then Family, then the Google copies by name. */
export async function calendars(credentials: Credentials): Promise<CalendarInfo[]> {
  const response = await dav(credentials, "PROPFIND", "", { body: LIST, headers: { Depth: "1", "Content-Type": "application/xml; charset=utf-8" } });
  if (response.status !== 207) throw new CalendarUnavailable(`the calendar server answered ${response.status}`);
  const found: CalendarInfo[] = [];
  for (const xml of responses(await response.text())) {
    if (!/<(?:[\w-]+:)?calendar\b/.test(element(xml, "resourcetype") ?? "")) continue;
    const components = element(xml, "supported-calendar-component-set");
    if (components && components.includes("comp") && !components.includes("VEVENT")) continue;
    const id = lastSegment(element(xml, "href") ?? "");
    if (safeName(id) === null) continue;
    const color = (element(xml, "calendar-color") ?? "").trim().slice(0, 7);
    found.push({
      id,
      name: (element(xml, "displayname") ?? "").trim() || id,
      color: /^#[0-9a-f]{6}$/i.test(color) ? color : "",
      readOnly: (element(xml, "read-only") ?? "").trim() === "yes",
    });
  }
  const order = (c: CalendarInfo) => (c.id === "calendar" ? 0 : c.id === "family" ? 1 : c.id.startsWith("google-") ? 3 : 2);
  return found.sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));
}

function stamp(at: number): string {
  return new Date(at).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

/** Every event in these calendars overlapping [from, to), each occurrence of a repeating one. */
export async function events(credentials: Credentials, chosen: readonly CalendarInfo[], from: number, to: number): Promise<CalendarEvent[]> {
  const started = performance.now();
  const query = `<?xml version="1.0" encoding="utf-8"?>
<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:prop><d:getetag/><c:calendar-data/></d:prop>
  <c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">
    <c:time-range start="${stamp(from)}" end="${stamp(to)}"/>
  </c:comp-filter></c:comp-filter></c:filter>
</c:calendar-query>`;
  const lists = await Promise.all(
    chosen.map(async (calendar) => {
      const response = await dav(credentials, "REPORT", `${encodeURIComponent(calendar.id)}/`, {
        body: query,
        headers: { Depth: "1", "Content-Type": "application/xml; charset=utf-8" },
      });
      if (response.status !== 207) return [];
      return responses(await response.text()).flatMap((xml) => {
        const data = element(xml, "calendar-data");
        const file = lastSegment(element(xml, "href") ?? "");
        if (!data || safeName(file) === null) return [];
        try {
          return occurrences(data, from, to).map((o) => ({ ...o, calendar: calendar.id, file }));
        } catch {
          return [];
        }
      });
    }),
  );
  noteIfSlow("calendar events", started, { person: credentials.person, calendars: chosen.length });
  return lists.flat();
}

/** One event's file, with its version (ETag) for changing it safely. */
export async function eventFile(credentials: Credentials, calendar: string, file: string): Promise<{ ics: string; etag: string | null } | null> {
  const response = await dav(credentials, "GET", `${encodeURIComponent(calendar)}/${encodeURIComponent(file)}`);
  if (response.status === 404) return null;
  if (!response.ok) throw new CalendarUnavailable(`the calendar server answered ${response.status}`);
  return { ics: await response.text(), etag: response.headers.get("etag") };
}

/** Saves an event's file: new (etag null; refused if the name's taken) or replacing the version read (refused if
 * it changed meanwhile, on a phone or through the Google sync). */
export async function putEvent(credentials: Credentials, calendar: string, file: string, ics: string, etag: string | null): Promise<void> {
  const response = await dav(credentials, "PUT", `${encodeURIComponent(calendar)}/${encodeURIComponent(file)}`, {
    body: ics,
    headers: { "Content-Type": "text/calendar; charset=utf-8", ...(etag === null ? { "If-None-Match": "*" } : { "If-Match": etag }) },
  });
  if (response.status === 412) throw new CalendarRefused("it was changed somewhere else meanwhile; open it again to see the new version");
  if (!response.ok) throw new CalendarUnavailable(`the calendar server answered ${response.status}`);
}

export async function deleteEvent(credentials: Credentials, calendar: string, file: string, etag: string | null): Promise<void> {
  const response = await dav(credentials, "DELETE", `${encodeURIComponent(calendar)}/${encodeURIComponent(file)}`, {
    headers: etag === null ? {} : { "If-Match": etag },
  });
  if (response.status === 412) throw new CalendarRefused("it was changed somewhere else meanwhile; open it again to see the new version");
  if (!response.ok && response.status !== 404) throw new CalendarUnavailable(`the calendar server answered ${response.status}`);
}

/** The event with this UID in one of these calendars (an invitation already on the calendar, through the Google
 * sync or an earlier answer), or null. */
export async function findByUid(credentials: Credentials, chosen: readonly CalendarInfo[], uid: string): Promise<{ calendar: string; file: string; ics: string; etag: string | null } | null> {
  const escaped = uid.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const query = `<?xml version="1.0" encoding="utf-8"?>
<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:prop><d:getetag/><c:calendar-data/></d:prop>
  <c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT">
    <c:prop-filter name="UID"><c:text-match collation="i;octet">${escaped}</c:text-match></c:prop-filter>
  </c:comp-filter></c:comp-filter></c:filter>
</c:calendar-query>`;
  for (const calendar of chosen) {
    const response = await dav(credentials, "REPORT", `${encodeURIComponent(calendar.id)}/`, {
      body: query,
      headers: { Depth: "1", "Content-Type": "application/xml; charset=utf-8" },
    });
    if (response.status !== 207) continue;
    for (const xml of responses(await response.text())) {
      const ics = element(xml, "calendar-data");
      const file = lastSegment(element(xml, "href") ?? "");
      // text-match is "contains": make sure it's this UID (long lines are folded onto the next).
      const lines = (ics ?? "").replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
      if (ics && safeName(file) !== null && lines.some((line) => line === `UID:${uid}`)) {
        return { calendar: calendar.id, file, ics, etag: (element(xml, "getetag") ?? "").trim() || null };
      }
    }
  }
  return null;
}
