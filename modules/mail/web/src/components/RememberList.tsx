"use client";

// Remembers the list on screen (its messages' links, top to bottom, and its own address with page and search) for
// this tab, so j and k on an open message go to the next and previous one in it, and u back to it
// (components/Shortcuts.tsx).

import { useEffect } from "react";

export const LIST_KEY = "obento.mail.list";
const PAGE_KEY = "obento.mail.list-page";

export function RememberList({ hrefs }: { readonly hrefs: readonly string[] }) {
  const joined = hrefs.join("\n");
  useEffect(() => {
    try {
      sessionStorage.setItem(LIST_KEY, joined);
      sessionStorage.setItem(PAGE_KEY, `${window.location.pathname}${window.location.search}`);
    } catch {
      // Private windows may refuse: j and k on a message then do nothing.
    }
  }, [joined]);
  return null;
}

/** The remembered list's address, when the message at path came from it. */
export function listOf(path: string): string | null {
  try {
    const page = sessionStorage.getItem(PAGE_KEY);
    return page !== null && rememberedList().some((href) => href.split("?")[0] === path) ? page : null;
  } catch {
    return null;
  }
}

export function rememberedList(): string[] {
  try {
    return (sessionStorage.getItem(LIST_KEY) ?? "").split("\n").filter(Boolean);
  } catch {
    return [];
  }
}
