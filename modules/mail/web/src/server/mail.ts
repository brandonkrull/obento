// Composition: the one place that connects the app's rules (src/mail) to this computer: its settings, its files,
// the archive and mail-send. Pages, actions and routes use these; nothing else constructs them.

import { readFile } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { accountsOf } from "@/mail/accounts";
import { rankContacts, type Contact } from "@/mail/contacts";
import { hiddenWhenEmpty } from "@/mail/folders";
import { needsRenewal, openSession, sealSession, SESSION_DAYS, type Credentials } from "@/mail/session";
import type { Account, RawFolder } from "@/mail/types";
import { Archive } from "./archive";
import { readEnv, type MailEnv } from "./env";

const COOKIE = "obento_mail";

interface Shared {
  env: MailEnv;
  key: Buffer | null;
  /** Each person's folders, by a digest of their name and password (only after the archive let them in). */
  folders: Map<string, { readonly at: number; readonly folders: readonly RawFolder[] }>;
  /** Each person's address suggestions, the same way; `next` while they're being worked out again. */
  contacts: Map<string, { at: number; contacts: readonly Contact[]; next: Promise<readonly Contact[]> | null }>;
}

// Folders come and go only when install.sh adds an account, so the list is asked for once in a while, not on
// every page.
const FOLDERS_MS = 5 * 60_000;
// Who someone writes to changes slowly: suggestions are worked out again after an hour, in the background
// (the old ones answer meanwhile).
const CONTACTS_MS = 60 * 60_000;

const KEY = Symbol.for("obento.mail");
const shared = globalThis as typeof globalThis & { [KEY]?: Shared };

function current(): Shared {
  shared[KEY] ??= { env: readEnv(), key: null, folders: new Map(), contacts: new Map() };
  return shared[KEY];
}

export function mailEnv(): MailEnv {
  return current().env;
}

/** The app's key (install.sh writes it once). Without one, a key for this run only: everyone signs in again after a restart. */
async function sessionKey(): Promise<Buffer> {
  const state = current();
  if (state.key !== null) return state.key;
  try {
    const raw = await readFile(`${state.env.configDir}/secret`);
    if (raw.length < 32) throw new Error("too short");
    state.key = raw.subarray(0, 32);
  } catch {
    console.warn(JSON.stringify({ msg: "no usable key file, sessions end when the app restarts", file: `${state.env.configDir}/secret` }));
    state.key = randomBytes(32);
  }
  return state.key;
}

async function secureCookie(): Promise<boolean> {
  return (await headers()).get("x-forwarded-proto") === "https";
}

export async function startSession(credentials: Credentials): Promise<void> {
  const jar = await cookies();
  jar.set(COOKIE, sealSession(credentials, await sessionKey(), Date.now()), {
    httpOnly: true,
    secure: await secureCookie(),
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DAYS * 86_400,
  });
}

export async function endSession(): Promise<void> {
  (await cookies()).delete(COOKIE);
}

/** Who's signed in, or null. */
export async function signedIn(): Promise<Credentials | null> {
  const session = openSession((await cookies()).get(COOKIE)?.value, await sessionKey(), Date.now());
  return session === null ? null : { person: session.person, password: session.password };
}

/** Who's signed in, or off to the sign-in page. */
export async function requirePerson(): Promise<Credentials> {
  const credentials = await signedIn();
  if (credentials === null) redirect("/signin");
  return credentials;
}

/** Renews the cookie in the second half of its life (only where cookies may be set: actions and routes). */
export async function renewSession(): Promise<void> {
  const value = (await cookies()).get(COOKIE)?.value;
  const session = openSession(value, await sessionKey(), Date.now());
  if (session !== null && needsRenewal(session.expires, Date.now())) await startSession(session);
}

export async function accountsFor(person: string): Promise<readonly Account[]> {
  try {
    return accountsOf(await readFile(`${current().env.configDir}/accounts`, "utf8"), person);
  } catch {
    return [];
  }
}

/** Runs fn with the person's archive open, and closes it afterwards. */
export async function withArchive<T>(credentials: Credentials, fn: (archive: Archive) => Promise<T>): Promise<T> {
  const { imapHost, imapPort } = current().env;
  const archive = await Archive.open(imapHost, imapPort, credentials);
  try {
    return await fn(archive);
  } finally {
    await archive.close();
  }
}

/** Runs fn with a way to open the archive, which opens it on first use only and closes it afterwards. */
export async function withArchiveWhenNeeded<T>(credentials: Credentials, fn: (archive: () => Promise<Archive>) => Promise<T>): Promise<T> {
  const { imapHost, imapPort } = current().env;
  let opened: Promise<Archive> | null = null;
  const open = () => (opened ??= Archive.open(imapHost, imapPort, credentials));
  try {
    return await fn(open);
  } finally {
    const archive = await (opened as Promise<Archive> | null)?.catch(() => null);
    await archive?.close();
  }
}

function digest(credentials: Credentials): string {
  return createHash("sha256").update(`${credentials.person}\0${credentials.password}`).digest("hex");
}

/** The person's folders, from the archive at most every few minutes. */
export async function foldersFor(credentials: Credentials, archive: () => Promise<Archive>): Promise<readonly RawFolder[]> {
  const cache = current().folders;
  const key = digest(credentials);
  const known = cache.get(key);
  if (known !== undefined && Date.now() - known.at < FOLDERS_MS) return known.folders;
  const folders = await (await archive()).folders(hiddenWhenEmpty);
  for (const [stale, entry] of cache) if (Date.now() - entry.at >= FOLDERS_MS) cache.delete(stale);
  cache.set(key, { at: Date.now(), folders });
  return folders;
}

/** The people the person writes to, best first, for suggesting addresses (src/mail/contacts.ts). */
export async function contactsFor(credentials: Credentials): Promise<readonly Contact[]> {
  const cache = current().contacts;
  const key = digest(credentials);
  const known = cache.get(key);
  if (known !== undefined && (Date.now() - known.at < CONTACTS_MS || known.next !== null)) return known.contacts;
  const own = (await accountsFor(credentials.person)).map((account) => account.address);
  const next = withArchive(credentials, (archive) => archive.contactsSeen(own)).then((seen) => {
    const contacts = rankContacts(seen, own, Date.now());
    cache.set(key, { at: Date.now(), contacts, next: null });
    return contacts;
  });
  if (known === undefined) return await next;
  known.next = next;
  next.catch(() => (known.next = null));
  return known.contacts;
}
