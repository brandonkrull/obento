import { describe, expect, it } from "vitest";
import { formatBytes, formatRuntime, formatToday, formatUptime, formatWhen } from "./format";
import { greetingFor, hourIn } from "./greeting";

const tz = "America/Los_Angeles";
const now = Date.parse("2026-12-16T10:00:00-08:00");

describe("format", () => {
  it("sizes", () => {
    expect(formatBytes(2_390_000_000_000)).toBe("2.4 TB");
    expect(formatBytes(16_000_000_000_000)).toBe("16 TB");
    expect(formatBytes(512)).toBe("512 bytes");
  });

  it("battery time", () => {
    expect(formatRuntime(6000)).toBe("1\u00a0h\u00a040");
    expect(formatRuntime(7200)).toBe("2\u00a0h");
    expect(formatRuntime(1500)).toBe("25\u00a0min");
    expect(formatRuntime(5)).toBe("1\u00a0min");
  });

  it("uptime", () => {
    expect(formatUptime(3 * 86_400 + 5)).toBe("3 days");
    expect(formatUptime(86_400)).toBe("1 day");
    expect(formatUptime(7200)).toBe("2 hours");
    expect(formatUptime(30)).toBe("1 minute");
  });

  it("dates", () => {
    expect(formatWhen(Date.parse("2026-12-16T03:10:00-08:00"), now, tz)).toBe("today");
    expect(formatWhen(Date.parse("2026-12-15T23:00:00-08:00"), now, tz)).toBe("yesterday");
    expect(formatWhen(Date.parse("2026-12-13T12:00:00-08:00"), now, tz)).toBe("on Sunday");
    expect(formatWhen(Date.parse("2026-12-02T04:00:00-08:00"), now, tz)).toBe("on 2 December");
    expect(formatWhen(Date.parse("2025-11-02T04:00:00-08:00"), now, tz)).toBe("on 2 November 2025");
    expect(formatToday(now, tz)).toBe("Wednesday 16 December");
  });

  it("greetings", () => {
    expect(greetingFor(6)).toBe("Good morning");
    expect(greetingFor(13)).toBe("Good afternoon");
    expect(greetingFor(19)).toBe("Good evening");
    expect(greetingFor(2)).toBe("Good evening");
    expect(hourIn(now, tz)).toBe(10);
  });
});
