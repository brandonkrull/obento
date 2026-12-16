// Reads tiles.yaml from disk and reads it again whenever the file changes (install.sh rewrites it when modules
// change), so a new list shows up without restarting the portal. A file that can't be used is reported once
// per change in the server log, never thrown.

import { readFile, stat } from "node:fs/promises";
import type { PortalEnv } from "./env";
import { parseTiles, type TilesResult } from "./tiles";

export interface FileSystem {
  readonly stat: (path: string) => Promise<{ readonly mtimeMs: number; readonly size: number }>;
  readonly readFile: (path: string) => Promise<string>;
}

export type Logger = (line: string) => void;

const nodeFs: FileSystem = { stat, readFile: (path) => readFile(path, "utf8") };

function reasonFor(error: unknown): string {
  const code = (error as NodeJS.ErrnoException).code;
  if (code === "ENOENT") return "the file doesn't exist";
  if (code === "EACCES") return "the portal isn't allowed to read it";
  if (code === "EISDIR") return "it is a folder, not a file";
  return (error as Error).message;
}

export function createTileSource(env: PortalEnv, fs: FileSystem = nodeFs, log: Logger = console.error) {
  let stamp: string | null = null;
  let cached: TilesResult | null = null;

  function remember(nextStamp: string, result: TilesResult): TilesResult {
    if (!result.ok && nextStamp !== stamp) log(`portal: ${env.configPath} can't be used: ${result.problem}`);
    stamp = nextStamp;
    cached = result;
    return result;
  }

  return async function load(): Promise<TilesResult> {
    let info: { readonly mtimeMs: number; readonly size: number };
    try {
      info = await fs.stat(env.configPath);
    } catch (error) {
      return remember(`missing:${reasonFor(error)}`, { ok: false, problem: reasonFor(error) });
    }
    const nextStamp = `${info.mtimeMs}:${info.size}`;
    if (cached !== null && nextStamp === stamp) return cached;
    try {
      return remember(nextStamp, parseTiles(await fs.readFile(env.configPath), env));
    } catch (error) {
      return remember(`unreadable:${nextStamp}`, { ok: false, problem: reasonFor(error) });
    }
  };
}
