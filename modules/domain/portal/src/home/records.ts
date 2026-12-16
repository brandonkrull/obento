// When the last backup ran and the last restore test passed: optional files next to tiles.yaml, each holding an
// epoch in seconds (scripts/backup.sh writes last-backup). Absent, unreadable or odd: nothing is said.

import { readFile } from "node:fs/promises";

const EARLIEST = Date.UTC(2020, 0, 1);

/** Epoch milliseconds from the file's text, or null. Dates in the future (beyond a day) are ignored too. */
export function parseEpoch(text: string, now: number): number | null {
  const trimmed = text.trim();
  if (!/^\d{9,11}$/.test(trimmed)) return null;
  const millis = Number(trimmed) * 1000;
  if (millis < EARLIEST || millis > now + 86_400_000) return null;
  return millis;
}

export async function readEpochFile(path: string, now: number): Promise<number | null> {
  try {
    return parseEpoch(await readFile(path, "utf8"), now);
  } catch {
    return null;
  }
}
