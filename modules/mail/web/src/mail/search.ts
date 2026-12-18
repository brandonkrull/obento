// What people type in the search box, as the archive's search terms. Plain words search the whole message
// (Dovecot's full-text index); from:, to: and subject: narrow to a header; "quoted words" stay together;
// is:unread and is:starred filter by flag. Every term must match.

export type SearchTerm =
  | { readonly kind: "text" | "from" | "to" | "subject"; readonly value: string }
  | { readonly kind: "unread" | "starred" };

const FIELDS = new Set(["from", "to", "subject"]);

/** The words of a query, keeping "quoted phrases" (and from:"a b") together. */
function tokens(query: string): string[] {
  const found: string[] = [];
  for (const match of query.matchAll(/(\w+:)?"([^"]*)"?|\S+/g)) {
    found.push(match[2] !== undefined ? `${match[1] ?? ""}${match[2]}` : match[0]);
  }
  return found.filter((token) => token.length > 0);
}

export function parseSearch(query: string): readonly SearchTerm[] {
  const terms: SearchTerm[] = [];
  for (const token of tokens(query.trim())) {
    const colon = token.indexOf(":");
    const key = colon > 0 ? token.slice(0, colon).toLowerCase() : "";
    const value = colon > 0 ? token.slice(colon + 1).trim() : token;
    if (key === "is" && value.toLowerCase() === "unread") terms.push({ kind: "unread" });
    else if (key === "is" && value.toLowerCase() === "starred") terms.push({ kind: "starred" });
    else if (FIELDS.has(key) && value) terms.push({ kind: key as "from" | "to" | "subject", value });
    else terms.push({ kind: "text", value: token });
  }
  return terms;
}
