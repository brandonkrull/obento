// A log line for anything that kept a page waiting, so `docker logs webmail` shows where the time went.

const SLOW_MS = 1000;

/** Logs what took long, from when it started (performance.now()), with fields that say which one it was. */
export function noteIfSlow(what: string, started: number, fields: Readonly<Record<string, string | number>> = {}): void {
  const ms = Math.round(performance.now() - started);
  if (ms >= SLOW_MS) console.warn(JSON.stringify({ msg: "slow", what, ms, ...fields }));
}
