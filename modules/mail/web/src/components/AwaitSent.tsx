"use client";

// After a reply is sent, the conversation is shown before the provider has it (mail-send passes it on a moment
// later). This looks again every couple of seconds until the page has it, then the page stops rendering this.

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

const EVERY = 2_000;
const TRIES = 30;

export function AwaitSent() {
  const router = useRouter();
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    let tries = 0;
    const timer = window.setInterval(() => {
      tries += 1;
      if (tries > TRIES) {
        window.clearInterval(timer);
        setGaveUp(true);
        return;
      }
      router.refresh();
    }, EVERY);
    return () => window.clearInterval(timer);
  }, [router]);
  return (
    <p role="status" className="mb-4 rounded-xl bg-accent-soft px-4 py-2.5 text-sm">
      {gaveUp
        ? "Sent. It hasn't shown up in this conversation yet; it will the next time you open it."
        : "Sent. Your reply will appear in this conversation in a moment…"}
    </p>
  );
}
