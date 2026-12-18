"use client";

// Remembers the list on screen (its messages' links, top to bottom) for this tab, so j and k on an open message
// go to the next and previous one in it (components/Shortcuts.tsx).

import { useEffect } from "react";

export const LIST_KEY = "obento.mail.list";

export function RememberList({ hrefs }: { readonly hrefs: readonly string[] }) {
  const joined = hrefs.join("\n");
  useEffect(() => {
    try {
      sessionStorage.setItem(LIST_KEY, joined);
    } catch {
      // Private windows may refuse: j and k on a message then do nothing.
    }
  }, [joined]);
  return null;
}

export function rememberedList(): string[] {
  try {
    return (sessionStorage.getItem(LIST_KEY) ?? "").split("\n").filter(Boolean);
  } catch {
    return [];
  }
}
