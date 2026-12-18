// Gmail's labels as people see them: their own labels, not Gmail's system ones (\Inbox, \Important, \Sent…),
// which the app shows in other ways or not at all.

export function ownLabels(labels: readonly string[]): readonly string[] {
  return labels.filter((label) => !label.startsWith("\\") && !label.startsWith("[Gmail]") && label !== "INBOX");
}

/** Whether a conversation is still in the inbox, from its messages' labels. */
export function inInbox(labels: readonly (readonly string[])[]): boolean {
  return labels.some((list) => list.includes("\\Inbox"));
}
