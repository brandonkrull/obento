// Quick search: every tile by its name, the app's name, its line and its address. Case and accents don't matter;
// names that start with what was typed come first.

import type { Tile } from "./types";

export function fold(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

export function addressOf(tile: Tile): string {
  if (tile.href === null) return "";
  try {
    return new URL(tile.href).host;
  } catch {
    return tile.href;
  }
}

function score(tile: Tile, query: string): number | null {
  const name = fold(tile.name);
  if (name.startsWith(query)) return 0;
  if (name.split(/\s+/).some((word) => word.startsWith(query))) return 1;
  if (name.includes(query)) return 2;
  if (fold(tile.app ?? "").includes(query)) return 3;
  if (fold(addressOf(tile)).includes(query)) return 4;
  if (fold(tile.about ?? "").includes(query)) return 5;
  return null;
}

export function matchTiles<T extends Tile>(query: string, tiles: readonly T[]): T[] {
  const folded = fold(query);
  if (folded === "") return [...tiles];
  return tiles
    .map((tile, index) => ({ tile, index, score: score(tile, folded) }))
    .filter((entry): entry is { tile: T; index: number; score: number } => entry.score !== null)
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .map((entry) => entry.tile);
}

