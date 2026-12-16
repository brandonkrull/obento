// Which addresses the home screen answers on. Traefik sends every address it doesn't know to the portal (the
// apex route is a catch-all), so anything other than the family's own address gets "Nothing lives at this
// address". The computer's own checks call 127.0.0.1:3010 directly, so loopback names always work.

const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1"]);

/** The host name from a Host header, lowercased, without port, brackets or a trailing dot. */
export function hostName(header: string | null): string {
  const value = (header ?? "").trim().toLowerCase();
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(value);
  if (bracketed) return bracketed[1] ?? "";
  return value.replace(/:\d+$/, "").replace(/\.$/, "");
}

export function isHomeAddress(header: string | null, appsDomain: string | null): boolean {
  const host = hostName(header);
  if (LOOPBACK.has(host)) return true;
  if (appsDomain === null) return true;
  return host === appsDomain;
}
