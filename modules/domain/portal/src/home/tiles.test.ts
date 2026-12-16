import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { testEnv } from "./fixtures";
import { parseTiles, publicTile } from "./tiles";

function ok(text: string, env = testEnv()) {
  const result = parseTiles(text, env);
  if (!result.ok) throw new Error(result.problem);
  return result.tiles;
}

function problem(text: string, env = testEnv()): string {
  const result = parseTiles(text, env);
  if (result.ok) throw new Error("expected a problem");
  return result.problem;
}

describe("parseTiles", () => {
  it("reads the sample file as install.sh writes it", () => {
    const tiles = ok(readFileSync(new URL("../../sample/tiles.yaml", import.meta.url), "utf8"));
    expect(tiles.filter((tile) => tile.area === "family").map((tile) => tile.name)).toEqual([
      "Photos", "Passwords", "Films and TV", "Chat", "Requests", "Mail archive", "Notes", "Files",
    ]);
    const photos = tiles[0];
    expect(photos).toMatchObject({ id: "family-photos", href: "https://photos.home.example.com", app: "Immich", size: "large", check: "http://127.0.0.1:2283" });
    const large = tiles.find((tile) => tile.name === "Large model");
    expect(large).toMatchObject({ app: null, href: "https://chat.home.example.com", about: "the model server's large model, for Chat and pi", check: "http://10.0.0.5:11440/health" });
    const voice = tiles.find((tile) => tile.name === "Voice notes");
    expect(voice?.href).toBeNull();
    expect(tiles.filter((tile) => tile.group === "Downloads")).toHaveLength(5);
  });

  it("fills {{LARGE_MODEL}} from the setting", () => {
    const [tile] = ok(`- {name: Large model, about: "{{LARGE_MODEL}}, for Chat", area: models}`, testEnv({ LARGE_MODEL_NAME: "Qwen 3" }));
    expect(tile?.about).toBe("Qwen 3, for Chat");
  });

  it("hides the models when there is no model server", () => {
    const tiles = ok(`- {name: Photos}\n- {name: Voice notes, area: models, check: "http://{{MODEL_SERVER}}:11450/"}`, testEnv({ MODEL_SERVER: "" }));
    expect(tiles.map((tile) => tile.name)).toEqual(["Photos"]);
  });

  it("prefers href over host and fills {{DOMAIN}}", () => {
    const [tile] = ok(`- {name: Mail, host: mail, href: "https://{{DOMAIN}}/mail"}`);
    expect(tile?.href).toBe("https://home.example.com/mail");
  });

  it("leaves the address empty without APPS_DOMAIN", () => {
    const [byHost, byHref] = ok(`- {name: Photos, host: photos}\n- {name: Mail, href: "https://{{DOMAIN}}/mail"}`, testEnv({ APPS_DOMAIN: "" }));
    expect(byHost?.href).toBeNull();
    expect(byHref?.href).toBeNull();
  });

  it("defaults area, size and icon and keeps ids unique", () => {
    const tiles = ok(`- name: Photos\n- name: Photos`);
    expect(tiles.map((tile) => [tile.id, tile.area, tile.size, tile.icon])).toEqual([
      ["family-photos", "family", "normal", ""],
      ["family-photos-2", "family", "normal", ""],
    ]);
  });

  it("treats an empty file as no tiles", () => {
    expect(ok("# nothing on\n")).toEqual([]);
  });

  it("never sends the check address to the browser", () => {
    const [tile] = ok(`- {name: Photos, check: "http://127.0.0.1:2283"}`);
    expect(tile && "check" in publicTile(tile)).toBe(false);
  });

  it.each([
    ["name: Photos", "it must be a list of tiles"],
    ["- name: [unclosed", "it isn't valid YAML"],
    ["- just text", "entry 1: each entry must be a set of fields"],
    ["- {app: Immich}", "entry 1: \"name\" is missing"],
    ["- {name: Photos, area: kitchen}", "entry 1 (Photos): \"area\" must be family, care or models"],
    ["- {name: Photos, size: huge}", "entry 1 (Photos): \"size\" can only be large"],
    ["- {name: Photos, colour: blue}", "entry 1 (Photos): unknown field \"colour\""],
    ["- {name: Photos, host: \"@photos@\"}", "entry 1 (Photos): \"host\" must be one address label"],
    ["- {name: Photos, check: \"ftp://x\"}", "entry 1 (Photos): \"check\" must start with http:// or https://"],
    ["- {name: Photos, check: \"not a url\"}", "entry 1 (Photos): \"check\" is not a web address"],
    ["- {name: Photos, href: \"https://{{DOMIAN}}/\"}", "entry 1 (Photos): \"href\" uses an unknown placeholder {{DOMIAN}}"],
    ["- {name: Photos, app: [Immich]}", "entry 1 (Photos): \"app\" must be text"],
    ["- {name: Photos}\n- {name: Files, area: x}", "entry 2 (Files)"],
  ])("rejects %j", (text, expected) => {
    expect(problem(text)).toContain(expected);
  });
});
