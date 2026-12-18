// Sends a change in the live mailboxes to /live/change (archive, read, ...) and answers what came of it.

import type { Changed } from "@/mail/types";

const UNREACHABLE = "The mail app couldn't be reached. Check the connection and try again.";

export async function sendChange(form: FormData): Promise<Changed> {
  try {
    const response = await fetch("/live/change", { method: "POST", body: form });
    const answer = (await response.json().catch(() => null)) as Changed | null;
    if (answer !== null && (answer.problem !== null || response.ok)) return answer;
    return { done: null, problem: UNREACHABLE };
  } catch {
    return { done: null, problem: UNREACHABLE };
  }
}

/** One conversation, for a change made without a form (marking it read once it's on screen). */
export function changeOf(action: string, chosen: string): FormData {
  const form = new FormData();
  form.set("action", action);
  form.set("chosen", chosen);
  return form;
}
