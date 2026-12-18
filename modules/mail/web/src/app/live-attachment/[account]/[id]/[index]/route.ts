// One attachment of a live message (mail-live), as the archive's are (app/attachment): a download, or shown in
// the browser with ?view=1 when it's a kind that can't run code at the app's own address.

import { viewable, viewHeaders } from "@/mail/attachments";
import { attachmentOf, NotFound, SignInRefused } from "@/server/archive";
import { liveMessage, LiveRefused, LiveUnavailable } from "@/server/live";
import { signedIn } from "@/server/mail";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ account: string; id: string; index: string }> }): Promise<Response> {
  const credentials = await signedIn();
  if (credentials === null) return new Response("Sign in first.", { status: 401 });
  const { account, id, index: rawIndex } = await params;
  const index = Number(rawIndex);
  if (!/^\d{1,20}$/.test(id) || !Number.isSafeInteger(index) || index < 0) return new Response("Not found.", { status: 404 });
  try {
    const message = await liveMessage(credentials, decodeURIComponent(account), id);
    const attachment = await attachmentOf(Buffer.from(message.raw, "base64"), index);
    if (attachment === null) return new Response("Not found.", { status: 404 });
    const kind = new URL(request.url).searchParams.get("view") === "1" ? viewable(attachment.contentType, attachment.filename) : null;
    if (kind !== null) return new Response(new Uint8Array(attachment.content), { headers: viewHeaders(kind, attachment.contentType, attachment.filename) });
    const plain = attachment.filename.replace(/[^\x20-\x7e]|["\\]/g, "_");
    return new Response(new Uint8Array(attachment.content), {
      headers: {
        "Content-Type": attachment.contentType || "application/octet-stream",
        "Content-Disposition": `attachment; filename="${plain}"; filename*=UTF-8''${encodeURIComponent(attachment.filename)}`,
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    if (error instanceof NotFound) return new Response("Not found.", { status: 404 });
    if (error instanceof SignInRefused) return new Response("Sign in again.", { status: 401 });
    if (error instanceof LiveRefused || error instanceof LiveUnavailable) return new Response("Your mail can't be reached right now.", { status: 503 });
    throw error;
  }
}
