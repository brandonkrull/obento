// Composition: the one place that connects the home screen's rules (src/home) to this computer: its settings,
// its files, its network. Pages and the status route use these; nothing else constructs them.

import { createTileSource } from "@/home/config-file";
import { readEnv, type PortalEnv } from "@/home/env";
import { formatToday } from "@/home/format";
import { greetingFor, hourIn } from "@/home/greeting";
import { readEpochFile } from "@/home/records";
import { collectStatus, createStatusCache } from "@/home/status";
import { publicTile, type TilesResult } from "@/home/tiles";
import type { StatusSnapshot, Tile } from "@/home/types";
import { readVitals } from "@/home/vitals";

interface Portal {
  readonly env: PortalEnv;
  readonly loadTiles: () => Promise<TilesResult>;
  readonly status: ReturnType<typeof createStatusCache>;
}

// Next bundles the page and the status route separately; keeping the one instance on globalThis lets them share
// the tile cache, the status cache and the "can't be used" log line.
const KEY = Symbol.for("obento.portal");
const shared = globalThis as typeof globalThis & { [KEY]?: Portal };

// Built on first use, at run time: the settings are the container's, not the build machine's.
function current(): Portal {
  const existing = shared[KEY];
  if (existing !== undefined) return existing;
  const env = readEnv();
  const status = createStatusCache(
    (tiles) =>
      collectStatus(tiles, {
        fetch: (url, init) => fetch(url, init),
        readVitals: () => readVitals(),
        readEpochFile: (name) => readEpochFile(`${env.configDir}/${name}`, Date.now()),
        now: Date.now,
      }),
    Date.now,
  );
  const portal: Portal = { env, loadTiles: createTileSource(env), status };
  shared[KEY] = portal;
  return portal;
}

export function portalEnv(): PortalEnv {
  return current().env;
}

export type HomeTiles = { readonly ok: true; readonly tiles: readonly Tile[] } | { readonly ok: false };

/** The tiles the browser may see (no probe addresses), or that the list can't be used (already logged). */
export async function homeTiles(): Promise<HomeTiles> {
  const result = await current().loadTiles();
  if (!result.ok) return { ok: false };
  return { ok: true, tiles: result.tiles.map(publicTile) };
}

/** The current status, or null when tiles.yaml can't be used. */
export async function homeStatus(): Promise<StatusSnapshot | null> {
  const { loadTiles, status } = current();
  const result = await loadTiles();
  if (!result.ok) return null;
  return status(result.tiles);
}

/** The greeting and date for the first paint, in the computer's time zone (the browser then uses its own). */
export function serverClock(): { readonly greeting: string; readonly date: string } {
  const now = Date.now();
  const timeZone = current().env.timeZone ?? undefined;
  return { greeting: greetingFor(hourIn(now, timeZone)), date: formatToday(now, timeZone) };
}
