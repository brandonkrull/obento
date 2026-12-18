// A message's HTML, made safe to show. Mail is written by strangers, so three layers stand between it and the
// family: this cleaning (only formatting survives: no scripts, forms, frames, event handlers or javascript:
// links), a content security policy inside the document (nothing loads from anywhere unless the person asks
// for pictures), and the sandboxed frame the page puts it in (MessageBody: no scripts at all).
//
// Pictures from the internet stay off until the person asks: loading one tells the sender the mail was opened,
// when, and from which internet address. Pictures inside the message (cid:) always show.

import sanitizeHtml from "sanitize-html";
import type { InlineImage } from "./types";

const TAGS = [
  "a", "abbr", "address", "b", "big", "blockquote", "br", "caption", "center", "cite", "code", "col", "colgroup",
  "dd", "del", "div", "dl", "dt", "em", "font", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "i", "img", "ins", "kbd",
  "li", "mark", "ol", "p", "pre", "q", "s", "small", "span", "strike", "strong", "style", "sub", "sup", "table",
  "tbody", "td", "tfoot", "th", "thead", "tr", "tt", "u", "ul", "wbr"
];

const LAYOUT = ["align", "valign", "width", "height", "bgcolor", "background", "border", "cellpadding", "cellspacing",
  "colspan", "rowspan", "color", "face", "size", "dir", "lang", "nowrap"];

const REMOTE = /^(https?:)?\/\//i;
const CSS_REMOTE = /url\(\s*['"]?\s*(https?:)?\/\//i;

export interface SafeHtml {
  /** A whole document for the frame's srcdoc. */
  readonly document: string;
  /** Whether it has pictures from the internet (shown only with showRemote). */
  readonly hasRemote: boolean;
}

function policy(showRemote: boolean): string {
  const images = showRemote ? "data: https: http:" : "data:";
  return [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    `img-src ${images}`,
    "font-src data:",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

/** CSS (a style attribute or a style element) without anything that loads from the internet, unless allowed. */
function cleanCss(css: string, showRemote: boolean, found: () => void): string {
  if (!CSS_REMOTE.test(css)) return css;
  found();
  if (showRemote) return css;
  return css.replace(/url\(\s*['"]?\s*(https?:)?\/\/[^)]*\)/gi, "none");
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

export function safeHtml(html: string, inline: readonly InlineImage[], showRemote: boolean): SafeHtml {
  let hasRemote = false;
  const found = () => {
    hasRemote = true;
  };
  const images = new Map(inline.map((image) => [image.contentId.replace(/^<|>$/g, "").toLowerCase(), image]));

  const body = sanitizeHtml(html, {
    allowedTags: TAGS,
    allowVulnerableTags: true, // <style>: its text is CSS, cleaned below, and the frame runs no scripts anyway
    allowedAttributes: {
      "*": ["style", "class", "id", "title", ...LAYOUT],
      a: ["href", "name", "target", "rel"],
      img: ["src", "alt", "width", "height", "border", "data-remote"],
    },
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowedSchemesByTag: { img: ["http", "https", "data", "cid"] },
    allowedSchemesAppliedToAttributes: ["href", "src"],
    allowProtocolRelative: true,
    nonTextTags: ["script", "textarea", "option", "noscript", "title", "template", "iframe", "object", "embed", "svg", "math"],
    exclusiveFilter: (frame) => frame.tag === "title",
    transformTags: {
      a: (tagName, attribs) => ({
        tagName,
        attribs: { ...attribs, target: "_blank", rel: "noopener noreferrer" },
      }),
      img: (tagName, attribs) => {
        const src = (attribs.src ?? "").trim();
        if (src.toLowerCase().startsWith("cid:")) {
          const image = images.get(src.slice(4).replace(/^<|>$/g, "").toLowerCase());
          const { src: _cid, ...rest } = attribs;
          return { tagName, attribs: image ? { ...rest, src: `data:${image.contentType};base64,${image.base64}` } : rest };
        }
        if (REMOTE.test(src)) {
          found();
          if (!showRemote) {
            const { src: _remote, ...rest } = attribs;
            return { tagName, attribs: { ...rest, "data-remote": "1" } };
          }
        }
        return { tagName, attribs };
      },
    },
  });

  // Second pass: style attributes and <style> elements, and the background attribute, as CSS.
  const cleaned = body
    .replace(/(<style[^>]*>)([\s\S]*?)(<\/style>)/gi, (_all, open: string, css: string, close: string) =>
      open + cleanCss(css, showRemote, found) + close)
    .replace(/\sstyle="([^"]*)"/gi, (_all, css: string) => ` style="${escapeAttribute(cleanCss(css.replace(/&quot;/g, '"'), showRemote, found))}"`)
    .replace(/\sbackground="([^"]*)"/gi, (all, url: string) => {
      if (!REMOTE.test(url)) return "";
      found();
      return showRemote ? all : "";
    });

  const document = [
    "<!doctype html><html><head><meta charset=\"utf-8\">",
    `<meta http-equiv="Content-Security-Policy" content="${policy(showRemote)}">`,
    '<meta name="color-scheme" content="light">',
    '<base target="_blank">',
    "<style>html,body{margin:0;padding:0;background:#fff;color:#1c1b18;font:15px/1.5 system-ui,sans-serif;",
    "overflow-wrap:anywhere}body{padding:16px}img{max-width:100%;height:auto}img[data-remote]{display:none}",
    "table{max-width:100%}pre{white-space:pre-wrap}</style>",
    "</head><body>",
    cleaned,
    "</body></html>",
  ].join("");
  return { document, hasRemote };
}
