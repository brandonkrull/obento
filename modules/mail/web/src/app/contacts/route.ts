// Address suggestions for writing mail: the people the person writes to, best first (src/mail/contacts.ts).
// The compose page asks once and filters as they type.

import { ArchiveUnavailable, SignInRefused } from "@/server/archive";
import { contactsFor, signedIn } from "@/server/mail";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const credentials = await signedIn();
  if (credentials === null) return Response.json({ error: "Sign in first." }, { status: 401 });
  try {
    return Response.json({ contacts: await contactsFor(credentials) }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof SignInRefused) return Response.json({ error: "Sign in again." }, { status: 401 });
    if (error instanceof ArchiveUnavailable) return Response.json({ error: "The archive can't be reached." }, { status: 503 });
    throw error;
  }
}
