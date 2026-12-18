import { describe, expect, it } from "vitest";
import { inInbox, ownLabels } from "./labels";
import { byAccount, selectionKey } from "./selection";

describe("labels", () => {
  it("keeps only people's own labels", () => {
    expect(ownLabels(["\\Inbox", "\\Important", "Family", "[Gmail]/Sent Mail", "Receipts"])).toEqual(["Family", "Receipts"]);
  });

  it("knows when a conversation is still in the inbox", () => {
    expect(inInbox([["\\Sent"], ["\\Inbox", "Family"]])).toBe(true);
    expect(inInbox([["\\Sent"], ["Family"]])).toBe(false);
  });
});

describe("selection", () => {
  it("groups chosen conversations by account and drops anything malformed", () => {
    const keys = [selectionKey("Gmail", "17"), selectionKey("fuck.it", "4"), selectionKey("Gmail", "18"), "Gmail:1 OR 2", ":5", "../x:3"];
    expect([...byAccount(keys)]).toEqual([["Gmail", ["17", "18"]], ["fuck.it", ["4"]]]);
  });
});
