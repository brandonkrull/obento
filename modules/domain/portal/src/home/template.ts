// {{NAME}} placeholders in tiles.yaml, filled from the container's settings. Unknown names are left as they are,
// so a typo shows up on the page instead of silently becoming an empty address.

export type TemplateValues = Readonly<Record<string, string | null>>;

const PLACEHOLDER = /\{\{\s*([A-Z_]+)\s*\}\}/g;

export function fill(text: string, values: TemplateValues): string {
  return text.replace(PLACEHOLDER, (whole, name: string) => values[name] ?? whole);
}

/** The placeholders in a text that have no value (unknown or unset). */
export function unfilled(text: string, values: TemplateValues): string[] {
  const missing: string[] = [];
  for (const match of text.matchAll(PLACEHOLDER)) {
    const name = match[1] ?? "";
    if (values[name] == null) missing.push(name);
  }
  return missing;
}
