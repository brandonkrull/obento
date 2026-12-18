// A change in the person's real mailboxes (mail-live) for the conversations a form chose: archive, delete,
// spam, read, star and labels. Used by the act action (a form sent without scripts) and the /live/change route
// (the page's own requests, which don't hold up moving between pages the way an action does).

import { byAccount } from "@/mail/selection";
import type { Changed, LiveAction } from "@/mail/types";
import type { Credentials } from "@/mail/session";
import { liveAct, LiveRefused, LiveUnavailable } from "./live";

const ACTIONS = new Set<LiveAction>(["archive", "inbox", "trash", "spam", "read", "unread", "star", "unstar", "label", "unlabel"]);

const DONE: Partial<Record<LiveAction, string>> = {
  archive: "archived",
  trash: "deleted",
  spam: "spam",
  inbox: "inbox",
};

export async function applyChange(credentials: Credentials, form: FormData): Promise<Changed> {
  const action = String(form.get("action") ?? "") as LiveAction;
  const label = String(form.get("label") ?? "").trim();
  const chosen = byAccount(form.getAll("chosen").map(String));
  if (!ACTIONS.has(action) || chosen.size === 0) return { done: null, problem: null };
  let changed = 0;
  for (const [account, ids] of chosen) {
    try {
      changed += await liveAct(credentials, account, ids, action, label);
    } catch (error) {
      if (error instanceof LiveRefused || error instanceof LiveUnavailable) return { done: null, problem: error.message };
      throw error;
    }
  }
  const done = DONE[action];
  return { done: done !== undefined && changed > 0 ? `${done}:${changed}` : null, problem: null };
}
