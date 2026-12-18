// Which attachments the browser may show instead of saving. Only types that can't run code at the app's own
// address: pictures (not SVG, which can carry scripts), PDF (the browser's own viewer), plain text, sound and
// video. HTML, SVG, XML and everything else are always downloads.

export type Viewable = "image" | "pdf" | "text" | "media";

const IMAGES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp", "image/heic"]);
const BY_EXTENSION: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif",
  heic: "image/heic", pdf: "application/pdf", txt: "text/plain", csv: "text/plain", log: "text/plain",
  mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav", mp4: "video/mp4", mov: "video/quicktime", webm: "video/webm",
};

/** The type to show it as: the message's own, or from the file name when the message only says "octet-stream". */
export function effectiveType(contentType: string, filename: string): string {
  const type = contentType.toLowerCase().split(";")[0]!.trim();
  if (type && type !== "application/octet-stream") return type;
  const extension = filename.toLowerCase().split(".").pop() ?? "";
  return BY_EXTENSION[extension] ?? "application/octet-stream";
}

export function viewable(contentType: string, filename: string): Viewable | null {
  const type = effectiveType(contentType, filename);
  if (IMAGES.has(type)) return "image";
  if (type === "application/pdf") return "pdf";
  if (type === "text/plain" || type === "text/csv") return "text";
  if (/^(audio|video)\/[\w.+-]+$/.test(type)) return "media";
  return null;
}

/** Headers for showing it in the browser: text always as plain UTF-8 text, never sniffed as anything else. */
export function viewHeaders(kind: Viewable, contentType: string, filename: string): Record<string, string> {
  const type = kind === "text" ? "text/plain; charset=utf-8" : effectiveType(contentType, filename);
  return {
    "Content-Type": type,
    "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(filename)}`,
    "X-Content-Type-Options": "nosniff",
    // A PDF needs the browser's viewer, which a sandbox policy turns off; everything else is sandboxed too.
    "Content-Security-Policy": kind === "pdf" ? "default-src 'none'; object-src 'none'; script-src 'none'" : "default-src 'none'; img-src 'self'; media-src 'self'; sandbox",
    "Cache-Control": "private, max-age=300",
  };
}
