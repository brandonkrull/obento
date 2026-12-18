// The note a page shows after a change ("Archived 1", or why it couldn't be done), carried in its address.

export function withNotice(back: string, key: "done" | "problem", value: string): string {
  const url = new URL(back, "http://app");
  url.searchParams.delete("done");
  url.searchParams.delete("problem");
  url.searchParams.set(key, value);
  return `${url.pathname}${url.search}`;
}
