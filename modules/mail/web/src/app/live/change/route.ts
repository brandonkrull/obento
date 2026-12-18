// The page's own changes in the live mailboxes (src/components/change.ts): the same as the act action, answered
// as JSON. A route rather than an action, because Next.js holds back moving to another page until an action is
// answered, and Gmail can take a second.

import { SignInRefused } from "@/server/archive";
import { applyChange } from "@/server/change";
import { LiveRefused, LiveUnavailable } from "@/server/live";
import { renewSession, signedIn } from "@/server/mail";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  // Only this app's own pages (the session cookie is SameSite=Lax as well).
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  if (site !== null ? site !== "same-origin" : origin === null || new URL(origin).host !== host) {
    return Response.json({ error: "Not from this app." }, { status: 403 });
  }
  const credentials = await signedIn();
  if (credentials === null) return Response.json({ done: null, problem: "Sign in again." }, { status: 401 });
  try {
    const changed = await applyChange(credentials, await request.formData());
    await renewSession();
    return Response.json(changed, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof SignInRefused) return Response.json({ done: null, problem: "Sign in again." }, { status: 401 });
    if (error instanceof LiveUnavailable || error instanceof LiveRefused) return Response.json({ done: null, problem: error.message }, { status: 503 });
    throw error;
  }
}
