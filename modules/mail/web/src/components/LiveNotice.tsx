// What just happened (archived, deleted…) or why it didn't, above a list or a conversation.

const DONE: Record<string, (n: number) => string> = {
  archived: (n) => (n === 1 ? "Archived. It's still in All mail." : `Archived ${n} messages. They're still in All mail.`),
  deleted: (n) => (n === 1 ? "Moved to the trash. A copy stays in All mail." : `Moved ${n} messages to the trash. Copies stay in All mail.`),
  spam: (n) => (n === 1 ? "Marked as spam. A copy stays in All mail." : `Marked ${n} messages as spam. Copies stay in All mail.`),
  inbox: () => "Moved back to the inbox.",
  checked: () => "Checked. New mail shows up in your inbox as it arrives, and here at home within a minute or so.",
};

export function LiveNotice({ done, problem }: { readonly done?: string; readonly problem?: string }) {
  if (problem) {
    return (
      <p role="alert" className="mb-4 rounded-xl bg-accent-soft px-4 py-2.5 text-sm text-attention">
        That didn&rsquo;t work: {problem}
      </p>
    );
  }
  if (!done) return null;
  const [kind = "", count = "1"] = done.split(":");
  const text = DONE[kind]?.(Number(count) || 1);
  if (text === undefined) return null;
  return (
    <p role="status" className="mb-4 rounded-xl bg-accent-soft px-4 py-2.5 text-sm">
      {text}
    </p>
  );
}
