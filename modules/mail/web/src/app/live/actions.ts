"use server";

// Changes in the person's real mailboxes (mail-live): archive, delete, spam, read, star and labels, for the
// conversations chosen in a list or the one being read. Then back to where they were.

import { redirect } from "next/navigation";
import { byAccount } from "@/mail/selection";
import type { LiveAction } from "@/mail/types";
import { liveAct, liveCheck, LiveRefused, LiveUnavailable } from "@/server/live";
import { renewSession, requirePerson } from "@/server/mail";

const ACTIONS = new Set<LiveAction>(["archive", "inbox", "trash", "spam", "read", "unread", "star", "unstar", "label", "unlabel"]);

const DONE: Partial<Record<LiveAction, string>> = {
  archive: "archived",
  trash: "deleted",
  spam: "spam",
  inbox: "inbox",
};

/** Only paths inside the app, never another address. */
function safeBack(value: FormDataEntryValue | null): string {
  const back = String(value ?? "");
  return back.startsWith("/") && !back.startsWith("//") ? back : "/inbox";
}

function withNotice(back: string, key: string, value: string): string {
  const url = new URL(back, "http://app");
  url.searchParams.delete("done");
  url.searchParams.delete("problem");
  url.searchParams.set(key, value);
  return `${url.pathname}${url.search}`;
}

export async function act(form: FormData): Promise<void> {
  const credentials = await requirePerson();
  const action = String(form.get("action") ?? "") as LiveAction;
  const label = String(form.get("label") ?? "").trim();
  const chosen = byAccount(form.getAll("chosen").map(String));
  // A conversation page sends where to go once it's done with (gone from the inbox, or left unread, as in
  // Gmail), and where to stay otherwise.
  const leaving = action === "archive" || action === "trash" || action === "spam" || action === "unread";
  const back = safeBack(leaving ? (form.get("afterwards") ?? form.get("back")) : form.get("back"));
  if (!ACTIONS.has(action) || chosen.size === 0) redirect(back);
  let changed = 0;
  let problem: string | null = null;
  for (const [account, ids] of chosen) {
    try {
      changed += await liveAct(credentials, account, ids, action, label);
    } catch (error) {
      if (error instanceof LiveRefused || error instanceof LiveUnavailable) {
        problem = error.message;
        break;
      }
      throw error;
    }
  }
  await renewSession();
  if (problem !== null) redirect(withNotice(safeBack(form.get("back")), "problem", problem));
  const done = DONE[action];
  redirect(done !== undefined && changed > 0 ? withNotice(back, "done", `${done}:${changed}`) : back);
}

/** Copies the person's accounts into the archive now (the inboxes are live already), then back to the page. */
export async function checkForMail(form: FormData): Promise<void> {
  const credentials = await requirePerson();
  const back = safeBack(form.get("back"));
  let notice: [string, string];
  try {
    notice = (await liveCheck(credentials)) ? ["done", "checked"] : ["problem", "This computer isn't set up to copy mail on request yet."];
  } catch (error) {
    if (!(error instanceof LiveRefused || error instanceof LiveUnavailable)) throw error;
    notice = ["problem", error.message];
  }
  await renewSession();
  redirect(withNotice(back, notice[0], notice[1]));
}

/** Marks a conversation read (MarkRead, once it's on screen). Quietly does nothing when it can't. */
export async function markRead(account: string, thread: string): Promise<void> {
  const credentials = await requirePerson();
  if (!/^\d{1,20}$/.test(thread) || account.length === 0 || account.length > 200) return;
  await liveAct(credentials, account, [thread], "read").catch(() => 0);
}
