import { describe, expect, it } from "vitest";
import { accountsOf, sendingAddresses } from "./accounts";
import { arrangeFolders, hiddenWhenEmpty } from "./folders";
import { listDate } from "./format";
import { decodeModifiedUtf7, folderFromSegments, folderHref, fromRoundcubeLink, messageHref } from "./links";
import { parseSearch } from "./search";
import { needsRenewal, openSession, sealSession, validPerson } from "./session";
import { linkify, textBlocks } from "./text";

const LIST = "alex Gmail alex@example.com yes\nalex Work alex@work.example no\nsam Gmail sam@example.com yes\n";

describe("accounts", () => {
  it("gives a person only their own accounts", () => {
    const accounts = accountsOf(LIST, "alex");
    expect(accounts.map((a) => a.folder)).toEqual(["Gmail", "Work"]);
    expect(sendingAddresses(accounts)).toEqual(["alex@example.com"]);
    expect(accountsOf(LIST, "nobody")).toEqual([]);
  });
});

describe("arrangeFolders", () => {
  it("puts All mail first, accounts by address, Drafts last, and hides empty system folders", () => {
    const folders = arrangeFolders(
      [
        { path: "INBOX", specialUse: "\\Inbox", selectable: true, messages: 0 },
        { path: "Drafts", specialUse: "\\Drafts", selectable: true, messages: 0 },
        { path: "Trash", specialUse: "\\Trash", selectable: true, messages: 0 },
        { path: "Work", specialUse: null, selectable: true, messages: 1 },
        { path: "Work/Projects", specialUse: null, selectable: true, messages: 3 },
        { path: "Unified", specialUse: null, selectable: false, messages: null },
        { path: "Unified/All mail", specialUse: null, selectable: true, messages: 9 },
        { path: "Gmail", specialUse: null, selectable: true, messages: 8 },
      ],
      accountsOf(LIST, "alex"),
    );
    expect(folders.map((f) => [f.path, f.label, f.depth])).toEqual([
      ["Unified/All mail", "All mail", 0],
      ["Gmail", "alex@example.com", 0],
      ["Work", "alex@work.example", 0],
      ["Work/Projects", "Projects", 1],
      ["Drafts", "Drafts", 0],
    ]);
  });

  it("counts only the folders that hide when empty, never All mail or an account", () => {
    expect(hiddenWhenEmpty({ path: "INBOX", specialUse: null })).toBe(true);
    expect(hiddenWhenEmpty({ path: "Trash", specialUse: "\\Trash" })).toBe(true);
    expect(hiddenWhenEmpty({ path: "Unified/All mail", specialUse: null })).toBe(false);
    expect(hiddenWhenEmpty({ path: "Gmail", specialUse: null })).toBe(false);
    expect(hiddenWhenEmpty({ path: "Drafts", specialUse: "\\Drafts" })).toBe(false);
  });
});

describe("parseSearch", () => {
  it("reads words, fields, phrases and flags", () => {
    expect(parseSearch('lemon cake from:grandma subject:"sunday lunch" is:unread "two words" is:starred')).toEqual([
      { kind: "text", value: "lemon" },
      { kind: "text", value: "cake" },
      { kind: "from", value: "grandma" },
      { kind: "subject", value: "sunday lunch" },
      { kind: "unread" },
      { kind: "text", value: "two words" },
      { kind: "starred" },
    ]);
    expect(parseSearch("   ")).toEqual([]);
    expect(parseSearch("http://x.com")).toEqual([{ kind: "text", value: "http://x.com" }]);
  });
});

describe("sessions", () => {
  const key = Buffer.alloc(32, 7);
  it("opens what it sealed, until it expires", () => {
    const sealed = sealSession({ person: "alex", password: "p w" }, key, 1000);
    expect(openSession(sealed, key, 2000)).toMatchObject({ person: "alex", password: "p w" });
    expect(openSession(sealed, key, 1000 + 31 * 86_400_000)).toBeNull();
  });

  it("refuses another key, damage and nothing", () => {
    const sealed = sealSession({ person: "alex", password: "x" }, key, 0);
    expect(openSession(sealed, Buffer.alloc(32, 8), 1)).toBeNull();
    expect(openSession(sealed.slice(0, -2) + "AA", key, 1)).toBeNull();
    expect(openSession(undefined, key, 1)).toBeNull();
    expect(openSession("short", key, 1)).toBeNull();
  });

  it("renews in the second half", () => {
    expect(needsRenewal(30 * 86_400_000, 0)).toBe(false);
    expect(needsRenewal(14 * 86_400_000, 0)).toBe(true);
  });

  it("accepts archive names only", () => {
    expect(validPerson("alex")).toBe(true);
    expect(validPerson("alex*sync")).toBe(false);
    expect(validPerson("Alex")).toBe(false);
  });
});

describe("links", () => {
  it("round-trips folders through paths", () => {
    expect(folderHref("Unified/All mail", { q: "cake", page: 2 })).toBe("/mail/Unified/All%20mail?q=cake&page=2");
    expect(messageHref("Gmail", 12)).toBe("/read/12/Gmail");
    expect(folderFromSegments(["Unified", "All%20mail"])).toBe("Unified/All mail");
  });

  it("follows Roundcube's links, which Chat still gives", () => {
    const params = new URLSearchParams("_task=mail&_mbox=Unified%2FAll%20mail&_uid=124&_action=show");
    expect(fromRoundcubeLink(params)).toBe("/read/124/Unified/All%20mail");
    expect(fromRoundcubeLink(new URLSearchParams("_task=settings"))).toBeNull();
    expect(fromRoundcubeLink(new URLSearchParams("_task=mail&_action=compose&_to=a%40b.com&_subject=Hi+there&_cc="))).toBe("/write?to=a%40b.com&subject=Hi+there");
    expect(decodeModifiedUtf7("Entw&APw-rfe")).toBe("Entwürfe");
    expect(decodeModifiedUtf7("A&-B")).toBe("A&B");
  });
});

describe("text", () => {
  it("separates quoted lines", () => {
    expect(textBlocks("Yes!\n\n> are you\n> coming\nSee you")).toEqual([
      { quoted: false, text: "Yes!" },
      { quoted: true, text: "> are you\n> coming" },
      { quoted: false, text: "See you" },
    ]);
  });

  it("links web addresses without trailing punctuation", () => {
    expect(linkify("See https://x.com/a?b=1. Thanks")).toEqual([
      { link: false, text: "See " },
      { link: true, text: "https://x.com/a?b=1", href: "https://x.com/a?b=1" },
      { link: false, text: ". Thanks" },
    ]);
  });
});

describe("listDate", () => {
  const now = Date.UTC(2026, 11, 17, 20);
  it("is shorter for recent mail", () => {
    expect(listDate(now - 3_600_000, now, "UTC")).toBe("7:00 PM");
    expect(listDate(now - 2 * 86_400_000, now, "UTC")).toBe("Tue");
    expect(listDate(Date.UTC(2026, 1, 3), now, "UTC")).toBe("Feb 3");
    expect(listDate(Date.UTC(2024, 1, 3), now, "UTC")).toBe("Feb 3, 2024");
  });
});
