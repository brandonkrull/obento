// mail-live, which holds the accounts' passwords and talks to Gmail (or the account's own server): the person's
// real inboxes and the changes they make there. Asked as the person, with their archive name and password,
// which mail-live checks with Dovecot. Without MAIL_LIVE_URL the app shows the archive only.

import type { Credentials } from "@/mail/session";
import type { LiveAction, LiveInbox, LiveRawMessage } from "@/mail/types";
import { NotFound, SignInRefused } from "./archive";
import { mailEnv } from "./mail";
import { noteIfSlow } from "./slow";

/** mail-live said no, with a reason for the person (no such folder, no Archive folder on this account…). */
export class LiveRefused extends Error {}
/** mail-live or the provider couldn't be reached. */
export class LiveUnavailable extends Error {}

export function liveEnabled(): boolean {
  return mailEnv().liveUrl !== undefined;
}

async function ask<T>(credentials: Credentials, path: string, body?: unknown): Promise<T> {
  const base = mailEnv().liveUrl;
  if (base === undefined) throw new LiveUnavailable("live mail isn't set up");
  const auth = Buffer.from(`${credentials.person}:${credentials.password}`).toString("base64");
  const started = performance.now();
  let response: Response;
  try {
    response = await fetch(`${base}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { Authorization: `Basic ${auth}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(90_000),
    });
  } catch (error) {
    throw new LiveUnavailable(error instanceof Error ? error.message : String(error));
  }
  const answer = (await response.json().catch(() => ({}))) as T & { error?: string };
  // /changes waits for news on purpose.
  if (!path.startsWith("/changes")) noteIfSlow("mail-live", started, { person: credentials.person, asked: path.replace(/\?.*$/, "") });
  if (response.ok) return answer;
  const reason = answer.error ?? `mail-live answered ${response.status}`;
  if (response.status === 401) throw new SignInRefused();
  if (response.status === 404) throw new NotFound(reason);
  if (response.status < 500) throw new LiveRefused(reason);
  throw new LiveUnavailable(reason);
}

function query(params: Record<string, string>): string {
  return new URLSearchParams(params).toString();
}

export function liveInbox(credentials: Credentials, account: string, q: string, page: number): Promise<LiveInbox> {
  return ask(credentials, `/inbox?${query({ account, q, page: String(page) })}`);
}

export interface LiveThreadAnswer {
  readonly account: string;
  readonly address: string;
  readonly kind: "gmail" | "imap";
  readonly messages: readonly LiveRawMessage[];
  readonly total: number;
}

export function liveThread(credentials: Credentials, account: string, id: string): Promise<LiveThreadAnswer> {
  return ask(credentials, `/thread?${query({ account, id })}`);
}

export async function liveMessage(credentials: Credentials, account: string, id: string): Promise<LiveRawMessage> {
  return (await ask<{ message: LiveRawMessage }>(credentials, `/message?${query({ account, id })}`)).message;
}

export async function liveLabels(credentials: Credentials, account: string): Promise<readonly string[]> {
  return (await ask<{ labels: string[] }>(credentials, `/labels?${query({ account })}`)).labels;
}

/** The person's change counter, once it differs from since (mail-live waits up to ~25 s for news). */
export async function liveChanges(credentials: Credentials, since: number): Promise<number> {
  return (await ask<{ version: number }>(credentials, `/changes?${query({ since: String(since) })}`)).version;
}

/** Asks for the person's accounts to be copied into the archive now; false when this setup can't. */
export async function liveCheck(credentials: Credentials): Promise<boolean> {
  return (await ask<{ asked: boolean }>(credentials, "/check", {})).asked;
}

export async function liveAct(credentials: Credentials, account: string, ids: readonly string[], action: LiveAction, label = ""): Promise<number> {
  return (await ask<{ changed: number }>(credentials, "/act", { account, ids, action, label })).changed;
}
