import { describe, expect, it } from "vitest";
import { isTyping, nextRow, shortcutFor } from "./shortcuts";

describe("shortcuts", () => {
  it("leave fields being typed in alone", () => {
    expect(isTyping({ tagName: "textarea" })).toBe(true);
    expect(isTyping({ tagName: "INPUT" })).toBe(true);
    expect(isTyping({ tagName: "DIV", isContentEditable: true })).toBe(true);
    expect(isTyping({ tagName: "A" })).toBe(false);
    expect(isTyping(null)).toBe(false);
  });

  it("read g then a key as one shortcut", () => {
    expect(shortcutFor("a", "g")).toBe("g a");
    expect(shortcutFor("d", "g")).toBe("g d");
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
