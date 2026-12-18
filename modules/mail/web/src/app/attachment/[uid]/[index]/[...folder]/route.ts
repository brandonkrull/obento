// One attachment: a download, or with ?view=1 shown in the browser when it's a kind that can't run code at the
// app's own address (src/mail/attachments.ts). HTML, SVG and the rest are always downloads.

import { viewable, viewHeaders } from "@/mail/attachments";
import { folderFromSegments } from "@/mail/links";
import { ArchiveUnavailable, attachmentOf, NotFound, SignInRefused } from "@/server/archive";
import { signedIn, withArchive } from "@/server/mail";

export const dynamic = "force-dynamic";

function filenameHeader(filename: string): string {
  const plain = filename.replace(/[^\x20-\x7e]|["\\]/g, "_");
  return `attachment; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

export async function GET(request: Request, { params }: { params: Promise<{ uid: string; index: string; folder: string[] }> }): Promise<Response> {
  const credentials = await signedIn();
  if (credentials === null) return new Response("Sign in first.", { status: 401 });
  const { uid: rawUid, index: rawIndex, folder: segments } = await params;
  const uid = Number(rawUid);
  const index = Number(rawIndex);
  if (!Number.isSafeInteger(uid) || uid <= 0 || !Number.isSafeInteger(index) || index < 0) return new Response("Not found.", { status: 404 });
  try {
    const raw = await withArchive(credentials, (archive) => archive.raw(folderFromSegments(segments), uid));
    const attachment = await attachmentOf(raw, index);
    if (attachment === null) return new Response("Not found.", { status: 404 });
    const kind = new URL(request.url).searchParams.get("view") === "1" ? viewable(attachment.contentType, attachment.filename) : null;
    if (kind !== null) {
      return new Response(new Uint8Array(attachment.content), { headers: viewHeaders(kind, attachment.contentType, attachment.filename) });
    }
    return new Response(new Uint8Array(attachment.content), {
      headers: {
        "Content-Type": attachment.contentType || "application/octet-stream",
        "Content-Disposition": filenameHeader(attachment.filename),
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof NotFound) return new Response("Not found.", { status: 404 });
    if (error instanceof SignInRefused) return new Response("Sign in again.", { status: 401 });
    if (error instanceof ArchiveUnavailable) return new Response("Your mail can't be reached right now.", { status: 503 });
    throw error;
  }
}
