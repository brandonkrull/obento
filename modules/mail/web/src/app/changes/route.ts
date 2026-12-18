// News for an open inbox: answers with the person's change counter once it moves (new mail, or mail read or
// archived elsewhere), or after about 25 seconds without news. The inbox asks again straight away.

import { SignInRefused } from "@/server/archive";
import { liveChanges, liveEnabled, LiveRefused, LiveUnavailable } from "@/server/live";
import { signedIn } from "@/server/mail";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const credentials = await signedIn();
  if (credentials === null) return Response.json({ error: "Sign in first." }, { status: 401 });
  if (!liveEnabled()) return Response.json({ error: "No live mail here." }, { status: 404 });
  const since = Number.parseInt(new URL(request.url).searchParams.get("since") ?? "", 10);
  try {
    const version = await liveChanges(credentials, Number.isSafeInteger(since) ? since : -1);
    return Response.json({ version }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof SignInRefused) return Response.json({ error: "Sign in again." }, { status: 401 });
    if (error instanceof LiveUnavailable || error instanceof LiveRefused) return Response.json({ error: error.message }, { status: 503 });
    throw error;
  }
}
