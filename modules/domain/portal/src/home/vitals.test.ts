import { describe, expect, it } from "vitest";
import { countCpus, hottest, parseLoad, parseMeminfo, parseUptime, readVitals } from "./vitals";

describe("vitals parsers", () => {
  it("read /proc", () => {
    expect(parseUptime("350735.47 234388.90\n")).toBe(350735.47);
    expect(parseLoad("0.42 0.36 0.30 1/389 12345\n")).toBe(0.42);
    expect(parseMeminfo("MemTotal:       32000000 kB\nMemFree:  1000 kB\nMemAvailable:   24000000 kB\n")).toEqual({ used: 8000000 * 1024, total: 32000000 * 1024 });
    expect(parseMeminfo("garbage")).toBeNull();
    expect(countCpus("cpu  1 2 3\ncpu0 1 2\ncpu1 1 2\nintr 5\n")).toBe(2);
    expect(parseUptime("")).toBeNull();
  });

  it("take the hottest plausible sensor", () => {
    expect(hottest(["45000\n", "61500", "-1", "300000"])).toBe(61.5);
    expect(hottest([])).toBeNull();
  });

  it("give nothing when the files aren't there", async () => {
    expect(await readVitals("/nonexistent/proc", "/nonexistent/thermal")).toBeNull();
  });
});
