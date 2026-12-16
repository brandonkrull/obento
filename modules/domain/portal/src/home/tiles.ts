// tiles.yaml: the flat list of tiles install.sh writes from each module's portal.yaml (modules/README.md).
// parseTiles checks every entry and fills in addresses; any problem rejects the whole file with a message that
// names the entry and the field, so the page can say it can't be shown and the log says why.

import { parse as parseYaml } from "yaml";
import type { PortalEnv } from "./env";
import { fill, unfilled, type TemplateValues } from "./template";
import { AREAS, type Area, type ServerTile, type Size } from "./types";

export type TilesResult =
  | { readonly ok: true; readonly tiles: readonly ServerTile[] }
  | { readonly ok: false; readonly problem: string };

const FIELDS = new Set(["name", "host", "href", "app", "about", "icon", "area", "group", "size", "check"]);
const HOST_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const KNOWN_PLACEHOLDERS = new Set(["DOMAIN", "MODEL_SERVER", "LARGE_MODEL"]);

class EntryProblem extends Error {}

function templateValues(env: PortalEnv): TemplateValues {
  return { DOMAIN: env.appsDomain, MODEL_SERVER: env.modelServer, LARGE_MODEL: env.largeModelName };
}

function optionalText(entry: Record<string, unknown>, field: string): string | null {
  const value = entry[field];
  if (value === undefined || value === null) return null;
  if (typeof value === "number") return String(value);
  if (typeof value !== "string") throw new EntryProblem(`"${field}" must be text`);
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

function rejectUnknownPlaceholders(field: string, text: string, values: TemplateValues): void {
  const unknown = unfilled(text, values).filter((name) => !KNOWN_PLACEHOLDERS.has(name));
  if (unknown.length > 0) throw new EntryProblem(`"${field}" uses an unknown placeholder {{${unknown[0]}}}`);
}

/** A filled-in http(s) address, or null when a known placeholder has no value yet (no domain, no model server). */
function address(field: string, raw: string | null, values: TemplateValues): string | null {
  if (raw === null) return null;
  rejectUnknownPlaceholders(field, raw, values);
  if (unfilled(raw, values).length > 0) return null;
  const filled = fill(raw, values);
  let url: URL;
  try {
    url = new URL(filled);
  } catch {
    throw new EntryProblem(`"${field}" is not a web address: ${filled}`);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new EntryProblem(`"${field}" must start with http:// or https://`);
  }
  return filled;
}

function hrefFromHost(host: string | null, domain: string | null): string | null {
  if (host === null) return null;
  if (!HOST_LABEL.test(host)) throw new EntryProblem(`"host" must be one address label like photos, not "${host}"`);
  if (domain === null) return null;
  return `https://${host.toLowerCase()}.${domain}`;
}

function area(entry: Record<string, unknown>): Area {
  const value = optionalText(entry, "area") ?? "family";
  const known = AREAS.find((candidate) => candidate === value);
  if (known === undefined) throw new EntryProblem(`"area" must be family, care or models, not "${value}"`);
  return known;
}

function size(entry: Record<string, unknown>): Size {
  const value = optionalText(entry, "size");
  if (value === null || value === "normal") return "normal";
  if (value === "large") return "large";
  throw new EntryProblem(`"size" can only be large, not "${value}"`);
}

function slug(text: string): string {
  return text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "tile";
}

interface Draft extends Omit<ServerTile, "id"> {
  readonly hidden: boolean;
}

function readEntry(raw: unknown, env: PortalEnv, values: TemplateValues): Draft {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new EntryProblem("each entry must be a set of fields like name: Photos");
  }
  const entry = raw as Record<string, unknown>;
  const unknownField = Object.keys(entry).find((field) => !FIELDS.has(field));
  if (unknownField !== undefined) throw new EntryProblem(`unknown field "${unknownField}"`);
  const name = optionalText(entry, "name");
  if (name === null) throw new EntryProblem(`"name" is missing`);
  const tileArea = area(entry);
  const explicitHref = address("href", optionalText(entry, "href"), values);
  const hostHref = hrefFromHost(optionalText(entry, "host"), env.appsDomain);
  const about = optionalText(entry, "about");
  if (about !== null) rejectUnknownPlaceholders("about", about, values);
  return {
    name,
    href: explicitHref ?? hostHref,
    app: optionalText(entry, "app"),
    about: about === null ? null : fill(about, values),
    icon: optionalText(entry, "icon") ?? "",
    area: tileArea,
    group: optionalText(entry, "group"),
    size: size(entry),
    check: address("check", optionalText(entry, "check"), values),
    hidden: tileArea === "models" && env.modelServer === null,
  };
}

function withIds(drafts: readonly Draft[]): ServerTile[] {
  const seen = new Map<string, number>();
  return drafts
    .filter((draft) => !draft.hidden)
    .map(({ hidden: _hidden, ...tile }) => {
      const base = `${tile.area}-${slug(tile.name)}`;
      const count = (seen.get(base) ?? 0) + 1;
      seen.set(base, count);
      return { id: count === 1 ? base : `${base}-${count}`, ...tile };
    });
}

function describe(index: number, raw: unknown): string {
  const name = typeof raw === "object" && raw !== null && "name" in raw ? (raw as { name: unknown }).name : null;
  return typeof name === "string" && name.trim() !== "" ? `entry ${index + 1} (${name.trim()})` : `entry ${index + 1}`;
}

export function parseTiles(text: string, env: PortalEnv): TilesResult {
  let document: unknown;
  try {
    document = parseYaml(text);
  } catch (error) {
    return { ok: false, problem: `it isn't valid YAML: ${(error as Error).message.split("\n")[0]}` };
  }
  if (document === null || document === undefined) return { ok: true, tiles: [] };
  if (!Array.isArray(document)) return { ok: false, problem: "it must be a list of tiles, each starting with '- name:'" };
  const values = templateValues(env);
  const drafts: Draft[] = [];
  for (const [index, raw] of document.entries()) {
    try {
      drafts.push(readEntry(raw, env, values));
    } catch (error) {
      if (!(error instanceof EntryProblem)) throw error;
      return { ok: false, problem: `${describe(index, raw)}: ${error.message}` };
    }
  }
  return { ok: true, tiles: withIds(drafts) };
}

/** What the browser may see of a tile: everything but the address the server probes. */
export function publicTile({ check: _check, ...tile }: ServerTile) {
  return tile;
}
