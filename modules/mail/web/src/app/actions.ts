"use server";

// What people change from the message page: starring (the archive's own flag; Gmail's stays as it was) and
// throwing a draft away. Writing mail is in app/write/actions.ts.

import { redirect } from "next/navigation";
import { DRAFTS } from "@/mail/folders";
import { folderHref, messageHref } from "@/mail/links";
import { renewSession, requirePerson, withArchive } from "@/server/mail";

function uidOf(form: FormData): number {
  const uid = Number(form.get("uid"));
  if (!Number.isSafeInteger(uid) || uid <= 0) throw new Error("bad uid");
  return uid;
}

export async function setStar(form: FormData): Promise<void> {
  const credentials = await requirePerson();
  const folder = String(form.get("folder") ?? "");
  const uid = uidOf(form);
  await withArchive(credentials, (archive) => archive.setFlag(folder, uid, "\\Flagged", form.get("on") === "1"));
  await renewSession();
  redirect(messageHref(folder, uid));
}

export async function markUnread(form: FormData): Promise<void> {
  const credentials = await requirePerson();
  const folder = String(form.get("folder") ?? "");
  const uid = uidOf(form);
  await withArchive(credentials, (archive) => archive.setFlag(folder, uid, "\\Seen", false));
  redirect(folderHref(folder));
}

export async function discardDraft(form: FormData): Promise<void> {
  const credentials = await requirePerson();
  const uid = uidOf(form);
  await withArchive(credentials, (archive) => archive.deleteDraft(uid));
  redirect(folderHref(DRAFTS));
}
