"use client";

// "Looking after it": the owner's corner, folded by default and remembered per device. The apps that keep the
// home running, the models, how the computer itself is doing, and every address.

import { ChevronDown } from "lucide-react";
import { useEffect, useId, useState, type ReactNode } from "react";
import { inArea } from "@/home/board";
import { formatBytes, formatUptime } from "@/home/format";
import { addressOf } from "@/home/search";
import type { Answer, StatusSnapshot, Tile, Vitals } from "@/home/types";
import { NotAnswering } from "./Tile";
import { TileIcon } from "./TileIcon";

const STORAGE_KEY = "obento.portal.care-open";

function remembered(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function remember(open: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, open ? "1" : "0");
  } catch {
    // Private windows may refuse; the corner just starts folded next time.
  }
}

function Card({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="mb-4 break-inside-avoid rounded-2xl border border-line bg-card p-5 sm:p-6">
      <h3 className="font-serif text-lg font-medium">{title}</h3>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function TileRow({ tile, answer }: { readonly tile: Tile; readonly answer: Answer | undefined }) {
  const body = (
    <>
      <TileIcon name={tile.icon} className="mt-0.5 size-5 shrink-0 text-accent" />
      <span className="flex min-w-0 flex-col">
        <span className="font-medium">{tile.name}</span>
        <span className="text-sm text-ink-soft">{[tile.app, tile.about].filter(Boolean).join(" · ")}</span>
        {answer === "down" ? <NotAnswering className="mt-0.5" /> : null}
      </span>
    </>
  );
  return (
    <li>
      {tile.href === null ? (
        <div className="flex gap-3 py-2">{body}</div>
      ) : (
        <a href={tile.href} className="-mx-2 flex gap-3 rounded-lg px-2 py-2 hover:bg-card-hover">
          {body}
        </a>
      )}
    </li>
  );
}

function TileList({ tiles, snapshot }: { readonly tiles: readonly Tile[]; readonly snapshot: StatusSnapshot | null }) {
  return (
    <ul role="list" className="flex flex-col">
      {tiles.map((tile) => (
        <TileRow key={tile.id} tile={tile} answer={snapshot?.tiles[tile.id]} />
      ))}
    </ul>
  );
}

function vitalFacts(vitals: Vitals): { label: string; value: string }[] {
  const facts: { label: string; value: string }[] = [];
  if (vitals.uptimeSeconds !== null) facts.push({ label: "On for", value: formatUptime(vitals.uptimeSeconds) });
  if (vitals.memoryUsedBytes !== null && vitals.memoryTotalBytes !== null) {
    facts.push({ label: "Memory", value: `${formatBytes(vitals.memoryUsedBytes)} of ${formatBytes(vitals.memoryTotalBytes)} in use` });
  }
  if (vitals.load !== null) {
    const cores = vitals.cpuCount === null ? "" : ` across ${vitals.cpuCount} cores`;
    facts.push({ label: "Load", value: `${vitals.load.toFixed(2)}${cores}` });
  }
  if (vitals.temperatureC !== null) facts.push({ label: "Temperature", value: `${Math.round(vitals.temperatureC)}\u00a0°C` });
  return facts;
}

function ComputerCard({ snapshot }: { readonly snapshot: StatusSnapshot | null }) {
  const facts = snapshot?.vitals ? vitalFacts(snapshot.vitals) : [];
  const health = snapshot?.pool?.health ?? null;
  const charge = snapshot?.ups?.charge ?? null;
  if (charge !== null) facts.push({ label: "Battery", value: `${Math.round(charge)}% charged` });
  if (health !== null) facts.push({ label: "Drive pool", value: health === "ONLINE" ? "Healthy" : `${health}: needs attention` });
  return (
    <Card title="The computer">
      {facts.length === 0 ? (
        <p className="text-sm text-ink-soft">{snapshot === null ? "Checking…" : "The computer hasn't reported these yet."}</p>
      ) : (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[15px]">
          {facts.map((fact) => (
            <div key={fact.label} className="contents">
              <dt className="text-ink-soft">{fact.label}</dt>
              <dd className="min-w-0">{fact.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {snapshot !== null ? (
        <p className="mt-4 text-xs text-ink-soft">
          Checked at{" "}
          {new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(snapshot.checkedAt)}
        </p>
      ) : null}
    </Card>
  );
}

function groupsOf(tiles: readonly Tile[]): [string, Tile[]][] {
  const groups = new Map<string, Tile[]>();
  for (const tile of tiles) {
    const name = tile.group ?? "";
    groups.set(name, [...(groups.get(name) ?? []), tile]);
  }
  return [...groups.entries()];
}

export function CareCorner({ tiles, snapshot }: { readonly tiles: readonly Tile[]; readonly snapshot: StatusSnapshot | null }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();

  useEffect(() => {
    // Read after the first render so the server's folded corner and the browser's agree.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (remembered()) setOpen(true);
  }, []);

  function toggle(): void {
    setOpen((was) => {
      remember(!was);
      return !was;
    });
  }

  const care = inArea(tiles, "care");
  const models = inArea(tiles, "models");
  const addressed = tiles.filter((tile) => tile.href !== null && tile.area !== "models");

  return (
    <section aria-labelledby="care-heading" className="mt-10 sm:mt-12">
      <h2 id="care-heading" className="font-serif text-2xl font-medium">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={toggle}
          className="-mx-2 inline-flex items-center gap-2 rounded-lg px-2 py-1 hover:bg-card-hover"
        >
          Looking after it
          <ChevronDown aria-hidden="true" strokeWidth={1.5} className={`size-5 text-ink-soft ${open ? "rotate-180" : ""}`} />
        </button>
      </h2>
      <p className="mt-1 text-ink-soft">For whoever looks after the computer.</p>
      <div id={panelId} hidden={!open} className="mt-5">
        <div className="gap-4 md:columns-2">
          <ComputerCard snapshot={snapshot} />
          {groupsOf(care).map(([group, members]) => (
            <Card key={group || "care"} title={group || "Keeping things running"}>
              <TileList tiles={members} snapshot={snapshot} />
            </Card>
          ))}
          {models.length > 0 ? (
            <Card title="Models">
              <TileList tiles={models} snapshot={snapshot} />
            </Card>
          ) : null}
          {addressed.length > 0 ? (
            <Card title="Addresses">
              <ul role="list" className="flex flex-col gap-1.5 text-[15px]">
                {addressed.map((tile) => (
                  <li key={tile.id} className="flex flex-wrap justify-between gap-x-4">
                    <span className="text-ink-soft">{tile.name}</span>
                    <a href={tile.href ?? undefined} className="break-all underline decoration-line underline-offset-4 hover:decoration-accent">
                      {addressOf(tile)}
                    </a>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
        </div>
      </div>
    </section>
  );
}
