// How the family's compartments are arranged. tiles.yaml comes in module order; the board puts the things a
// family opens most first, and works out spans so the bento grid has no holes with anywhere from one to eight
// family tiles (four columns on a wide screen, two on a phone).

import type { Area, Tile } from "./types";

/** Family tiles by icon key, most used first; anything else follows in file order. */
export const FAMILY_ORDER: readonly string[] = ["photos", "files", "notes", "mail", "chat", "passwords", "films", "requests"];

export function inArea<T extends Tile>(tiles: readonly T[], area: Area): T[] {
  return tiles.filter((tile) => tile.area === area);
}

function rank(tile: Tile): number {
  const index = FAMILY_ORDER.indexOf(tile.icon);
  return index < 0 ? FAMILY_ORDER.length : index;
}

/** Family tiles in board order (stable for ties, so unknown tiles keep their file order). */
export function orderFamily<T extends Tile>(tiles: readonly T[]): T[] {
  return inArea(tiles, "family")
    .map((tile, index) => ({ tile, index }))
    .sort((a, b) => rank(a.tile) - rank(b.tile) || a.index - b.index)
    .map(({ tile }) => tile);
}

export interface Placement<T extends Tile> {
  readonly tile: T;
  /** The big compartment: two by two on a wide screen, the full width on a phone. */
  readonly large: boolean;
  /** Columns on a wide screen (1 or 2) and on a phone (1 or 2). */
  readonly wide: 1 | 2;
  readonly phone: 1 | 2;
}

export interface BoardLayout<T extends Tile> {
  readonly tiles: readonly Placement<T>[];
  /** Columns the "home" compartment takes on a wide screen (2 to 4); on a phone it always takes both. */
  readonly homeWide: 2 | 3 | 4;
  /** True when the home compartment sits beside the large tile on its own, two rows tall. */
  readonly homeTall: boolean;
}

const WIDE_COLUMNS = 4;

/**
 * Lays out the ordered family tiles. Only the first tile can be large (and only if it asks to be). The home
 * compartment fills the rest of the last row; when that would leave it a single column, the last tile widens to
 * close the row and the home compartment gets a row of its own. Beside a large tile there are four slots (two
 * rows of two): with nothing else, the home compartment takes them all; with one tile, that tile takes the top row and the home compartment the
 * bottom one.
 */
export function layoutBoard<T extends Tile>(ordered: readonly T[]): BoardLayout<T> {
  const placements: Placement<T>[] = ordered.map((tile, index) => {
    const large = index === 0 && tile.size === "large";
    return { tile, large, wide: large ? 2 : 1, phone: large ? 2 : 1 };
  });
  const hasLarge = placements[0]?.large === true;
  if (hasLarge && placements.length === 1) return { tiles: placements, homeWide: 2, homeTall: true };
  const last = placements.at(-1);
  const besideLargeAlone = hasLarge && placements.length === 2;
  const cells = placements.reduce((sum, placement) => sum + (placement.large ? 4 : 1), 0);
  const left = (WIDE_COLUMNS - (cells % WIDE_COLUMNS)) % WIDE_COLUMNS;
  if ((left === 1 || besideLargeAlone) && last !== undefined && !last.large) {
    placements[placements.length - 1] = { ...last, wide: 2 };
  }
  const filled = besideLargeAlone ? 2 : left;
  const homeWide = filled === 0 || filled === 1 ? 4 : (filled as 2 | 3);
  return { tiles: closePhoneRow(placements), homeWide, homeTall: false };
}

/** On a phone (two columns) an odd count of small tiles leaves a hole; the last one takes the whole row. */
function closePhoneRow<T extends Tile>(placements: Placement<T>[]): Placement<T>[] {
  const small = placements.filter((placement) => placement.phone === 1).length;
  if (small % 2 === 0) return placements;
  const lastSmall = placements.map((placement) => placement.phone).lastIndexOf(1);
  return placements.map((placement, index) => (index === lastSmall ? { ...placement, phone: 2 } : placement));
}
