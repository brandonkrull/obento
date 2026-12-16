import { describe, expect, it } from "vitest";
import { parsePool, parseUps } from "./helpers";

describe("parseUps", () => {
  it("reads the helper's document", () => {
    expect(parseUps({ power: "Charging", charge: 97, runtime: 6324 })).toEqual({ power: "Charging", charge: 97, runtime: 6324 });
    expect(parseUps({ power: "No UPS connected", charge: null, runtime: null })).toEqual({ power: "No UPS connected", charge: null, runtime: null });
  });

  it("refuses what it doesn't know", () => {
    expect(parseUps({ power: "Exploding" })).toBeNull();
    expect(parseUps(null)).toBeNull();
    expect(parseUps([1])).toBeNull();
    expect(parseUps({ power: "Mains", charge: "97", runtime: -1 })).toEqual({ power: "Mains", charge: null, runtime: null });
  });
});

describe("parsePool", () => {
  it("reads sizes and health", () => {
    expect(parsePool({ used: 10, free: 20, health: "online" })).toEqual({ used: 10, free: 20, health: "ONLINE" });
    expect(parsePool({ used: null, free: null, health: null })).toEqual({ used: null, free: null, health: null });
    expect(parsePool("nope")).toBeNull();
  });
});
