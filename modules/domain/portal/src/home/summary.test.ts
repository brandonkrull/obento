import { describe, expect, it } from "vitest";
import { snapshot, tile } from "./fixtures";
import { ALL_WELL, summarize } from "./summary";

const photos = tile("Photos", { icon: "photos" });
const files = tile("Files", { icon: "files" });
const notes = tile("Notes", { icon: "notes" });
const adblock = tile("Ad blocking", { area: "care", icon: "adblock" });
const voice = tile("Voice notes", { area: "models", icon: "model" });
const large = tile("Large model", { area: "models", icon: "model" });
const tiles = [files, photos, notes, adblock, voice, large];

describe("summarize", () => {
  it("says everything is looked after when it is", () => {
    const all = snapshot({ tiles: { [photos.id]: "up", [voice.id]: "up" }, ups: { power: "Mains", charge: 100, runtime: 6000 }, pool: { used: 1, free: 2, health: "ONLINE" } });
    expect(summarize(all, tiles)).toEqual({ text: ALL_WELL, attention: false });
    expect(ALL_WELL).toBe("Everything at home is looked after.");
  });

  it("puts the battery first, with the time left", () => {
    const s = snapshot({ ups: { power: "On battery", charge: 80, runtime: 6000 }, pool: { used: 1, free: 2, health: "DEGRADED" }, tiles: { [photos.id]: "down" } });
    expect(summarize(s, tiles).text).toBe("Running on battery, about 1\u00a0h\u00a040 left.");
  });

  it("covers the other battery states", () => {
    expect(summarize(snapshot({ ups: { power: "On battery", charge: null, runtime: null } }), tiles).text).toBe("The power is out; the computer is running on its battery.");
    expect(summarize(snapshot({ ups: { power: "Battery low", charge: 5, runtime: 60 } }), tiles).text).toContain("almost empty");
    expect(summarize(snapshot({ ups: { power: "Replace battery", charge: 100, runtime: 10 } }), tiles).text).toBe("The battery needs replacing.");
    expect(summarize(snapshot({ ups: { power: "Charging", charge: 50, runtime: 10 } }), tiles).text).toBe(ALL_WELL);
    expect(summarize(snapshot({ ups: { power: "No UPS connected", charge: null, runtime: null } }), tiles).text).toBe(ALL_WELL);
  });

  it("then the drives", () => {
    const s = snapshot({ pool: { used: 1, free: 2, health: "DEGRADED" }, tiles: { [photos.id]: "down" } });
    expect(summarize(s, tiles)).toEqual({ text: "One of the drives needs attention.", attention: true });
  });

  it("says nothing about drives that don't exist yet", () => {
    expect(summarize(snapshot({ pool: { used: null, free: null, health: null } }), tiles).text).toBe(ALL_WELL);
  });

  it("then the apps, family first in board order", () => {
    expect(summarize(snapshot({ tiles: { [photos.id]: "down" } }), tiles).text).toBe("Photos isn't answering right now.");
    expect(summarize(snapshot({ tiles: { [files.id]: "down", [photos.id]: "down" } }), tiles).text).toBe("Photos and Files aren't answering right now.");
    expect(summarize(snapshot({ tiles: { [adblock.id]: "down", [files.id]: "down", [notes.id]: "down" } }), tiles).text).toBe("Files and 2 other apps aren't answering right now.");
    expect(summarize(snapshot({ tiles: { [adblock.id]: "down", [voice.id]: "down" } }), tiles).text).toBe("Ad blocking isn't answering right now.");
  });

  it("then the models", () => {
    expect(summarize(snapshot({ tiles: { [voice.id]: "down", [large.id]: "up" } }), tiles).text).toBe("Voice notes isn't answering right now.");
    expect(summarize(snapshot({ tiles: { [voice.id]: "down", [large.id]: "down" } }), tiles).text).toBe("The models aren't answering right now.");
  });
});
