"use client";

// Marks the conversation read once it's on screen (and only then: an inbox fetches conversations ahead).

import { useEffect } from "react";
import { markRead } from "@/app/live/actions";

export function MarkRead({ account, thread }: { readonly account: string; readonly thread: string }) {
  useEffect(() => {
    void markRead(account, thread).catch(() => undefined);
  }, [account, thread]);
  return null;
}
