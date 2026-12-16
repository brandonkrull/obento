"use client";

// Asks the computer how the home is doing: on load, then every 30 seconds while the page is visible. A failed
// request keeps what was last known, so tiles stay quiet rather than flicker.

import { useEffect, useState } from "react";
import type { StatusSnapshot } from "@/home/types";

const POLL_MS = 30_000;

function isSnapshot(value: unknown): value is StatusSnapshot {
  return typeof value === "object" && value !== null && "tiles" in value && "checkedAt" in value;
}

export function useStatus(): StatusSnapshot | null {
  const [snapshot, setSnapshot] = useState<StatusSnapshot | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;

    async function refresh(): Promise<void> {
      controller?.abort();
      controller = new AbortController();
      try {
        const response = await fetch("/api/status", { cache: "no-store", signal: controller.signal });
        const body: unknown = response.ok ? await response.json() : null;
        if (isSnapshot(body)) setSnapshot(body);
      } catch {
        // Keep the last snapshot; the next round tries again.
      }
    }

    function schedule(): void {
      clearTimeout(timer);
      if (document.visibilityState !== "visible") return;
      timer = setTimeout(() => {
        void refresh().then(schedule);
      }, POLL_MS);
    }

    function onVisibility(): void {
      if (document.visibilityState !== "visible") {
        clearTimeout(timer);
        return;
      }
      void refresh().then(schedule);
    }

    void refresh().then(schedule);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearTimeout(timer);
      controller?.abort();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  return snapshot;
}
