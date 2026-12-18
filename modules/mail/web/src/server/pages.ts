// What every signed-in page needs: who's signed in, their accounts and folders, and the archive (opened only
// when the page asks for it), with the archive's answers turned into what the page should do (sign in again,
// not found, can't be reached).

import { notFound, redirect } from "next/navigation";
import { arrangeFolders } from "@/mail/folders";
import type { Credentials } from "@/mail/session";
import type { Account, Folder } from "@/mail/types";
import { ArchiveUnavailable, NotFound, SignInRefused, type Archive } from "./archive";
import { accountsFor, foldersFor, requirePerson, withArchiveWhenNeeded } from "./mail";

export interface PageContext {
  readonly credentials: Credentials;
  readonly accounts: readonly Account[];
  readonly folders: readonly Folder[];
  /** Opens the person's archive (once; the inbox pages, which ask mail-live instead, usually don't). */
  readonly archive: () => Promise<Archive>;
}

export type Loaded<T> = { readonly ok: true; readonly value: T } | { readonly ok: false };

/** Runs fn for the signed-in person; { ok: false } when the archive can't be reached (the page says so). */
export async function forPerson<T>(fn: (context: PageContext) => Promise<T>): Promise<Loaded<T>> {
  const credentials = await requirePerson();
  const accounts = await accountsFor(credentials.person);
  let outcome: "refused" | "missing" | "unavailable" | null = null;
  let value: T | undefined;
  try {
    value = await withArchiveWhenNeeded(credentials, async (archive) => {
      const folders = arrangeFolders(await foldersFor(credentials, archive), accounts);
      return fn({ credentials, accounts, folders, archive });
    });
  } catch (error) {
    if (error instanceof SignInRefused) outcome = "refused";
    else if (error instanceof NotFound) outcome = "missing";
    else if (error instanceof ArchiveUnavailable) outcome = "unavailable";
    else throw error;
  }
  if (outcome === "refused") redirect("/signin?expired=1");
  if (outcome === "missing") notFound();
  if (outcome === "unavailable") {
    console.warn(JSON.stringify({ msg: "archive unavailable", person: credentials.person }));
    return { ok: false };
  }
  return { ok: true, value: value as T };
}
