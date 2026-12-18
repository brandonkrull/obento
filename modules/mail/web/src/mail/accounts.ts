// Which accounts are whose: the list install.sh writes from mail-accounts, one "<person> <folder> <address>
// <yes|no>" per line (no passwords). A person sees only their own lines.

import type { Account } from "./types";

export function accountsOf(list: string, person: string): readonly Account[] {
  const accounts: Account[] = [];
  for (const line of list.split("\n")) {
    const [owner, folder, address, send] = line.trim().split(/\s+/);
    if (owner !== person || folder === undefined || address === undefined) continue;
    accounts.push({ folder, address, canSend: send === "yes" });
  }
  return accounts;
}

/** The addresses a person may send from, in the list's order. */
export function sendingAddresses(accounts: readonly Account[]): readonly string[] {
  return accounts.filter((account) => account.canSend).map((account) => account.address);
}

/** Whether an address is one of the person's own (any account, sending or not), ignoring case. */
export function isOwnAddress(accounts: readonly Account[], address: string): boolean {
  const wanted = address.trim().toLowerCase();
  return accounts.some((account) => account.address.toLowerCase() === wanted);
}
