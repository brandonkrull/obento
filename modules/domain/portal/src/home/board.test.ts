import { describe, expect, it } from "vitest";
import { layoutBoard, orderFamily } from "./board";
import { tile } from "./fixtures";
import type { Tile } from "./types";

const photos = tile("Photos", { icon: "photos", size: "large" });
const others = ["passwords", "films", "chat", "mail", "notes", "files"].map((icon) => tile(icon, { icon }));

function cells(tiles: readonly Tile[]) {
  const layout = layoutBoard(orderFamily(tiles));
  const wide = layout.tiles.reduce((sum, p) => sum + (p.large ? 4 : p.wide), 0) + (layout.homeTall ? 4 : layout.homeWide);
  const phone = layout.tiles.reduce((sum, p) => sum + p.phone, 0);
  return { layout, wide, phone };
}

describe("orderFamily", () => {
  it("puts the family's apps in board order whatever the file order", () => {
    const ordered = orderFamily([...others, tile("Kitchen", { icon: "pan" }), photos, tile("Care", { area: "care" })]);
    expect(ordered.map((t) => t.icon)).toEqual(["photos", "files", "notes", "mail", "chat", "passwords", "films", "pan"]);
  });
});

describe("layoutBoard", () => {
  it.each([0, 1, 2, 3, 4, 5, 6, 7])("leaves no holes with Photos and %i more", (count) => {
    const { layout, wide, phone } = cells([photos, ...others.slice(0, count), ...(count === 7 ? [tile("Extra", { icon: "x" })] : [])].slice(0, count + 1));
    expect(wide % 4).toBe(0);
    expect(phone % 2).toBe(0);
    expect(layout.tiles[0]?.large).toBe(true);
  });

  it.each([1, 2, 3, 4, 5, 6])("leaves no holes with %i tiles and no large one", (count) => {
    const { wide, phone } = cells(others.slice(0, count));
    expect(wide % 4).toBe(0);
    expect(phone % 2).toBe(0);
  });

  it("puts the computer beside Photos when Photos is alone", () => {
    expect(layoutBoard([photos])).toMatchObject({ homeWide: 2, homeTall: true });
  });

  it("widens the one tile beside Photos and puts the computer under it", () => {
    const layout = layoutBoard(orderFamily([photos, others[0] as Tile]));
    expect(layout.tiles[1]?.wide).toBe(2);
    expect(layout.homeWide).toBe(2);
  });

  it("with the full set, the computer takes the rest of the last row", () => {
    const layout = layoutBoard(orderFamily([photos, ...others]));
    expect(layout.homeWide).toBe(2);
    expect(layout.tiles.every((p) => p.large || p.wide === 1)).toBe(true);
  });
});
