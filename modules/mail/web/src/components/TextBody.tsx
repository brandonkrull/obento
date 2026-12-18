"use client";

// A plain-text message: its own words, with quoted earlier mail folded away behind a button.

import { useState } from "react";
import { linkify, textBlocks } from "@/mail/text";

function Linked({ text }: { readonly text: string }) {
  return (
    <>
      {linkify(text).map((piece, index) =>
        piece.link ? (
          <a key={index} href={piece.href} target="_blank" rel="noopener noreferrer" className="text-accent underline underline-offset-2">
            {piece.text}
          </a>
        ) : (
          <span key={index}>{piece.text}</span>
        ),
      )}
    </>
  );
}

export function TextBody({ text }: { readonly text: string }) {
  const [showQuotes, setShowQuotes] = useState(false);
  const blocks = textBlocks(text);
  const hasQuotes = blocks.some((block) => block.quoted);
  if (blocks.length === 0) return <p className="px-5 py-6 text-ink-soft">This message has no text.</p>;
  return (
    <div className="flex flex-col gap-3 px-5 py-5 font-sans text-[15px] leading-relaxed">
      {blocks.map((block, index) =>
        block.quoted && !showQuotes ? null : (
          <p key={index} className={`whitespace-pre-wrap break-words ${block.quoted ? "border-l-2 border-line pl-3 text-ink-soft" : ""}`}>
            <Linked text={block.text} />
          </p>
        ),
      )}
      {hasQuotes ? (
        <button type="button" onClick={() => setShowQuotes((shown) => !shown)} className="self-start rounded-full border border-line px-3 py-1 text-xs text-ink-soft hover:bg-card-hover">
          {showQuotes ? "Hide earlier messages" : "Show earlier messages"}
        </button>
      ) : null}
    </div>
  );
}
