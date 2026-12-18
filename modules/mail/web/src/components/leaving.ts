// Conversations on their way out of the inbox (archived, deleted, spam): hidden at once while mail-live makes
// the change, and shown again if it can't. A list stops hiding one once its own answer no longer has it.

import { useSyncExternalStore } from "react";

const LONGEST = 60_000;
const EMPTY: ReadonlySet<string> = new Set();

let gone: ReadonlySet<string> = EMPTY;
const listeners = new Set<() => void>();

function publish(next: ReadonlySet<string>): void {
  gone = next;
  for (const listener of listeners) listener();
}

export function hide(keys: readonly string[]): void {
  publish(new Set([...gone, ...keys]));
  setTimeout(() => unhide(keys), LONGEST);
}

export function unhide(keys: readonly string[]): void {
  if (!keys.some((key) => gone.has(key))) return;
  publish(new Set([...gone].filter((key) => !keys.includes(key))));
}

export function useGone(): ReadonlySet<string> {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => gone,
    () => EMPTY,
  );
}
