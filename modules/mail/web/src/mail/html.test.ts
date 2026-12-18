import { describe, expect, it } from "vitest";
import { safeHtml } from "./html";

const TRICKY = `<html><head><style>p { color: #335; } .x { background: url(https://t.example/a.gif) }</style>
<script>parent.document.body.innerHTML = "pwned"</script></head>
<body onload="alert(1)"><h2>Receipt</h2><p onclick="x()">2 items</p>
<img src="https://tracker.example.net/open.gif">
<div style="background-image:url(https://tracker.example.net/bg.gif); color: red">box</div>
<table background="https://t.example/bg.png"><tr><td>cell</td></tr></table>
<a href="javascript:alert(2)">bad</a> <a href="https://shop.example/r">View online</a>
<form action="https://evil.example/steal"><input name="password"></form>
<svg><image href="https://tracker.example.net/svg.gif"/></svg>
<iframe src="https://evil.example/frame"></iframe><object data="x.swf"></object></body></html>`;

function body(document: string): string {
  return document.slice(document.indexOf("<body>"));
}

describe("safeHtml", () => {
  it("removes scripts, handlers, forms, frames, svg and javascript: links", () => {
    const out = body(safeHtml(TRICKY, [], false).document);
    for (const bad of ["<script", "pwned", "onload", "onclick", "javascript:", "<form", "<input", "<iframe", "<svg", "<image", "<object", "evil.example"]) {
      expect(out).not.toContain(bad);
    }
    expect(out).toContain("<h2>Receipt</h2>");
    expect(out).toContain('href="https://shop.example/r"');
    expect(out).toContain('target="_blank"');
    expect(out).toContain('rel="noopener noreferrer"');
  });

  it("keeps pictures from the internet off until asked, and says there were some", () => {
    const blocked = safeHtml(TRICKY, [], false);
    expect(blocked.hasRemote).toBe(true);
    expect(blocked.document).not.toMatch(/tracker\.example\.net|t\.example/);
    expect(blocked.document).toContain("img-src data:;");
    expect(blocked.document).toContain("color:red");

    const shown = safeHtml(TRICKY, [], true);
    expect(shown.document).toContain('src="https://tracker.example.net/open.gif"');
    expect(shown.document).toContain("img-src data: https: http:");
  });

  it("says nothing about remote pictures when there are none", () => {
    expect(safeHtml("<p>Hello</p>", [], false).hasRemote).toBe(false);
  });

  it("shows pictures carried in the message (cid:) as data", () => {
    const out = safeHtml('<img src="cid:logo@x">', [{ contentId: "<logo@x>", contentType: "image/png", base64: "AAAA" }], false);
    expect(out.document).toContain('src="data:image/png;base64,AAAA"');
    expect(out.hasRemote).toBe(false);
  });

  it("puts a strict policy in the document", () => {
    const { document } = safeHtml("<p>x</p>", [], false);
    expect(document).toContain("default-src 'none'");
    expect(document).toContain("form-action 'none'");
    expect(document).toContain('<base target="_blank">');
  });
});
