import { describe, expect, it } from "vitest";
import { effectiveType, viewable, viewHeaders } from "./attachments";

describe("viewable", () => {
  it("shows pictures, PDFs, text, sound and video", () => {
    expect(viewable("image/jpeg", "a.jpg")).toBe("image");
    expect(viewable("application/pdf", "a.pdf")).toBe("pdf");
    expect(viewable("text/plain", "a.txt")).toBe("text");
    expect(viewable("video/mp4", "a.mp4")).toBe("media");
  });

  it("never shows what could run code at the app's address", () => {
    for (const [type, name] of [["image/svg+xml", "a.svg"], ["text/html", "a.html"], ["application/xhtml+xml", "a.xhtml"], ["text/xml", "a.xml"], ["application/javascript", "a.js"], ["application/octet-stream", "a.svg"], ["application/octet-stream", "a.html"]]) {
      expect(viewable(type!, name!)).toBeNull();
    }
  });

  it("goes by the file name when the message says octet-stream", () => {
    expect(effectiveType("application/octet-stream", "Scan.PDF")).toBe("application/pdf");
    expect(viewable("application/octet-stream", "IMG_1.HEIC")).toBe("image");
  });

  it("shows text as plain text and sandboxes everything but PDF", () => {
    expect(viewHeaders("text", "text/plain; charset=latin1", "a.txt")["Content-Type"]).toBe("text/plain; charset=utf-8");
    expect(viewHeaders("image", "image/png", "a.png")["Content-Security-Policy"]).toContain("sandbox");
    expect(viewHeaders("pdf", "application/pdf", "a.pdf")["Content-Security-Policy"]).toContain("script-src 'none'");
    expect(viewHeaders("image", "image/png", "Ünïcode.png")["Content-Disposition"]).toBe("inline; filename*=UTF-8''%C3%9Cn%C3%AFcode.png");
  });
});
