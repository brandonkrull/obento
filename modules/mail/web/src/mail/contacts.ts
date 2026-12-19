// The people someone writes to, for suggesting addresses as they type: from their own mail in the archive.
// People they've sent mail to come first (more often and more lately ranks higher), then people who wrote to
// them, leaving out machines (no-reply and the like). Nothing is stored: it's worked out from the archive.

import type { Address } from "./types";

/** One message's people: those it went to (mail the person sent) or the one it came from. */
export interface Seen {
  readonly sent: boolean;
  /** Milliseconds since 1970. */
  readonly at: number;
  readonly people: readonly Address[];
}

export interface Contact {
  readonly name: string;
  readonly address: string;
}

/** How many suggestions the app keeps per person: enough for anyone they write to. */
export const MOST_CONTACTS = 1500;

const SENT_WEIGHT = 10;
const RECEIVED_WEIGHT = 1;
const HALF_LIFE_DAYS = 180;

const MACHINE = /^(no-?reply|do-?not-?reply|donotreply|mailer-daemon|postmaster|bounces?|notifications?|notify|alerts?)([@+._-]|$)|noreply|bounce/i;

export function isMachine(address: string): boolean {
  return MACHINE.test(address);
}

/** The people, best first: each message counts, recent ones more, and mail sent to them far more. */
export function rankContacts(seen: readonly Seen[], own: readonly string[], now: number): Contact[] {
  const mine = new Set(own.map((a) => a.toLowerCase()));
  const found = new Map<string, { name: string; nameAt: number; score: number; last: number }>();
  for (const message of seen) {
    const ageDays = Math.max(0, now - message.at) / 86_400_000;
    const weight = (message.sent ? SENT_WEIGHT : RECEIVED_WEIGHT) * 0.5 ** (ageDays / HALF_LIFE_DAYS);
    for (const person of message.people) {
      const key = person.address.trim().toLowerCase();
      if (!key.includes("@") || mine.has(key) || isMachine(key)) continue;
      const entry = found.get(key) ?? { name: "", nameAt: -1, score: 0, last: 0 };
      entry.score += weight;
      entry.last = Math.max(entry.last, message.at);
      const name = person.name.trim();
      if (name && name.toLowerCase() !== key && message.at > entry.nameAt) {
        entry.name = name;
        entry.nameAt = message.at;
      }
      found.set(key, entry);
    }
  }
  return [...found.entries()]
    .sort(([, a], [, b]) => b.score - a.score || b.last - a.last)
    .slice(0, MOST_CONTACTS)
    .map(([address, entry]) => ({ name: entry.name, address }));
}

/** What's being typed in an address field: the text after the last comma before the cursor. */
export function typedAt(value: string, cursor: number): { readonly start: number; readonly text: string } {
  const before = value.slice(0, cursor);
  const start = Math.max(before.lastIndexOf(","), before.lastIndexOf(";")) + 1;
  const text = before.slice(start);
  return { start: start + (text.length - text.trimStart().length), text: text.trim() };
}

/** The contacts that start the way the typing does (any word of the name, the address, or its domain), best
 * first, leaving out anyone already in the field. */
export function suggest(contacts: readonly Contact[], typed: string, field: string, limit = 6): Contact[] {
  const wanted = typed.toLowerCase();
  if (wanted.length === 0) return [];
  const taken = new Set((field.toLowerCase().match(/[^\s<>,;"]+@[^\s<>,;"]+/g) ?? []).map((a) => a.replace(/[<>]/g, "")));
  const out: Contact[] = [];
  for (const contact of contacts) {
    if (taken.has(contact.address)) continue;
    const words = [contact.address, ...contact.address.split(/[@.]/), ...contact.name.toLowerCase().split(/[\s,.'"()-]+/)];
    if (words.some((word) => word.startsWith(wanted)) || contact.name.toLowerCase().startsWith(wanted)) {
      out.push(contact);
      if (out.length === limit) break;
    }
  }
  return out;
}

/** The field with what was being typed replaced by the chosen contact, ready for the next one. */
export function withChosen(value: string, cursor: number, chosen: string): { readonly value: string; readonly cursor: number } {
  const { start } = typedAt(value, cursor);
  const head = value.slice(0, start);
  const rest = value.slice(cursor).replace(/^[^,;]*[,;]?\s*/, "");
  const inserted = `${chosen}, `;
  return { value: `${head}${inserted}${rest}`, cursor: head.length + inserted.length };
}
