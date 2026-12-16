import { describe, expect, it } from "vitest";
import { parseEpoch, readEpochFile } from "./records";

const now = Date.UTC(2026, 11, 16);

describe("parseEpoch", () => {
  it("reads an epoch in seconds", () => {
    expect(parseEpoch("1797400000\n", now)).toBe(1797400000 * 1000);
  });

  it("ignores odd values", () => {
    expect(parseEpoch("", now)).toBeNull();
    expect(parseEpoch("yesterday", now)).toBeNull();
    expect(parseEpoch("12", now)).toBeNull();
    expect(parseEpoch(String(now / 1000 + 10 * 86_400), now)).toBeNull();
  });

  it("says nothing when the file is absent", async () => {
    expect(await readEpochFile("/nonexistent/last-backup", now)).toBeNull();
  });
});
