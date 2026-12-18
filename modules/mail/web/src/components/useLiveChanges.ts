"use client";

// Keeps asking /changes (which waits for news) and calls onChange when the person's mail changed somewhere: new
// mail, or mail read or archived in another app. Also when the page comes back into view, since a phone may
// have slept through the news. After a failure it waits a little before asking again.

import { useEffect, useRef } from "react";

const RETRY_MS = 15_000;
const SIGNED_OUT_MS = 10 * 60_000;

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

export function useLiveChanges(onChange: () => void): void {
  const latest = useRef(onChange);
  useEffect(() => {
    latest.current = onChange;
  }, [onChange]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const listen = async () => {
      let version: number | null = null;
      while (!signal.aborted) {
        try {
          const response = await fetch(`/changes${version === null ? "" : `?since=${version}`}`, { cache: "no-store", signal });
          if (response.status === 404) return; // no live mail on this computer
          if (!response.ok) {
            await pause(response.status === 401 ? SIGNED_OUT_MS : RETRY_MS, signal);
            continue;
          }
          const { version: next } = (await response.json()) as { version: number };
          if (version !== null && next !== version) latest.current();
          version = next;
        } catch {
          await pause(RETRY_MS, signal);
        }
      }
    };
    void listen();
    const visible = () => {
      if (document.visibilityState === "visible") latest.current();
    };
    document.addEventListener("visibilitychange", visible);
    return () => {
      controller.abort();
      document.removeEventListener("visibilitychange", visible);
    };
  }, []);
}
