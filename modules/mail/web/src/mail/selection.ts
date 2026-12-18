// Conversations chosen in a list, as "<account>:<id>" (the list can mix accounts), grouped back by account for
// mail-live, which acts on one account at a time.

const ACCOUNT = /^[A-Za-z0-9._-]+$/;

export function selectionKey(account: string, id: string): string {
  return `${account}:${id}`;
}

export function byAccount(keys: readonly string[]): ReadonlyMap<string, readonly string[]> {
  const out = new Map<string, string[]>();
  for (const key of keys) {
    const colon = key.lastIndexOf(":");
    const account = key.slice(0, colon);
    const id = key.slice(colon + 1);
    if (colon <= 0 || !ACCOUNT.test(account) || !/^\d{1,20}$/.test(id)) continue;
    out.set(account, [...(out.get(account) ?? []), id]);
  }
  return out;
}
