// Everything /api/status reports, gathered in parallel and kept for a short while so that many open home screens
// cause one round of checks, not one each. Only addresses from tiles.yaml and the two fixed helpers are asked.

import { parsePool, parseUps, POOL_URL, UPS_URL } from "./helpers";
import { fetchJson, probe, type Fetch } from "./probe";
import type { Answer, ServerTile, StatusSnapshot, Vitals } from "./types";

export interface StatusDeps {
  readonly fetch: Fetch;
  readonly readVitals: () => Promise<Vitals | null>;
  readonly readEpochFile: (name: "last-backup" | "last-restore-test") => Promise<number | null>;
  readonly now: () => number;
}

export async function collectStatus(tiles: readonly ServerTile[], deps: StatusDeps): Promise<StatusSnapshot> {
  // Several tiles can share one address (the models on one server): ask it once.
  const checks = [...new Set(tiles.map((tile) => tile.check).filter((url): url is string => url !== null))];
  const [answers, ups, pool, vitals, lastBackup, lastRestoreTest] = await Promise.all([
    Promise.all(checks.map(async (url) => [url, await probe(url, deps.fetch)] as const)),
    fetchJson(UPS_URL, deps.fetch).then(parseUps),
    fetchJson(POOL_URL, deps.fetch).then(parsePool),
    deps.readVitals().catch(() => null),
    deps.readEpochFile("last-backup").catch(() => null),
    deps.readEpochFile("last-restore-test").catch(() => null),
  ]);
  const byUrl = new Map<string, Answer>(answers);
  const tileAnswers: Record<string, Answer> = {};
  for (const tile of tiles) {
    const answer = tile.check === null ? undefined : byUrl.get(tile.check);
    if (answer !== undefined) tileAnswers[tile.id] = answer;
  }
  return { tiles: tileAnswers, ups, pool, vitals, lastBackup, lastRestoreTest, checkedAt: deps.now() };
}

export const STATUS_TTL_MS = 20_000;

/** Remembers the last snapshot for `ttlMs` and shares one round of checks between concurrent callers. */
export function createStatusCache(
  collect: (tiles: readonly ServerTile[]) => Promise<StatusSnapshot>,
  now: () => number,
  ttlMs: number = STATUS_TTL_MS,
) {
  let entry: { key: string; at: number; value: Promise<StatusSnapshot> } | null = null;

  return function get(tiles: readonly ServerTile[]): Promise<StatusSnapshot> {
    const key = JSON.stringify(tiles.map((tile) => [tile.id, tile.check]));
    const fresh = entry !== null && entry.key === key && now() - entry.at < ttlMs;
    if (fresh && entry !== null) return entry.value;
    const value = collect(tiles);
    const current = { key, at: now(), value };
    entry = current;
    value.catch(() => {
      if (entry === current) entry = null;
    });
    return value;
  };
}
