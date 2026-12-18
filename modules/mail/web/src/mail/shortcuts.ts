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
      { keys: "g then i", what: "Go to the inbox" },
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
      { keys: "a", what: "Reply all" },
      { keys: "f", what: "Forward" },
      { keys: "s", what: "Star or unstar" },
      { keys: "Shift U", what: "Mark unread" },
      { keys: "u", what: "Back to the list" },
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
export function isTyping(target: { readonly tagName?: string; readonly isContentEditable?: boolean } | null): boolean {
  if (target === null) return false;
  const tag = (target.tagName ?? "").toUpperCase();
  return target.isContentEditable === true || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

/** The shortcut a key press names, "g a" style for the two-key ones, or null. */
export function shortcutFor(key: string, previous: string | null): string | null {
  if (previous === "g") return ["a", "d", "i"].includes(key) ? `g ${key}` : null;
  if (key === "U") return "U";
  if (key.length !== 1 && key !== "Enter") return null;
  return key;
}

/** Shortcuts that act on chosen conversations: with none chosen, they act on the focused one. */
export const ON_CHOSEN = new Set(["e", "#", "I", "U", "!"]);

/** The row to move to: j down, k up, staying inside the list; from nowhere, j and k start at the top. */
export function nextRow(current: number, count: number, key: "j" | "k"): number {
  if (count === 0) return -1;
  if (current < 0) return 0;
  return key === "j" ? Math.min(count - 1, current + 1) : Math.max(0, current - 1);
}
