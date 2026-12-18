// Composition: the one place that connects the app's rules (src/mail) to this computer: its settings, its files,
// the archive and mail-send. Pages, actions and routes use these; nothing else constructs them.

import { readFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { accountsOf } from "@/mail/accounts";
import { needsRenewal, openSession, sealSession, SESSION_DAYS, type Credentials } from "@/mail/session";
import type { Account } from "@/mail/types";
import { Archive } from "./archive";
import { readEnv, type MailEnv } from "./env";

const COOKIE = "obento_mail";

interface Shared {
  env: MailEnv;
  key: Buffer | null;
}

const KEY = Symbol.for("obento.mail");
const shared = globalThis as typeof globalThis & { [KEY]?: Shared };

function current(): Shared {
  shared[KEY] ??= { env: readEnv(), key: null };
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
