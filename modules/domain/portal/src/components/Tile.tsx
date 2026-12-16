// One compartment of the bento board. Silent while its app answers; says so plainly when it doesn't (in words,
// not only colour).

import type { Placement } from "@/home/board";
import type { Answer, Tile as TileData } from "@/home/types";
import { TileIcon } from "./TileIcon";

const PHONE_SPAN = { 1: "col-span-1", 2: "col-span-2" } as const;
const WIDE_SPAN = { 1: "lg:col-span-1", 2: "lg:col-span-2" } as const;

export function NotAnswering({ className = "" }: { readonly className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 text-sm font-medium text-attention ${className}`}>
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-attention" />
      Not answering right now
    </span>
  );
}

function TileBody({ tile, large, answer }: { readonly tile: TileData; readonly large: boolean; readonly answer: Answer | undefined }) {
  return (
    <>
      <TileIcon name={tile.icon} className={large ? "size-8 text-accent" : "size-6 text-accent"} />
      <span className="mt-auto flex flex-col gap-1 pt-6">
        <span className={`font-serif font-medium leading-tight ${large ? "text-3xl sm:text-4xl" : "text-xl"}`}>{tile.name}</span>
        {large && tile.about !== null ? (
          <span className="max-w-sm text-base leading-relaxed text-ink-soft">{tile.about}</span>
        ) : null}
        {tile.app !== null ? <span className="text-sm text-ink-soft">{tile.app}</span> : null}
        {answer === "down" ? <NotAnswering className="mt-1" /> : null}
      </span>
    </>
  );
}

export function Tile({ placement, answer }: { readonly placement: Placement<TileData>; readonly answer: Answer | undefined }) {
  const { tile, large } = placement;
  const span = `${PHONE_SPAN[placement.phone]} ${WIDE_SPAN[placement.wide]} ${large ? "lg:row-span-2" : ""}`;
  const box = `compartment flex h-full flex-col bg-card ${large ? "min-h-56 p-6 sm:p-8 lg:min-h-80" : "min-h-36 p-5 sm:min-h-44"}`;
  if (tile.href === null) {
    return (
      <li className={span}>
        <div className={box}>
          <TileBody tile={tile} large={large} answer={answer} />
        </div>
      </li>
    );
  }
  return (
    <li className={span}>
      <a href={tile.href} className={`${box} hover:bg-card-hover`}>
        <TileBody tile={tile} large={large} answer={answer} />
      </a>
    </li>
  );
}
