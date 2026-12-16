// The sentence under the greeting (src/home/summary.ts). Announced politely when it changes; empty until the
// first check comes back, so it never flashes a wrong "all is well".

import { summarize } from "@/home/summary";
import type { StatusSnapshot, Tile } from "@/home/types";

export function StatusLine({ snapshot, tiles }: { readonly snapshot: StatusSnapshot | null; readonly tiles: readonly Tile[] }) {
  const summary = snapshot === null ? null : summarize(snapshot, tiles);
  return (
    <p aria-live="polite" className="mt-3 min-h-[1.75em] text-lg leading-relaxed sm:text-xl">
      {summary === null ? null : (
        <span className={summary.attention ? "font-medium text-attention" : "text-ink-soft"}>{summary.text}</span>
      )}
    </p>
  );
}
