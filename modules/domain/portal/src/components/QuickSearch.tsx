"use client";

// Quick search: ⌘K / Ctrl-K or the Search button opens a native dialog; type to filter every app by its name,
// the software's name or its address; arrows move, Enter opens, Escape closes (and focus goes back).

import { Search } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { inArea, orderFamily } from "@/home/board";
import { addressOf, matchTiles } from "@/home/search";
import type { Tile } from "@/home/types";
import { TileIcon } from "./TileIcon";

function isApple(): boolean {
  const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform;
  return /mac|iphone|ipad|ipod/i.test(platform);
}

export function QuickSearch({ tiles }: { readonly tiles: readonly Tile[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [shortcut, setShortcut] = useState<string | null>(null);
  const listId = useId();
  const titleId = useId();

  // Family first in board order, then what the owner looks after, then the models; only tiles with an address.
  const openable = useMemo(
    () => [...orderFamily(tiles), ...inArea(tiles, "care"), ...inArea(tiles, "models")].filter((tile) => tile.href !== null),
    [tiles],
  );
  const results = useMemo(() => matchTiles(query, openable), [query, openable]);
  const current = results[Math.min(active, results.length - 1)];

  function show(): void {
    const element = dialog.current;
    if (element === null || element.open) return;
    setQuery("");
    setActive(0);
    element.showModal();
    input.current?.focus();
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setShortcut(isApple() ? "⌘K" : "Ctrl K");
    function onKey(event: globalThis.KeyboardEvent): void {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      show();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function go(tile: Tile | undefined): void {
    if (tile?.href == null) return;
    dialog.current?.close();
    window.location.assign(tile.href);
  }

  function onInputKey(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (results.length === 0) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((index) => (Math.min(index, results.length - 1) + step + results.length) % results.length);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      dialog.current?.close();
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      go(current);
    }
  }

  const optionId = (tile: Tile) => `${listId}-${tile.id}`;

  return (
    <>
      <button
        type="button"
        onClick={show}
        aria-haspopup="dialog"
        aria-keyshortcuts="Meta+K Control+K"
        className="inline-flex items-center gap-2 rounded-full border border-line bg-card px-3.5 py-2 text-sm text-ink-soft hover:bg-card-hover hover:text-ink"
      >
        <Search aria-hidden="true" strokeWidth={1.5} className="size-4" />
        <span>Search</span>
        {shortcut !== null ? (
          <kbd className="hidden rounded border border-line px-1.5 font-sans text-xs [@media(pointer:fine)]:inline">{shortcut}</kbd>
        ) : null}
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        onClick={(event) => {
          if (event.target === dialog.current) dialog.current?.close();
        }}
        className="m-0 mx-auto mt-[12vh] w-[calc(100%-2rem)] max-w-lg rounded-2xl border border-line bg-card p-0 text-ink shadow-[0_30px_60px_-30px_rgba(28,27,24,0.45)]"
      >
        <h2 id={titleId} className="sr-only">
          Search your apps
        </h2>
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Search aria-hidden="true" strokeWidth={1.5} className="size-5 shrink-0 text-ink-soft" />
          <input
            ref={input}
            type="text"
            inputMode="search"
            enterKeyHint="go"
            role="combobox"
            aria-label="Search your apps"
            aria-expanded="true"
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={current === undefined ? undefined : optionId(current)}
            autoComplete="off"
            spellCheck={false}
            placeholder="Photos, passwords, an address…"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={onInputKey}
            className="w-full bg-transparent py-4 text-base outline-none placeholder:text-ink-soft"
          />
        </div>
        <ul id={listId} role="listbox" aria-label="Apps" className="max-h-[50vh] overflow-y-auto p-2">
          {results.map((tile) => (
            <li
              key={tile.id}
              id={optionId(tile)}
              role="option"
              aria-selected={tile === current}
              onClick={() => go(tile)}
              onMouseMove={() => setActive(results.indexOf(tile))}
              className={`flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 ${tile === current ? "bg-accent-soft" : ""}`}
            >
              <TileIcon name={tile.icon} className="size-5 shrink-0 text-accent" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="font-medium">{tile.name}</span>
                <span className="truncate text-sm text-ink-soft">{[tile.app, addressOf(tile)].filter(Boolean).join(" · ")}</span>
              </span>
            </li>
          ))}
        </ul>
        {results.length === 0 ? <p className="px-5 pb-5 text-ink-soft">Nothing by that name.</p> : null}
        <p className="hidden border-t border-line px-5 py-2.5 text-xs text-ink-soft [@media(pointer:fine)]:block">
          ↑ ↓ to choose · Enter to open · Esc to close
        </p>
      </dialog>
    </>
  );
}
