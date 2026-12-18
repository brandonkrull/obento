// The folder list: everything first, then each account, then Drafts. The archive's own INBOX, and the Sent,
// Junk and Trash folders Dovecot makes for every person, stay hidden while they're empty (they always are:
// the sync copies Gmail's All Mail, and nothing is ever moved or deleted here).

import type { Account, Folder, RawFolder } from "./types";

export const EVERYTHING = "Unified/All mail";
export const DRAFTS = "Drafts";
const HIDDEN_WHEN_EMPTY = new Set(["\\Inbox", "\\Sent", "\\Junk", "\\Trash"]);

/** Whether the folder is shown only when it holds mail, so it's the only kind worth counting. */
export function hiddenWhenEmpty(folder: Pick<RawFolder, "path" | "specialUse">): boolean {
  const special = folder.specialUse ?? (folder.path.toUpperCase() === "INBOX" ? "\\Inbox" : null);
  return special !== null && HIDDEN_WHEN_EMPTY.has(special);
}

function hidden(folder: RawFolder): boolean {
  if (!folder.selectable) return true;
  return hiddenWhenEmpty(folder) && !folder.messages;
}

function lastPart(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

function describe(folder: RawFolder, accounts: readonly Account[]): Folder {
  const depth = folder.path.split("/").length - 1;
  if (folder.path === EVERYTHING) return { path: folder.path, label: "All mail", kind: "everything", depth: 0 };
  if (folder.path === DRAFTS) return { path: folder.path, label: "Drafts", kind: "drafts", depth: 0 };
  const account = accounts.find((candidate) => candidate.folder === folder.path);
  if (account !== undefined) return { path: folder.path, label: account.address, kind: "account", depth: 0 };
  return { path: folder.path, label: lastPart(folder.path), kind: "other", depth };
}

const ORDER = { everything: 0, account: 1, other: 1, drafts: 2 } as const;

/** The folders to show, in order: All mail, the accounts (each with its own folders under it), Drafts. */
export function arrangeFolders(raw: readonly RawFolder[], accounts: readonly Account[]): readonly Folder[] {
  return raw
    .filter((folder) => !hidden(folder))
    .map((folder) => describe(folder, accounts))
    .sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || a.path.localeCompare(b.path));
}

/** The folder a message list is about, for the page's heading. */
export function folderLabel(path: string, folders: readonly Folder[]): string {
  return folders.find((folder) => folder.path === path)?.label ?? lastPart(path);
}
