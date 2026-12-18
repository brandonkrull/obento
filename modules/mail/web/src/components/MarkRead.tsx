"use client";

// Marks the conversation read once it's on screen (and only then: an inbox fetches conversations ahead).

import { useEffect } from "react";
import { selectionKey } from "@/mail/selection";
import { changeOf, sendChange } from "./change";

export function MarkRead({ account, thread }: { readonly account: string; readonly thread: string }) {
  useEffect(() => {
    void sendChange(changeOf("read", selectionKey(account, thread)));
  }, [account, thread]);
  return null;
}
