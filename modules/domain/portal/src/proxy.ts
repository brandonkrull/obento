// Traefik sends every address it doesn't know to the portal. Only the family's own address (APPS_DOMAIN) and the
// computer's loopback names get the home screen; anything else is shown "Nothing lives at this address" (the
// not-found page, status 404), including /api/status.

import { NextResponse, type NextRequest } from "next/server";
import { isHomeAddress } from "@/home/host";
import { readEnv } from "@/home/env";

/** A path no page uses, so rendering it gives the not-found page with status 404. */
const ELSEWHERE = "/_elsewhere";

export function proxy(request: NextRequest): NextResponse {
  const { appsDomain } = readEnv();
  if (isHomeAddress(request.headers.get("host"), appsDomain)) return NextResponse.next();
  return NextResponse.rewrite(new URL(ELSEWHERE, request.url));
}

export const config = {
  // The page's own styles and fonts load from any address, so the not-found page looks right too.
  matcher: ["/((?!_next/static).*)"],
};
