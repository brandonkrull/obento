// The two status helpers on the computer, loopback only: the battery (modules/ups/ups-status.py) and the hard
// drives (scripts/pool-status.py). Either may be absent; anything unexpected reads as "not known".

import { UPS_POWER, type PoolReading, type UpsReading } from "./types";

export const UPS_URL = "http://127.0.0.1:3011/ups.json";
export const POOL_URL = "http://127.0.0.1:3012/pool.json";

function record(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function count(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return value;
}

export function parseUps(value: unknown): UpsReading | null {
  const data = record(value);
  if (data === null) return null;
  const power = UPS_POWER.find((known) => known === data.power);
  if (power === undefined) return null;
  const charge = count(data.charge);
  return { power, charge: charge === null ? null : Math.min(100, charge), runtime: count(data.runtime) };
}

export function parsePool(value: unknown): PoolReading | null {
  const data = record(value);
  if (data === null) return null;
  const health = typeof data.health === "string" && data.health.trim() !== "" ? data.health.trim().toUpperCase() : null;
  return { used: count(data.used), free: count(data.free), health };
}
