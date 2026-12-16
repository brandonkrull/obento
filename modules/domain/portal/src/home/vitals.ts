// How the computer itself is doing, from /proc and /sys (readable without privileges inside the container, which
// shares the host's kernel). Parsers are pure; the reader returns null for anything it can't read (on a Mac in
// development, everything).

import { readdir, readFile } from "node:fs/promises";
import type { Vitals } from "./types";

export function parseUptime(text: string): number | null {
  const seconds = Number.parseFloat(text.trim().split(/\s+/)[0] ?? "");
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
}

export function parseMeminfo(text: string): { readonly used: number; readonly total: number } | null {
  const kib = (key: string): number | null => {
    const match = new RegExp(`^${key}:\\s+(\\d+)\\s*kB`, "m").exec(text);
    return match ? Number(match[1]) * 1024 : null;
  };
  const total = kib("MemTotal");
  const available = kib("MemAvailable");
  if (total === null || available === null || total <= 0) return null;
  return { used: Math.max(0, total - available), total };
}

export function parseLoad(text: string): number | null {
  const load = Number.parseFloat(text.trim().split(/\s+/)[0] ?? "");
  return Number.isFinite(load) && load >= 0 ? load : null;
}

/** The hottest sensor, in °C, from thermal_zone temp files (millidegrees). Implausible readings are ignored. */
export function hottest(millidegrees: readonly string[]): number | null {
  const readings = millidegrees
    .map((text) => Number.parseInt(text.trim(), 10) / 1000)
    .filter((celsius) => Number.isFinite(celsius) && celsius > 0 && celsius < 150);
  return readings.length === 0 ? null : Math.max(...readings);
}

export function countCpus(stat: string): number | null {
  const cpus = stat.split("\n").filter((line) => /^cpu\d+\s/.test(line)).length;
  return cpus > 0 ? cpus : null;
}

async function text(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
}

async function zoneTemperatures(root: string): Promise<string[]> {
  try {
    const zones = (await readdir(root)).filter((name) => name.startsWith("thermal_zone"));
    const temps = await Promise.all(zones.map((zone) => text(`${root}/${zone}/temp`)));
    return temps.filter((temp): temp is string => temp !== null);
  } catch {
    return [];
  }
}

export async function readVitals(proc = "/proc", thermal = "/sys/class/thermal"): Promise<Vitals | null> {
  const [uptime, meminfo, loadavg, stat, temps] = await Promise.all([
    text(`${proc}/uptime`),
    text(`${proc}/meminfo`),
    text(`${proc}/loadavg`),
    text(`${proc}/stat`),
    zoneTemperatures(thermal),
  ]);
  const memory = meminfo === null ? null : parseMeminfo(meminfo);
  const vitals: Vitals = {
    uptimeSeconds: uptime === null ? null : parseUptime(uptime),
    memoryUsedBytes: memory?.used ?? null,
    memoryTotalBytes: memory?.total ?? null,
    load: loadavg === null ? null : parseLoad(loadavg),
    cpuCount: stat === null ? null : countCpus(stat),
    temperatureC: hottest(temps),
  };
  const known = Object.values(vitals).some((value) => value !== null);
  return known ? vitals : null;
}
