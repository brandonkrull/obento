// Keyboard shortcuts, as in Gmail: one key (or g then a key) when no field has the cursor. Pages mark what a key
// does with data-shortcut="<key>" on a link or button; the list's rows carry data-row for j and k.

export interface Shortcut {
  readonly keys: string;
  readonly what: string;
}

export const SHORTCUTS: readonly { readonly group: string; readonly list: readonly Shortcut[] }[] = [
  {
    group: "Anywhere",
    list: [
      { keys: "c", what: "Write a message" },
      { keys: "/", what: "Search" },
      { keys: "g then i", what: "Go to all inboxes" },
      { keys: "g then k", what: "Go to the calendar" },
      { keys: "g then a", what: "Go to All mail" },
      { keys: "g then d", what: "Go to Drafts" },
      { keys: "?", what: "Show these shortcuts" },
    ],
  },
  {
    group: "In a list",
    list: [
      { keys: "j / k", what: "Next / previous message" },
      { keys: "o or Enter", what: "Open it" },
      { keys: "x", what: "Choose it (inbox)" },
      { keys: "n / p", what: "Older / newer page" },
    ],
  },
  {
    group: "Reading a message",
    list: [
      { keys: "r", what: "Reply" },
      { keys: "a", what: "Reply all (or reply, with no one else on it)" },
      { keys: "f", what: "Forward" },
      { keys: "s", what: "Star or unstar" },
      { keys: "Shift U", what: "Mark unread" },
      { keys: "u or g then u", what: "Back to the list (same page and search)" },
      { keys: "j / k", what: "Next / previous in the list" },
    ],
  },
  {
    group: "Inbox (chosen, or the one you're on)",
    list: [
      { keys: "e", what: "Archive" },
      { keys: "#", what: "Delete" },
      { keys: "Shift I", what: "Mark read" },
      { keys: "Shift U", what: "Mark unread" },
      { keys: "!", what: "Report spam" },
    ],
  },
  {
    group: "Writing",
    list: [{ keys: "⌘ Enter or Ctrl Enter", what: "Send" }],
  },
];

/** Whether a key press belongs to a field being typed in, so it isn't a shortcut. */
export function isTyping(target: { readonly tagName?: string; readonly isContentEditable?: boolean; readonly type?: string } | null): boolean {
  if (target === null) return false;
  const tag = (target.tagName ?? "").toUpperCase();
  // A choose box or a button takes no typing: shortcuts still work with one focused.
  if (tag === "INPUT" && NOT_TYPED.has((target.type ?? "").toLowerCase())) return false;
  return target.isContentEditable === true || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

const NOT_TYPED = new Set(["checkbox", "radio", "button", "submit", "reset"]);

/** The shortcut a key press names, "g a" style for the two-key ones, or null. */
export function shortcutFor(key: string, previous: string | null): string | null {
  if (previous === "g") return ["a", "d", "i", "k", "u"].includes(key) ? `g ${key}` : null;
  if (key === "U") return "U";
  if (key.length !== 1 && key !== "Enter") return null;
  return key;
}

/** Shortcuts that act on chosen conversations: with none chosen, they act on the focused one. */
export const ON_CHOSEN = new Set(["e", "#", "I", "U", "!"]);

/** Where j (next, older) or k (previous, newer) goes from an open message, in the list it was opened from
 * (its links' paths, top to bottom); null at either end or when it isn't in that list. */
export function neighbour(list: readonly string[], current: string, key: "j" | "k"): string | null {
  const here = list.findIndex((href) => href.split("?")[0] === current);
  if (here < 0) return null;
  return list[key === "j" ? here + 1 : here - 1] ?? null;
}

/** The row to move to: j down, k up, staying inside the list; from nowhere, j and k start at the top. */
export function nextRow(current: number, count: number, key: "j" | "k"): number {
  if (count === 0) return -1;
  if (current < 0) return 0;
  return key === "j" ? Math.min(count - 1, current + 1) : Math.max(0, current - 1);
}
