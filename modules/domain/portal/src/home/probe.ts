// Is an app answering? One request to an address from tiles.yaml, never one a visitor supplies. Any answer below
// 500 counts (a sign-in page or a 404 still means the app is there); no answer within the time limit doesn't.

import type { Answer } from "./types";

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export const PROBE_TIMEOUT_MS = 2000;

export async function probe(url: string, fetchImpl: Fetch, timeoutMs: number = PROBE_TIMEOUT_MS): Promise<Answer> {
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    await response.body?.cancel().catch(() => undefined);
    return response.status < 500 ? "up" : "down";
  } catch {
    return "down";
  }
}

/** Reads a small JSON document from one of the computer's fixed status helpers; null when it isn't there. */
export async function fetchJson(url: string, fetchImpl: Fetch, timeoutMs: number = PROBE_TIMEOUT_MS): Promise<unknown> {
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}
