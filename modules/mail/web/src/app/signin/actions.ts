"use server";

import { redirect } from "next/navigation";
import { validPerson } from "@/mail/session";
import { ArchiveUnavailable, SignInRefused } from "@/server/archive";
import { endSession, startSession, withArchive } from "@/server/mail";

export interface SignInState {
  readonly error: string | null;
  readonly name: string;
}

export async function signIn(_previous: SignInState, form: FormData): Promise<SignInState> {
  const name = String(form.get("name") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  const next = String(form.get("next") ?? "");
  if (!validPerson(name) || password === "") {
    return { error: "That name and password didn't work. Check them and try again.", name };
  }
  try {
    await withArchive({ person: name, password }, async () => undefined);
  } catch (error) {
    if (error instanceof SignInRefused) return { error: "That name and password didn't work. Check them and try again.", name };
    if (error instanceof ArchiveUnavailable) return { error: "Your mail can't be reached right now. Try again in a minute.", name };
    throw error;
  }
  await startSession({ person: name, password });
  // Only paths inside the app, never another address.
  redirect(next.startsWith("/") && !next.startsWith("//") ? next : "/");
}

export async function signOut(): Promise<void> {
  await endSession();
  redirect("/signin");
}
