import { describe, expect, it } from "vitest";
import { isTyping, neighbour, nextRow, shortcutFor } from "./shortcuts";

describe("shortcuts", () => {
  it("leave fields being typed in alone", () => {
    expect(isTyping({ tagName: "textarea" })).toBe(true);
    expect(isTyping({ tagName: "INPUT" })).toBe(true);
    expect(isTyping({ tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(isTyping({ tagName: "A" })).toBe(false);
    expect(isTyping({ tagName: "INPUT", type: "checkbox" })).toBe(false);
    expect(isTyping({ tagName: "INPUT", type: "search" })).toBe(true);
    expect(isTyping(null)).toBe(false);
  });

  it("read g then a key as one shortcut", () => {
    expect(shortcutFor("a", "g")).toBe("g a");
    expect(shortcutFor("d", "g")).toBe("g d");
    expect(shortcutFor("u", "g")).toBe("g u");
    expect(shortcutFor("x", "g")).toBeNull();
    expect(shortcutFor("a", null)).toBe("a");
    expect(shortcutFor("U", null)).toBe("U");
    expect(shortcutFor("ArrowDown", null)).toBeNull();
  });

  it("move through the list without leaving it", () => {
    expect(nextRow(-1, 5, "j")).toBe(0);
    expect(nextRow(-1, 5, "k")).toBe(0);
    expect(nextRow(2, 5, "j")).toBe(3);
    expect(nextRow(4, 5, "j")).toBe(4);
    expect(nextRow(0, 5, "k")).toBe(0);
    expect(nextRow(0, 0, "j")).toBe(-1);
  });
});

describe("neighbour", () => {
  const list = ["/c/Gmail/1", "/c/Work/2?from=account", "/c/Gmail/3"];
  it("goes down with j and up with k, from the list the message was opened from", () => {
    expect(neighbour(list, "/c/Work/2", "j")).toBe("/c/Gmail/3");
    expect(neighbour(list, "/c/Work/2", "k")).toBe("/c/Gmail/1");
  });
  it("stops at the ends and outside the list", () => {
    expect(neighbour(list, "/c/Gmail/3", "j")).toBeNull();
    expect(neighbour(list, "/c/Gmail/1", "k")).toBeNull();
    expect(neighbour(list, "/c/Gmail/9", "j")).toBeNull();
  });
});
