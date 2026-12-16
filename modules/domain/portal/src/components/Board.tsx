// The bento board: the family's apps as compartments in a hairline grid, with the computer's own compartment
// closing the last row (src/home/board.ts works out the spans).

import { layoutBoard, orderFamily } from "@/home/board";
import type { StatusSnapshot, Tile as TileData } from "@/home/types";
import { HomeCompartment } from "./HomeCompartment";
import { Tile } from "./Tile";

const HOME_WIDE = { 2: "lg:col-span-2", 3: "lg:col-span-3", 4: "lg:col-span-4" } as const;

export function Board({ tiles, snapshot }: { readonly tiles: readonly TileData[]; readonly snapshot: StatusSnapshot | null }) {
  const layout = layoutBoard(orderFamily(tiles));
  const homeClass = `col-span-2 ${HOME_WIDE[layout.homeWide]} ${layout.homeTall ? "lg:row-span-2" : ""}`;
  return (
    <section aria-labelledby="apps-heading" className="mt-8 sm:mt-10">
      <h2 id="apps-heading" className="sr-only">
        Your apps
      </h2>
      <ul
        role="list"
        className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-line bg-line lg:grid-cols-4"
      >
        {layout.tiles.map((placement) => (
          <Tile key={placement.tile.id} placement={placement} answer={snapshot?.tiles[placement.tile.id]} />
        ))}
        <HomeCompartment snapshot={snapshot} className={homeClass} />
      </ul>
    </section>
  );
}
