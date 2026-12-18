"use client";

// Gmail-style keyboard shortcuts (src/mail/shortcuts.ts) on every signed-in page, and the list of them behind ?.

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { isTyping, neighbour, nextRow, ON_CHOSEN, shortcutFor, SHORTCUTS } from "@/mail/shortcuts";
import { listOf, rememberedList } from "./RememberList";

function press(key: string): boolean {
  const target = document.querySelector<HTMLElement>(`[data-shortcut="${CSS.escape(key)}"]`);
  if (target === null) return false;
  target.click();
  return true;
}

/** The list row that has the focus: its link, or anything else in its line (its choose box). */
function focusedRow(): HTMLElement | null {
  const active = document.activeElement as HTMLElement | null;
  if (active?.hasAttribute("data-row")) return active;
  return active?.closest("li")?.querySelector<HTMLElement>("[data-row]") ?? null;
}

/** The choose box of the list row that has the focus, if any. */
function focusedBox(): HTMLInputElement | null {
  return focusedRow()?.closest("li")?.querySelector<HTMLInputElement>('input[type="checkbox"][name="chosen"]') ?? null;
}

/** In a live list with nothing chosen, choose the focused row first, then press once the toolbar is enabled. */
function pressOnChosen(key: string): boolean {
  const list = document.querySelector("[data-live-list]");
  if (list === null) return press(key);
  if (list.querySelector('input[name="chosen"]:checked') === null) {
    const box = focusedBox();
    if (box === null) return false;
    box.click();
    requestAnimationFrame(() => requestAnimationFrame(() => press(key)));
    return true;
  }
  return press(key);
}

function rows(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>("[data-row]"));
}

/** A live conversation (not an archive message: opening one there marks it read, so it isn't fetched ahead). */
function isConversation(path: string): boolean {
  return path.startsWith("/c/");
}

export function Shortcuts() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [, setOpen] = useState(false);
  const router = useRouter();
  const pathname = usePathname();

  // On an open conversation, the next and previous ones in its list are fetched ahead, so j and k are instant.
  useEffect(() => {
    if (!isConversation(pathname)) return;
    const list = rememberedList();
    for (const key of ["j", "k"] as const) {
      const href = neighbour(list, pathname, key);
      if (href !== null) router.prefetch(href, { kind: "full" });
    }
  }, [pathname, router]);

  useEffect(() => {
    let previous: string | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function onKey(event: KeyboardEvent): void {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTyping(event.target as HTMLElement | null) || dialog.current?.open) return;
      const shortcut = shortcutFor(event.key, previous);
      previous = event.key === "g" && previous !== "g" ? "g" : null;
      clearTimeout(timer);
      if (previous === "g") timer = setTimeout(() => (previous = null), 1500);
      if (shortcut === null || shortcut === "g") return;

      if (shortcut === "u" || shortcut === "g u") {
        // Back to the list the message was opened from, as it was (its page, its search); else the page's own.
        const list = listOf(window.location.pathname);
        if (list !== null || press("u")) event.preventDefault();
        if (list !== null) router.push(list);
        return;
      }
      if (shortcut === "/") {
        const search = document.querySelector<HTMLInputElement>("#q");
        if (search === null) return;
        event.preventDefault();
        search.focus();
        search.select();
        return;
      }
      if (shortcut === "?") {
        event.preventDefault();
        dialog.current?.showModal();
        setOpen(true);
        return;
      }
      if (shortcut === "j" || shortcut === "k") {
        const list = rows();
        if (list.length === 0) {
          // Reading a message: the next or previous one in the list it was opened from.
          const href = neighbour(rememberedList(), window.location.pathname, shortcut);
          if (href !== null) {
            event.preventDefault();
            router.push(href);
          }
          return;
        }
        const row = focusedRow();
        const current = row === null ? -1 : list.indexOf(row);
        const next = nextRow(current, list.length, shortcut);
        if (next < 0) return;
        event.preventDefault();
        list[next]?.focus();
        list[next]?.scrollIntoView({ block: "nearest" });
        return;
      }
      if (shortcut === "o") {
        const current = focusedRow();
        if (current !== null) {
          event.preventDefault();
          current.click();
        }
        return;
      }
      if (shortcut === "Enter") return; // a focused row is a link: Enter opens it already
      if (shortcut === "x") {
        const box = focusedBox();
        if (box !== null) {
          event.preventDefault();
          box.click();
        }
        return;
      }
      if (ON_CHOSEN.has(shortcut)) {
        if (pressOnChosen(shortcut)) event.preventDefault();
        return;
      }
      if (press(shortcut)) {
        event.preventDefault();
        return;
      }
      // With no one else on the message there's no Reply all: a, as in Gmail, replies.
      if (shortcut === "a" && press("r")) event.preventDefault();
    }
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      clearTimeout(timer);
    };
  }, [router]);

  return (
    <dialog
      ref={dialog}
      onClose={() => setOpen(false)}
      aria-labelledby="shortcuts-title"
      className="m-auto w-[min(32rem,calc(100vw-2rem))] rounded-2xl border border-line bg-card p-0 text-ink shadow-xl"
    >
      <div className="flex items-center justify-between border-b border-line px-5 py-4">
        <h2 id="shortcuts-title" className="font-serif text-xl font-medium">Keyboard shortcuts</h2>
        <form method="dialog">
          <button className="rounded-full px-3 py-1 text-sm text-ink-soft hover:bg-card-hover hover:text-ink">Close</button>
        </form>
      </div>
      <div className="grid gap-5 px-5 py-4 sm:grid-cols-2">
        {SHORTCUTS.map((group) => (
          <section key={group.group}>
            <h3 className="mb-1.5 text-sm font-medium text-ink-soft">{group.group}</h3>
            <dl className="flex flex-col gap-1 text-sm">
              {group.list.map((shortcut) => (
                <div key={shortcut.keys} className="flex justify-between gap-3">
                  <dt>{shortcut.what}</dt>
                  <dd><kbd className="whitespace-nowrap rounded-md border border-line bg-paper px-1.5 py-0.5 font-sans text-xs">{shortcut.keys}</kbd></dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </dialog>
  );
}
