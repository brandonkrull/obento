import { describe, expect, it } from "vitest";
import { POOL_URL, UPS_URL } from "./helpers";
import type { Fetch } from "./probe";
import { collectStatus, createStatusCache, type StatusDeps } from "./status";
import type { ServerTile } from "./types";

function serverTile(name: string, check: string | null, area: ServerTile["area"] = "family"): ServerTile {
  return { id: `${area}-${name}`, name, href: null, app: null, about: null, icon: "", area, group: null, size: "normal", check };
}

function deps(fetchImpl: Fetch): StatusDeps {
  return { fetch: fetchImpl, readVitals: async () => null, readEpochFile: async (name) => (name === "last-backup" ? 1000 : null), now: () => 42 };
}

describe("collectStatus", () => {
  it("asks only the configured addresses and the two helpers, each once", async () => {
    const asked: string[] = [];
    const fetchImpl: Fetch = async (url) => {
      asked.push(url);
      if (url === UPS_URL) return Response.json({ power: "Mains", charge: 100, runtime: 10 });
      if (url === POOL_URL) return new Response("", { status: 404 });
      if (url.includes(":2")) return new Response("", { status: 502 });
      return new Response("ok");
    };
    const tiles = [
      serverTile("photos", "http://127.0.0.1:1"),
      serverTile("files", "http://127.0.0.1:2"),
      serverTile("a", "http://10.0.0.5:11434/api/version", "models"),
      serverTile("b", "http://10.0.0.5:11434/api/version", "models"),
      serverTile("nocheck", null),
    ];
    const status = await collectStatus(tiles, deps(fetchImpl));
    expect(asked.sort()).toEqual([UPS_URL, POOL_URL, "http://127.0.0.1:1", "http://127.0.0.1:2", "http://10.0.0.5:11434/api/version"].sort());
    expect(status).toEqual({
      tiles: { "family-photos": "up", "family-files": "down", "models-a": "up", "models-b": "up" },
      ups: { power: "Mains", charge: 100, runtime: 10 },
      pool: null,
      vitals: null,
      lastBackup: 1000,
      lastRestoreTest: null,
      checkedAt: 42,
    });
  });
});

describe("createStatusCache", () => {
  it("shares one round within the time limit and starts a new one after", async () => {
    let clock = 0;
    let rounds = 0;
    const get = createStatusCache(async () => {
      rounds += 1;
      return { tiles: {}, ups: null, pool: null, vitals: null, lastBackup: null, lastRestoreTest: null, checkedAt: clock };
    }, () => clock, 20_000);
    const tiles = [serverTile("photos", "http://127.0.0.1:1")];
    await Promise.all([get(tiles), get(tiles)]);
    clock = 19_999;
    await get(tiles);
    expect(rounds).toBe(1);
    clock = 20_000;
    await get(tiles);
    expect(rounds).toBe(2);
    await get([serverTile("files", "http://127.0.0.1:2")]);
    expect(rounds).toBe(3);
  });
});
