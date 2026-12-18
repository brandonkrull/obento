"use client";

// A message's cleaned HTML (src/mail/html.ts) in a sandboxed frame: no scripts run in it, links open in a new
// tab, and its own policy blocks anything from the internet unless the person asked for pictures. The frame
// grows to the message's height so the page scrolls as one. allow-same-origin without allow-scripts only lets
// this page measure it: nothing inside can run.

import { useEffect, useRef, useState } from "react";

export function MessageFrame({ document, title }: { readonly document: string; readonly title: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(240);

  useEffect(() => {
    const element = frame.current;
    if (element === null) return;
    let observer: ResizeObserver | null = null;
    function measure(): void {
      // The document's own height (html has no fixed height), so the frame also shrinks to a short message.
      const root = element?.contentDocument?.documentElement;
      if (root) setHeight(Math.max(80, Math.ceil(root.getBoundingClientRect().height)));
    }
    // Keys pressed with the message focused (after clicking in it) reach the page's shortcuts too.
    function forward(event: KeyboardEvent): void {
      const copy = new KeyboardEvent("keydown", {
        key: event.key,
        shiftKey: event.shiftKey,
        metaKey: event.metaKey,
        ctrlKey: event.ctrlKey,
        altKey: event.altKey,
        cancelable: true,
      });
      window.dispatchEvent(copy);
      if (copy.defaultPrevented) event.preventDefault();
    }
    function attach(): void {
      measure();
      element?.contentDocument?.addEventListener("keydown", forward);
      const body = element?.contentDocument?.documentElement;
      if (body && typeof ResizeObserver !== "undefined") {
        observer?.disconnect();
        observer = new ResizeObserver(measure);
        observer.observe(body);
      }
    }
    element.addEventListener("load", attach);
    attach();
    return () => {
      element.removeEventListener("load", attach);
      element.contentDocument?.removeEventListener("keydown", forward);
      observer?.disconnect();
    };
  }, [document]);

  return (
    <iframe
      ref={frame}
      title={title}
      srcDoc={document}
      sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
      referrerPolicy="no-referrer"
      className="block w-full border-0 bg-white"
      style={{ height }}
    />
  );
}
