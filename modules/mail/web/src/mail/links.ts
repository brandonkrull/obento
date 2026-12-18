// Addresses inside the app. A folder's "/" become path segments; a message is /read/<uid>/<folder>.
// Links from before (Roundcube's, which Chat's answers still carry: ?_task=mail&_mbox=<folder>&_uid=<n>) lead to
// the same message.

export function folderHref(folder: string, search?: { readonly q?: string; readonly page?: number }): string {
  const params = new URLSearchParams();
  if (search?.q) params.set("q", search.q);
  if (search?.page !== undefined && search.page > 1) params.set("page", String(search.page));
  const query = params.toString();
  return `/mail/${segments(folder)}${query ? `?${query}` : ""}`;
}

export function messageHref(folder: string, uid: number): string {
  return `/read/${uid}/${segments(folder)}`;
}

function segments(folder: string): string {
  return folder.split("/").map(encodeURIComponent).join("/");
}

export function folderFromSegments(parts: readonly string[]): string {
  return parts.map((part) => decodeURIComponent(part)).join("/");
}

/** IMAP's modified UTF-7 folder names (RFC 3501 5.1.3), as Roundcube put them in its links, to plain text. */
export function decodeModifiedUtf7(name: string): string {
  return name.replace(/&([^-]*)-/g, (_all, encoded: string) => {
    if (encoded === "") return "&";
    const bytes = Buffer.from(encoded.replace(/,/g, "/"), "base64");
    let out = "";
    for (let i = 0; i + 1 < bytes.length; i += 2) out += String.fromCharCode((bytes[i]! << 8) | bytes[i + 1]!);
    return out;
  });
}

/** Where an old webmail link points in this app, or null when it isn't one. */
export function fromRoundcubeLink(params: URLSearchParams): string | null {
  if (params.get("_task") !== "mail") return null;
  if (params.get("_action") === "compose") {
    const fields = new URLSearchParams();
    for (const field of ["to", "cc", "bcc", "subject", "body"]) {
      const value = params.get(`_${field}`);
      if (value) fields.set(field, value);
    }
    const query = fields.toString();
    return `/write${query ? `?${query}` : ""}`;
  }
  const mailbox = params.get("_mbox");
  if (mailbox === null) return null;
  const folder = decodeModifiedUtf7(mailbox);
  const uid = Number(params.get("_uid"));
  if (Number.isSafeInteger(uid) && uid > 0) return messageHref(folder, uid);
  return folderHref(folder);
}
