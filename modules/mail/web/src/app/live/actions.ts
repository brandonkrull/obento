"use server";

// Changes in the person's real mailboxes (mail-live): archive, delete, spam, read, star and labels, for the
// conversations chosen in a list or the one being read, then back to where they were. This is for forms sent
// without the page's scripts; with them, the page sends the change to /live/change itself (src/components/change.ts).

import { redirect } from "next/navigation";
import { withNotice } from "@/mail/notice";
import { applyChange } from "@/server/change";
import { liveCheck, LiveRefused, LiveUnavailable } from "@/server/live";
import { renewSession, requirePerson } from "@/server/mail";

/** Only paths inside the app, never another address. */
function safeBack(value: FormDataEntryValue | null): string {
  const back = String(value ?? "");
  return back.startsWith("/") && !back.startsWith("//") ? back : "/inbox";
}

export async function act(form: FormData): Promise<void> {
  const credentials = await requirePerson();
  const action = String(form.get("action") ?? "");
  // A conversation page sends where to go once it's done with (gone from the inbox, or left unread, as in
  // Gmail), and where to stay otherwise.
  const leaving = action === "archive" || action === "trash" || action === "spam" || action === "unread";
  const back = safeBack(leaving ? (form.get("afterwards") ?? form.get("back")) : form.get("back"));
  const { done, problem } = await applyChange(credentials, form);
  await renewSession();
  if (problem !== null) redirect(withNotice(safeBack(form.get("back")), "problem", problem));
  redirect(done !== null ? withNotice(back, "done", done) : back);
}

/** Copies the person's accounts into the archive now (the inboxes are live already), then back to the page. */
export async function checkForMail(form: FormData): Promise<void> {
  const credentials = await requirePerson();
  const back = safeBack(form.get("back"));
  let notice: ["done" | "problem", string];
  try {
    notice = (await liveCheck(credentials)) ? ["done", "checked"] : ["problem", "This computer isn't set up to copy mail on request yet."];
  } catch (error) {
    if (!(error instanceof LiveRefused || error instanceof LiveUnavailable)) throw error;
    notice = ["problem", error.message];
  }
  await renewSession();
  redirect(withNotice(back, notice[0], notice[1]));
}
