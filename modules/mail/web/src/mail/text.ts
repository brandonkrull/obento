// Plain-text mail for the page: escaped by React, split into the message itself and the quoted part (lines
// starting with ">") so a long thread of quotes can stay folded, with links found in the text.

export interface TextBlock {
  readonly quoted: boolean;
  readonly text: string;
}

/** The text in runs of ordinary and quoted lines. */
export function textBlocks(text: string): readonly TextBlock[] {
  const blocks: { quoted: boolean; lines: string[] }[] = [];
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const quoted = /^\s*>/.test(line);
    const last = blocks.at(-1);
    if (last !== undefined && last.quoted === quoted) last.lines.push(line);
    else blocks.push({ quoted, lines: [line] });
  }
  return blocks
    .map((block) => ({ quoted: block.quoted, text: block.lines.join("\n").replace(/^\n+|\n+$/g, "") }))
    .filter((block) => block.text.length > 0);
}

export type TextPiece = { readonly link: false; readonly text: string } | { readonly link: true; readonly text: string; readonly href: string };

const URL_PATTERN = /\bhttps?:\/\/[^\s<>"')\]]+[^\s<>"')\].,;:!?]/gi;

/** A text with its web addresses as links (http and https only). */
export function linkify(text: string): readonly TextPiece[] {
  const pieces: TextPiece[] = [];
  let at = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    const start = match.index;
    if (start > at) pieces.push({ link: false, text: text.slice(at, start) });
    pieces.push({ link: true, text: match[0], href: match[0] });
    at = start + match[0].length;
  }
  if (at < text.length) pieces.push({ link: false, text: text.slice(at) });
  return pieces;
}
