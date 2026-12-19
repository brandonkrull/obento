import { describe, expect, it } from "vitest";
import type { Occurrence } from "./events";
import { clockMinutes, week, weekStart } from "./week";

const LA = "America/Los_Angeles";
const at = (iso: string) => Date.parse(iso);
const event = (title: string, start: string, end: string, allDay = false): Occurrence => ({
  uid: title, title, location: "", description: "", start: at(start), end: at(end), allDay, recurring: false,
});

describe("week", () => {
  it("starts on the Sunday on or before the day", () => {
    expect(weekStart("2026-12-19")).toBe("2026-12-13");
    expect(weekStart("2026-12-20")).toBe("2026-12-20");
    expect(weekStart("2027-01-01")).toBe("2026-12-27");
  });

  it("reads the clock in the household's time zone, across daylight saving", () => {
    expect(clockMinutes(at("2026-12-21T17:30:00Z"), LA)).toBe(9 * 60 + 30);
    expect(clockMinutes(at("2026-07-01T16:00:00Z"), LA)).toBe(9 * 60);
  });

  it("puts each event on its day and hours, all-day ones apart", () => {
    const { days, from, to } = week([
      event("Standup", "2026-12-21T17:00:00Z", "2026-12-21T17:30:00Z"),
      event("Winter recess", "2026-12-21T00:00:00Z", "2026-12-23T00:00:00Z", true),
    ], "2026-12-20", LA);
    expect(days.map((d) => d.day)).toEqual(["2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26"]);
    expect(days[1]?.timed).toEqual([expect.objectContaining({ top: 540, bottom: 570, lane: 0, lanes: 1 })]);
    expect(days.map((d) => d.allDay.length)).toEqual([0, 1, 1, 0, 0, 0, 0]);
    expect([from, to]).toEqual([7, 21]);
  });

  it("sets overlapping events side by side, and only those", () => {
    const { days } = week([
      event("A", "2026-12-21T17:00:00Z", "2026-12-21T19:00:00Z"),
      event("B", "2026-12-21T18:00:00Z", "2026-12-21T18:30:00Z"),
      event("C", "2026-12-21T18:30:00Z", "2026-12-21T19:30:00Z"),
      event("D", "2026-12-21T22:00:00Z", "2026-12-21T23:00:00Z"),
    ], "2026-12-20", LA);
    const lanes = Object.fromEntries((days[1]?.timed ?? []).map((p) => [p.event.title, [p.lane, p.lanes]]));
    expect(lanes).toEqual({ A: [0, 2], B: [1, 2], C: [1, 2], D: [0, 1] });
  });

  it("carries an event past midnight into the next day, and draws the hours it needs", () => {
    const { days, from, to } = week([event("Flight", "2026-12-22T04:00:00Z", "2026-12-22T15:00:00Z")], "2026-12-20", LA);
    expect(days[1]?.timed[0]).toMatchObject({ top: 20 * 60, bottom: 24 * 60 });
    expect(days[2]?.timed[0]).toMatchObject({ top: 0, bottom: 7 * 60 });
    expect([from, to]).toEqual([0, 24]);
  });

  it("draws a moment tall enough to read", () => {
    const { days } = week([event("Reminder", "2026-12-21T17:00:00Z", "2026-12-21T17:00:00Z")], "2026-12-20", LA);
    expect(days[1]?.timed[0]).toMatchObject({ top: 540, bottom: 560 });
  });
});
