// Who is signed in, carried in a cookie the browser can't read or change: the person's archive name and
// password, sealed with AES-256-GCM under the app's own key (a file install.sh makes). The password is needed
// for every request, as the archive and mail-send check it themselves. A session lasts SESSION_DAYS from the
// last time it was renewed.

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export const SESSION_DAYS = 30;
const DAY = 86_400_000;

export interface Credentials {
  readonly person: string;
  readonly password: string;
}

interface Sealed extends Credentials {
  readonly expires: number;
}

export function sealSession(credentials: Credentials, key: Buffer, now: number): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const body: Sealed = { ...credentials, expires: now + SESSION_DAYS * DAY };
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(body), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
}

/** The credentials in a cookie, or null when it's missing, damaged, from another key or expired. */
export function openSession(value: string | undefined, key: Buffer, now: number): (Credentials & { readonly expires: number }) | null {
  if (!value) return null;
  try {
    const raw = Buffer.from(value, "base64url");
    if (raw.length < 29) return null;
    const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    const body = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8")) as Partial<Sealed>;
    if (typeof body.person !== "string" || typeof body.password !== "string" || typeof body.expires !== "number") return null;
    if (body.expires <= now) return null;
    return { person: body.person, password: body.password, expires: body.expires };
  } catch {
    return null;
  }
}

/** Renew when less than half the time is left, so people who use it stay signed in. */
export function needsRenewal(expires: number, now: number): boolean {
  return expires - now < (SESSION_DAYS * DAY) / 2;
}

/** Archive names as 'obento setup mail' allows them. */
export function validPerson(person: string): boolean {
  return /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(person);
}
