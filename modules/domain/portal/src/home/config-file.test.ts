import { describe, expect, it } from "vitest";
import { createTileSource, type FileSystem } from "./config-file";
import { testEnv } from "./fixtures";

function fakeFs(files: Record<string, { text: string; mtimeMs: number }>) {
  let reads = 0;
  const fs: FileSystem = {
    stat: async (path) => {
      const file = files[path];
      if (file === undefined) throw Object.assign(new Error("missing"), { code: "ENOENT" });
      return { mtimeMs: file.mtimeMs, size: file.text.length };
    },
    readFile: async (path) => {
      reads += 1;
      return files[path]?.text ?? "";
    },
  };
  return { fs, reads: () => reads };
}

describe("createTileSource", () => {
  const env = testEnv({ PORTAL_CONFIG: "/config/tiles.yaml" });

  it("reads once and again only when the file changes", async () => {
    const files = { "/config/tiles.yaml": { text: "- name: Photos\n", mtimeMs: 1 } };
    const { fs, reads } = fakeFs(files);
    const load = createTileSource(env, fs, () => undefined);
    await load();
    await load();
    expect(reads()).toBe(1);
    files["/config/tiles.yaml"] = { text: "- name: Photos\n- name: Files\n", mtimeMs: 2 };
    const result = await load();
    expect(reads()).toBe(2);
    expect(result.ok && result.tiles.map((tile) => tile.name)).toEqual(["Photos", "Files"]);
  });

  it("logs one clear line per bad version of the file, and recovers when it's fixed", async () => {
    const files = { "/config/tiles.yaml": { text: "- {app: Immich}\n", mtimeMs: 1 } };
    const { fs } = fakeFs(files);
    const lines: string[] = [];
    const load = createTileSource(env, fs, (line) => lines.push(line));
    expect((await load()).ok).toBe(false);
    expect((await load()).ok).toBe(false);
    expect(lines).toEqual(['portal: /config/tiles.yaml can\'t be used: entry 1: "name" is missing']);
    files["/config/tiles.yaml"] = { text: "- name: Photos\n", mtimeMs: 2 };
    expect((await load()).ok).toBe(true);
  });

  it("says when the file is missing", async () => {
    const lines: string[] = [];
    const load = createTileSource(env, fakeFs({}).fs, (line) => lines.push(line));
    const result = await load();
    expect(result).toEqual({ ok: false, problem: "the file doesn't exist" });
    expect(lines).toHaveLength(1);
  });
});
