// The home screen's vocabulary. Plain data only: these values cross from the server to the browser.

export const AREAS = ["family", "care", "models"] as const;
export type Area = (typeof AREAS)[number];

export const SIZES = ["normal", "large"] as const;
export type Size = (typeof SIZES)[number];

/** One thing the family can open (or, for models, just see), after the config is read and filled in. */
export interface Tile {
  readonly id: string;
  readonly name: string;
  /** Where the tile goes; null when it has no address (most models, or no APPS_DOMAIN yet). */
  readonly href: string | null;
  readonly app: string | null;
  readonly about: string | null;
  readonly icon: string;
  readonly area: Area;
  readonly group: string | null;
  readonly size: Size;
}

/** A tile as the server keeps it: with the address it probes, which never leaves the server. */
export interface ServerTile extends Tile {
  readonly check: string | null;
}

export type Answer = "up" | "down";

export const UPS_POWER = [
  "Charging",
  "Mains",
  "On battery",
  "Battery low",
  "Replace battery",
  "No UPS connected",
] as const;
export type UpsPower = (typeof UPS_POWER)[number];

export interface UpsReading {
  readonly power: UpsPower;
  /** Percent, 0-100. */
  readonly charge: number | null;
  /** Seconds left on the battery. */
  readonly runtime: number | null;
}

export interface PoolReading {
  readonly used: number | null;
  readonly free: number | null;
  readonly health: string | null;
}

export interface Vitals {
  readonly uptimeSeconds: number | null;
  readonly memoryUsedBytes: number | null;
  readonly memoryTotalBytes: number | null;
  readonly load: number | null;
  readonly cpuCount: number | null;
  readonly temperatureC: number | null;
}

/** What /api/status returns. Dates are epoch milliseconds so the value stays plain JSON. */
export interface StatusSnapshot {
  readonly tiles: Readonly<Record<string, Answer>>;
  readonly ups: UpsReading | null;
  readonly pool: PoolReading | null;
  readonly vitals: Vitals | null;
  readonly lastBackup: number | null;
  readonly lastRestoreTest: number | null;
  readonly checkedAt: number;
}
