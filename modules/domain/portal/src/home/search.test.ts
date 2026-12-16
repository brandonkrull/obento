import { describe, expect, it } from "vitest";
import { tile } from "./fixtures";
import { matchTiles } from "./search";

const tiles = [
  tile("Photos", { app: "Immich" }),
  tile("Films and TV", { app: "Jellyfin", href: "https://media.home.example.com" }),
  tile("TV shows", { app: "Sonarr", area: "care" }),
  tile("Passwords", { app: "Vaultwarden", about: "For the Bitwarden apps" }),
];

describe("matchTiles", () => {
  it("returns everything for an empty query", () => {
    expect(matchTiles("  ", tiles)).toHaveLength(4);
  });

  it("ranks names that start with the query first", () => {
    expect(matchTiles("tv", tiles).map((t) => t.name)).toEqual(["TV shows", "Films and TV"]);
  });

  it("finds by app name, address and line, ignoring case and accents", () => {
    expect(matchTiles("IMMICH", tiles).map((t) => t.name)).toEqual(["Photos"]);
    expect(matchTiles("media", tiles).map((t) => t.name)).toEqual(["Films and TV"]);
    expect(matchTiles("bitwarden", tiles).map((t) => t.name)).toEqual(["Passwords"]);
    expect(matchTiles("phótos", tiles).map((t) => t.name)).toEqual(["Photos"]);
    expect(matchTiles("zzz", tiles)).toEqual([]);
  });
});
