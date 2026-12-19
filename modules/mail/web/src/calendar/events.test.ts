import { describe, expect, it } from "vitest";
import { agenda, changedEvent, fieldsOf, newEvent, occurrences, problemWith, zonedToUtc } from "./events";

const LA = "America/Los_Angeles";
const at = (iso: string) => Date.parse(iso);
const ics = (...lines: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//test//EN", ...lines, "END:VCALENDAR", ""].join("\r\n");

// As Google writes it: a weekly standup in Los Angeles time, one week moved, one week cancelled.
const STANDUP = ics(
  "BEGIN:VEVENT", "UID:standup@google.com", "DTSTAMP:20261201T000000Z",
  "DTSTART;TZID=America/Los_Angeles:20261207T090000", "DTEND;TZID=America/Los_Angeles:20261207T093000",
  "RRULE:FREQ=WEEKLY;BYDAY=MO", "EXDATE;TZID=America/Los_Angeles:20261221T090000", "SUMMARY:Standup", "END:VEVENT",
  "BEGIN:VEVENT", "UID:standup@google.com", "DTSTAMP:20261201T000000Z", "RECURRENCE-ID;TZID=America/Los_Angeles:20261214T090000",
  "DTSTART;TZID=America/Los_Angeles:20261215T100000", "DTEND;TZID=America/Los_Angeles:20261215T103000", "SUMMARY:Standup (Tuesday)", "END:VEVENT",
);

describe("occurrences", () => {
  it("turns a repeating event into each time it happens, with its exceptions", () => {
    const found = occurrences(STANDUP, at("2026-12-01T00:00Z"), at("2027-01-01T00:00Z"));
    expect(found.map((o) => [new Date(o.start).toISOString(), o.title])).toEqual([
      ["2026-12-07T17:00:00.000Z", "Standup"],
      ["2026-12-15T18:00:00.000Z", "Standup (Tuesday)"],
      ["2026-12-28T17:00:00.000Z", "Standup"],
    ]);
    expect(found.every((o) => o.recurring && !o.allDay && o.end - o.start === 30 * 60_000)).toBe(true);
  });

  it("keeps all-day events as days, and leaves out cancelled ones and ones outside the range", () => {
    const holidays = ics(
      "BEGIN:VEVENT", "UID:h1", "DTSTAMP:20261201T000000Z", "DTSTART;VALUE=DATE:20261225", "DTEND;VALUE=DATE:20261226", "SUMMARY:Christmas Day", "END:VEVENT",
      "BEGIN:VEVENT", "UID:h2", "DTSTAMP:20261201T000000Z", "DTSTART;VALUE=DATE:20261231", "SUMMARY:New Year's Eve", "STATUS:CANCELLED", "END:VEVENT",
      "BEGIN:VEVENT", "UID:h3", "DTSTAMP:20261201T000000Z", "DTSTART:20270301T100000Z", "SUMMARY:Later", "END:VEVENT",
    );
    const found = occurrences(holidays, at("2026-12-20T00:00Z"), at("2027-01-05T00:00Z"));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ title: "Christmas Day", allDay: true, start: at("2026-12-25T00:00Z"), end: at("2026-12-26T00:00Z") });
  });

  it("shows the dates of someone else's series it was invited to, without the series", () => {
    // As Google sends an invitation to some dates of a series: only those dates, no RRULE.
    const lone = ics(
      "BEGIN:VEVENT", "UID:theirs@google.com", "DTSTAMP:20261201T000000Z", "RECURRENCE-ID:20261221T170000Z",
      "DTSTART:20261221T170000Z", "DTEND:20261221T180000Z", "SUMMARY:Planning", "END:VEVENT",
      "BEGIN:VEVENT", "UID:theirs@google.com", "DTSTAMP:20261201T000000Z", "RECURRENCE-ID:20261228T170000Z",
      "DTSTART:20261228T170000Z", "DTEND:20261228T180000Z", "SUMMARY:Planning", "STATUS:CANCELLED", "END:VEVENT",
      "BEGIN:VEVENT", "UID:theirs@google.com", "DTSTAMP:20261201T000000Z", "RECURRENCE-ID:20270104T170000Z",
      "DTSTART:20270104T170000Z", "DTEND:20270104T180000Z", "SUMMARY:Planning", "END:VEVENT",
    );
    const found = occurrences(lone, at("2026-12-01T00:00Z"), at("2027-01-01T00:00Z"));
    expect(found.map((o) => [new Date(o.start).toISOString(), o.recurring])).toEqual([["2026-12-21T17:00:00.000Z", true]]);
    expect(fieldsOf(lone, LA)).toMatchObject({ title: "Planning", startDay: "2026-12-21", startTime: "09:00", recurring: true, seriesElsewhere: true });
  });

  it("knows the instant of a wall-clock time, across daylight saving", () => {
    expect(new Date(zonedToUtc(2026, 7, 1, 9, 0, 0, LA)).toISOString()).toBe("2026-07-01T16:00:00.000Z");
    expect(new Date(zonedToUtc(2026, 12, 1, 9, 0, 0, LA)).toISOString()).toBe("2026-12-01T17:00:00.000Z");
    expect(new Date(zonedToUtc(2026, 12, 1, 9, 0, 0, "Asia/Tokyo")).toISOString()).toBe("2026-12-01T00:00:00.000Z");
  });
});

describe("writing events", () => {
  const fields = { title: "Dentist", location: "Main St", description: "Bring the form", allDay: false, startDay: "2026-12-22", startTime: "09:00", endDay: "2026-12-22", endTime: "09:45" };

  it("writes a new event that reads back the same", () => {
    const written = newEvent(fields, "abc@obento", at("2026-12-19T00:00Z"), LA);
    expect(written).toContain("DTSTART:20261222T170000Z");
    expect(written).toContain("UID:abc@obento");
    expect(fieldsOf(written, LA)).toEqual({ ...fields, recurring: false, seriesElsewhere: false });
    const allDay = newEvent({ ...fields, allDay: true, endDay: "2026-12-23" }, "d@obento", 0, LA);
    expect(allDay).toContain("DTSTART;VALUE=DATE:20261222");
    expect(allDay).toContain("DTEND;VALUE=DATE:20261224");
    expect(fieldsOf(allDay, LA)).toMatchObject({ allDay: true, startDay: "2026-12-22", endDay: "2026-12-23" });
  });

  it("changes an event, keeping the rest of the file, and leaves a series' times alone", () => {
    const changed = changedEvent(newEvent(fields, "abc@obento", 0, LA), { ...fields, title: "Dentist (moved)", startTime: "11:00", endTime: "11:30" }, 1000, LA);
    expect(fieldsOf(changed, LA)).toMatchObject({ title: "Dentist (moved)", startTime: "11:00", endTime: "11:30" });
    expect(changed).toContain("SEQUENCE:1");
    const series = changedEvent(STANDUP, { ...fields, title: "Team standup" }, 1000, LA);
    expect(series).toContain("SUMMARY:Team standup");
    expect(series).toContain("SUMMARY:Standup (Tuesday)");
    expect(occurrences(series, at("2026-12-01T00:00Z"), at("2026-12-08T00:00Z"))[0]?.start).toBe(at("2026-12-07T17:00Z"));
  });

  it("says what's missing", () => {
    expect(problemWith({ ...fields, title: " " })).toBe("Give the event a title.");
    expect(problemWith({ ...fields, endTime: "08:00" })).toBe("It can't end before it starts.");
    expect(problemWith({ ...fields, allDay: true, startTime: "", endTime: "" })).toBeNull();
  });
});

describe("agenda", () => {
  it("lists the days with events, all-day first, an all-day event on each day it covers", () => {
    const events = [
      ...occurrences(STANDUP, at("2026-12-14T00:00Z"), at("2026-12-17T00:00Z")),
      { uid: "t", title: "Trip", location: "", description: "", start: at("2026-12-15T00:00Z"), end: at("2026-12-17T00:00Z"), allDay: true, recurring: false },
    ];
    const days = agenda(events, "2026-12-14", 3, LA);
    expect(days.map((d) => [d.day, d.events.map((e) => e.title)])).toEqual([
      ["2026-12-15", ["Trip", "Standup (Tuesday)"]],
      ["2026-12-16", ["Trip"]],
    ]);
  });
});

describe("days", async () => {
  const { addDays, dayLabel, dayStart, isDay, todayIn } = await import("./days");
  it("counts days in the household's time zone", () => {
    expect(todayIn(LA, at("2026-12-19T06:00Z"))).toBe("2026-12-18");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(new Date(dayStart("2026-12-25", LA)).toISOString()).toBe("2026-12-25T08:00:00.000Z");
    expect(dayLabel("2026-12-19", "2026-12-18")).toBe("Tomorrow");
    expect(dayLabel("2026-12-25", "2026-12-18")).toBe("Friday, December 25");
    expect(dayLabel("2027-01-04", "2026-12-18")).toBe("Monday, January 4, 2027");
    expect([isDay("2026-12-18"), isDay("2026-13-01x"), isDay("soon")]).toEqual([true, false, false]);
  });
});
