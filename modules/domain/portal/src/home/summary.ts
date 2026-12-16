// The one sentence under the greeting: either that everything is fine, or the single most important thing that
// isn't. Order of importance: the battery, the drives, the apps (family first, then the ones the owner looks
// after), then the models.

import { inArea, orderFamily } from "./board";
import { formatRuntime } from "./format";
import type { StatusSnapshot, Tile } from "./types";

export interface Summary {
  readonly text: string;
  /** True when the sentence asks someone to notice something. */
  readonly attention: boolean;
}

export const ALL_WELL = "Everything at home is looked after.";

function attention(text: string): Summary {
  return { text, attention: true };
}

function battery(snapshot: StatusSnapshot): Summary | null {
  const ups = snapshot.ups;
  if (ups === null) return null;
  if (ups.power === "Battery low") return attention("The battery is almost empty; the computer will turn itself off soon.");
  if (ups.power === "On battery") {
    if (ups.runtime === null) return attention("The power is out; the computer is running on its battery.");
    return attention(`Running on battery, about ${formatRuntime(ups.runtime)} left.`);
  }
  if (ups.power === "Replace battery") return attention("The battery needs replacing.");
  return null;
}

function drives(snapshot: StatusSnapshot): Summary | null {
  const health = snapshot.pool?.health ?? null;
  if (health === null || health === "ONLINE") return null;
  return attention("One of the drives needs attention.");
}

function notAnswering(names: readonly string[]): string {
  const [first, second] = names;
  if (names.length === 1) return `${first} isn't answering right now.`;
  if (names.length === 2) return `${first} and ${second} aren't answering right now.`;
  return `${first} and ${names.length - 1} other apps aren't answering right now.`;
}

function apps(snapshot: StatusSnapshot, tiles: readonly Tile[]): Summary | null {
  const ordered = [...orderFamily(tiles), ...inArea(tiles, "care")];
  const down = ordered.filter((tile) => snapshot.tiles[tile.id] === "down").map((tile) => tile.name);
  return down.length === 0 ? null : attention(notAnswering(down));
}

function models(snapshot: StatusSnapshot, tiles: readonly Tile[]): Summary | null {
  const modelTiles = inArea(tiles, "models").filter((tile) => snapshot.tiles[tile.id] !== undefined);
  const down = modelTiles.filter((tile) => snapshot.tiles[tile.id] === "down");
  if (down.length === 0) return null;
  if (down.length === modelTiles.length && down.length > 1) return attention("The models aren't answering right now.");
  return attention(notAnswering(down.map((tile) => tile.name)));
}

export function summarize(snapshot: StatusSnapshot, tiles: readonly Tile[]): Summary {
  return (
    battery(snapshot) ??
    drives(snapshot) ??
    apps(snapshot, tiles) ??
    models(snapshot, tiles) ?? { text: ALL_WELL, attention: false }
  );
}
