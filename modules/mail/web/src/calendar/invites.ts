// Calendar invitations in email (iTIP, RFC 5546): what an invitation says, the reply that answers it (Yes, Maybe,
// No) to the organiser, and the event as it goes on the person's own calendar with their answer in it.
// Pure: the mail app reads the message and sends the reply (src/app/calendar/invite-actions.ts).

import ICAL from "ical.js";
import { occurrences, type Occurrence } from "./events";

export type Answer = "yes" | "maybe" | "no";

const PARTSTAT: Record<Answer, string> = { yes: "ACCEPTED", maybe: "TENTATIVE", no: "DECLINED" };

export interface Person {
  readonly name: string;
  readonly email: string;
}

export interface Attendee extends Person {
  /** NEEDS-ACTION, ACCEPTED, TENTATIVE, DECLINED or DELEGATED. */
  readonly partstat: string;
}

export interface Invite {
  /** REQUEST (an invitation or an update), CANCEL, or REPLY (someone answered the person's own invitation). */
  readonly method: string;
  readonly uid: string;
  readonly title: string;
  readonly when: Occurrence;
  readonly location: string;
  readonly organizer: Person | null;
  readonly attendees: readonly Attendee[];
}

function email(value: unknown): string {
  return String(value ?? "").replace(/^mailto:/i, "").trim().toLowerCase();
}

function person(property: ICAL.Property): Person {
  const name = property.getParameter("cn");
  const address = email(property.getFirstValue());
  return { name: typeof name === "string" && name.toLowerCase() !== address ? name : "", email: address };
}

function mainEvent(calendar: ICAL.Component): ICAL.Component | undefined {
  const events = calendar.getAllSubcomponents("vevent");
  return events.find((c) => !c.hasProperty("recurrence-id")) ?? events[0];
}

/** What an invitation's calendar part says, or null when it isn't one the page can show. */
export function readInvite(ics: string): Invite | null {
  try {
    const calendar = new ICAL.Component(ICAL.parse(ics));
    const event = mainEvent(calendar);
    if (event === undefined) return null;
    const method = String(calendar.getFirstPropertyValue("method") ?? "REQUEST").toUpperCase();
    // The whole event, wherever it falls: a window wide enough for any date.
    const when = occurrences(ics, Date.UTC(1900, 0, 1), Date.UTC(2200, 0, 1))[0] ?? null;
    if (when === null && method !== "CANCEL") return null;
    const organizer = event.getFirstProperty("organizer");
    return {
      method,
      uid: String(event.getFirstPropertyValue("uid") ?? ""),
      title: String(event.getFirstPropertyValue("summary") ?? "").trim() || "(no title)",
      when: when ?? { uid: "", title: "", location: "", description: "", start: 0, end: 0, allDay: false, recurring: false },
      location: String(event.getFirstPropertyValue("location") ?? "").trim(),
      organizer: organizer ? person(organizer) : null,
      attendees: event.getAllProperties("attendee").map((p) => ({ ...person(p), partstat: String(p.getParameter("partstat") ?? "NEEDS-ACTION").toUpperCase() })),
    };
  } catch {
    return null;
  }
}

/** Which of the person's addresses the invitation is for (the first attendee that's theirs), or null. */
export function ownAttendee(invite: Invite, own: readonly string[]): Attendee | null {
  const mine = new Set(own.map((a) => a.toLowerCase()));
  return invite.attendees.find((a) => mine.has(a.email)) ?? null;
}

function setPartstat(event: ICAL.Component, address: string, answer: Answer): void {
  const attendee = event.getAllProperties("attendee").find((p) => email(p.getFirstValue()) === address.toLowerCase());
  if (attendee !== undefined) {
    attendee.setParameter("partstat", PARTSTAT[answer]);
    attendee.removeParameter("rsvp");
    return;
  }
  const added = event.addPropertyWithValue("attendee", `mailto:${address}`);
  added.setParameter("partstat", PARTSTAT[answer]);
}

function stamp(now: number): ICAL.Time {
  return ICAL.Time.fromJSDate(new Date(now), true);
}

/** The REPLY that tells the organiser the answer: the event's identity and times, and only this attendee. */
export function replyTo(inviteIcs: string, address: string, answer: Answer, now: number): string {
  const invite = new ICAL.Component(ICAL.parse(inviteIcs));
  const original = mainEvent(invite);
  if (original === undefined) throw new Error("no event in the invitation");
  const calendar = new ICAL.Component(["vcalendar", [], []]);
  calendar.updatePropertyWithValue("prodid", "-//obento//mail app calendar//EN");
  calendar.updatePropertyWithValue("version", "2.0");
  calendar.updatePropertyWithValue("method", "REPLY");
  for (const zone of invite.getAllSubcomponents("vtimezone")) calendar.addSubcomponent(zone);
  const event = new ICAL.Component("vevent");
  for (const name of ["uid", "recurrence-id", "sequence", "dtstart", "dtend", "duration", "summary", "organizer"]) {
    const property = original.getFirstProperty(name);
    if (property) event.addProperty(ICAL.Property.fromString(property.toICALString()));
  }
  event.updatePropertyWithValue("dtstamp", stamp(now));
  const attendee = event.addPropertyWithValue("attendee", `mailto:${address}`);
  attendee.setParameter("partstat", PARTSTAT[answer]);
  calendar.addSubcomponent(event);
  return calendar.toString();
}

/** The invitation as it goes on the person's calendar (no METHOD), or an event already there, with their answer. */
export function withAnswer(ics: string, address: string, answer: Answer, now: number): string {
  const calendar = new ICAL.Component(ICAL.parse(ics));
  calendar.removeAllProperties("method");
  for (const event of calendar.getAllSubcomponents("vevent")) {
    setPartstat(event, address, answer);
    event.updatePropertyWithValue("dtstamp", stamp(now));
  }
  return calendar.toString();
}

/** The person's answer as an event on their calendar holds it, or null. */
export function answerIn(ics: string, address: string): Answer | null {
  const invite = readInvite(ics);
  const partstat = invite?.attendees.find((a) => a.email === address.toLowerCase())?.partstat;
  return partstat === "ACCEPTED" ? "yes" : partstat === "TENTATIVE" ? "maybe" : partstat === "DECLINED" ? "no" : null;
}

/** The subject line of the reply, as calendar apps write it. */
export function replySubject(answer: Answer, title: string): string {
  return `${answer === "yes" ? "Accepted" : answer === "maybe" ? "Tentatively accepted" : "Declined"}: ${title}`;
}
