// Starting a reply or a forward from a message: who it goes to, the subject, the quoted text and the headers
// that keep it in the same conversation in everyone's mail app. Replies never go back to the person's own
// addresses (replying to your own sent mail goes to whoever you wrote to).

import { isOwnAddress } from "./accounts";
import type { Account, Address, MessageView } from "./types";

export type ReplyMode = "reply" | "all" | "forward";

export interface Draft {
  readonly from: string;
  readonly to: string;
  readonly cc: string;
  readonly subject: string;
  readonly body: string;
  readonly inReplyTo: string | null;
  readonly references: readonly string[];
}

export function formatAddress(address: Address): string {
  if (!address.name || address.name === address.address) return address.address;
  const name = /[",<>@;:]/.test(address.name) ? `"${address.name.replace(/(["\\])/g, "\\$1")}"` : address.name;
  return `${name} <${address.address}>`;
}

export function formatAddresses(addresses: readonly Address[]): string {
  return addresses.map(formatAddress).join(", ");
}

function withPrefix(subject: string, prefix: "Re" | "Fwd"): string {
  const pattern = prefix === "Re" ? /^\s*re\s*:/i : /^\s*(fwd?|fw)\s*:/i;
  return pattern.test(subject) ? subject : `${prefix}: ${subject}`.trim();
}

function unique(addresses: readonly Address[], accounts: readonly Account[], skip: ReadonlySet<string>): Address[] {
  const seen = new Set(skip);
  const out: Address[] = [];
  for (const address of addresses) {
    const key = address.address.toLowerCase();
    if (!key || seen.has(key) || isOwnAddress(accounts, key)) continue;
    seen.add(key);
    out.push(address);
  }
  return out;
}

/** The address to write from: the one of the person's sending addresses the message was sent to, else the first. */
export function chooseFrom(message: Pick<MessageView, "to" | "cc" | "from">, accounts: readonly Account[]): string {
  const sending = accounts.filter((account) => account.canSend);
  const mentioned = [...message.to, ...message.cc, ...(message.from ? [message.from] : [])];
  for (const address of mentioned) {
    const match = sending.find((account) => account.address.toLowerCase() === address.address.toLowerCase());
    if (match) return match.address;
  }
  return sending[0]?.address ?? "";
}

function dateLine(date: number): string {
  return new Date(date).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
}

function quote(message: MessageView): string {
  const who = message.from ? formatAddress(message.from) : "someone";
  const quoted = message.text.replace(/\r\n?/g, "\n").trimEnd().split("\n").map((line) => (line.startsWith(">") ? `>${line}` : `> ${line}`));
  return `\n\nOn ${dateLine(message.date)}, ${who} wrote:\n${quoted.join("\n")}\n`;
}

function forwarded(message: MessageView): string {
  const lines = [
    "",
    "",
    "---------- Forwarded message ----------",
    `From: ${message.from ? formatAddress(message.from) : ""}`,
    `Date: ${dateLine(message.date)}`,
    `Subject: ${message.subject}`,
    `To: ${formatAddresses(message.to)}`,
    ...(message.cc.length ? [`Cc: ${formatAddresses(message.cc)}`] : []),
    "",
    message.text.trimEnd(),
    "",
  ];
  return lines.join("\n");
}

export function startReply(message: MessageView, mode: ReplyMode, accounts: readonly Account[]): Draft {
  const from = chooseFrom(message, accounts);
  const references = [...message.references, ...(message.messageId ? [message.messageId] : [])];
  if (mode === "forward") {
    return { from, to: "", cc: "", subject: withPrefix(message.subject, "Fwd"), body: forwarded(message), inReplyTo: null, references: [] };
  }
  const sentByMe = message.from !== null && isOwnAddress(accounts, message.from.address);
  const primary = sentByMe ? message.to : message.replyTo.length ? message.replyTo : message.from ? [message.from] : [];
  // Replying to your own message: back to the same people, not to yourself.
  const to = sentByMe ? primary.filter((address) => !isOwnAddress(accounts, address.address)) : unique(primary, accounts, new Set());
  const cc =
    mode === "all"
      ? unique([...(sentByMe ? [] : message.to), ...message.cc], accounts, new Set(to.map((address) => address.address.toLowerCase())))
      : [];
  return {
    from,
    to: formatAddresses(to),
    cc: formatAddresses(cc),
    subject: withPrefix(message.subject, "Re"),
    body: quote(message),
    inReplyTo: message.messageId,
    references,
  };
}

/** Addresses typed in a To, Cc or Bcc field, split on commas and semicolons outside quotes; null if one isn't an address. */
export function parseAddressList(value: string): readonly string[] | null {
  const parts: string[] = [];
  let current = "";
  let quoted = false;
  for (const char of value) {
    if (char === '"') quoted = !quoted;
    if (!quoted && (char === "," || char === ";")) {
      parts.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  parts.push(current);
  const out: string[] = [];
  for (const part of parts.map((p) => p.trim()).filter(Boolean)) {
    const angle = part.match(/<([^<>\s]+@[^<>\s]+)>\s*$/);
    const bare = part.match(/^[^\s<>@",;]+@[^\s<>@",;]+\.[^\s<>@",;]+$/);
    if (!angle && !bare) return null;
    out.push(part);
  }
  return out;
}

/** Whether two Message-IDs are the same message, with or without their angle brackets. */
export function sameMessageId(a: string | null, b: string | null): boolean {
  const bare = (id: string | null) => (id ?? "").trim().replace(/^<|>$/g, "");
  return bare(a) !== "" && bare(a) === bare(b);
}
