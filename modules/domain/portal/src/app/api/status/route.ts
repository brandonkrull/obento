// How the home is doing, for the home screen's browser code. Takes no input at all: every address it checks comes
// from tiles.yaml or the two fixed helpers (src/home/status.ts), so it can't be used to reach anything else.

import { homeStatus } from "@/server/portal";

export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store", "Content-Type": "application/json; charset=utf-8" };

export async function GET(): Promise<Response> {
  const snapshot = await homeStatus();
  if (snapshot === null) {
    return new Response(JSON.stringify({ error: "The list of apps can't be read." }), { status: 503, headers: HEADERS });
  }
  return new Response(JSON.stringify(snapshot), { status: 200, headers: HEADERS });
}
