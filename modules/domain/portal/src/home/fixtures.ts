// Test helpers: a settings object and tiles, without reading the real environment.

import { readEnv, type PortalEnv } from "./env";
import type { StatusSnapshot, Tile } from "./types";

export function testEnv(overrides: Record<string, string> = {}): PortalEnv {
  return readEnv({ APPS_DOMAIN: "home.example.com", MODEL_SERVER: "10.0.0.5", ...overrides });
}

export function tile(name: string, fields: Partial<Tile> = {}): Tile {
  return {
    id: `${fields.area ?? "family"}-${name.toLowerCase().replace(/\W+/g, "-")}`,
    name,
    href: `https://${name.toLowerCase()}.home.example.com`,
    app: null,
    about: null,
    icon: name.toLowerCase(),
    area: "family",
    group: null,
    size: "normal",
    ...fields,
  };
}

export function snapshot(fields: Partial<StatusSnapshot> = {}): StatusSnapshot {
  return { tiles: {}, ups: null, pool: null, vitals: null, lastBackup: null, lastRestoreTest: null, checkedAt: 0, ...fields };
}
