import { describe, expect, it } from "vitest";
import { chooseFrom, formatAddress, parseAddressList, sameMessageId, startReply } from "./compose";
import type { Account, MessageView } from "./types";

const accounts: Account[] = [
  { folder: "Gmail", address: "alex@example.com", canSend: true },
  { folder: "Work", address: "alex@work.example", canSend: false },
  { folder: "Old", address: "alex@old.example", canSend: true },
];

function message(overrides: Partial<MessageView>): MessageView {
  return {
    uid: 1, folder: "Gmail", messageId: "<m1@x>", references: ["<m0@x>"],
    from: { name: "Grandma", address: "grandma@example.org" },
    to: [{ name: "", address: "alex@old.example" }, { name: "Sam", address: "sam@example.com" }],
    cc: [{ name: "", address: "ALEX@example.com" }, { name: "Kim", address: "kim@example.com" }],
    replyTo: [], subject: "Sunday lunch", date: Date.UTC(2026, 11, 13, 18), flagged: false,
    text: "Are you coming?\n> earlier", html: null, inline: [], attachments: [], invite: null,
    ...overrides,
  };
}

describe("startReply", () => {
  it("replies to the sender from the address it came to, in the same conversation", () => {
    const draft = startReply(message({}), "reply", accounts);
    expect(draft.from).toBe("alex@old.example");
    expect(draft.to).toBe("Grandma <grandma@example.org>");
    expect(draft.cc).toBe("");
    expect(draft.subject).toBe("Re: Sunday lunch");
    expect(draft.inReplyTo).toBe("<m1@x>");
    expect(draft.references).toEqual(["<m0@x>", "<m1@x>"]);
    expect(draft.body).toContain("Grandma <grandma@example.org> wrote:\n> Are you coming?\n>> earlier");
  });

  it("replies to everyone except the person's own addresses", () => {
    const draft = startReply(message({}), "all", accounts);
    expect(draft.to).toBe("Grandma <grandma@example.org>");
    expect(draft.cc).toBe("Sam <sam@example.com>, Kim <kim@example.com>");
  });

  it("follows Reply-To", () => {
    const draft = startReply(message({ replyTo: [{ name: "", address: "list@example.org" }] }), "reply", accounts);
    expect(draft.to).toBe("list@example.org");
  });

  it("answers its own sent mail to the same people", () => {
    const draft = startReply(message({ from: { name: "Alex", address: "alex@example.com" }, to: [{ name: "Sam", address: "sam@example.com" }], cc: [] }), "reply", accounts);
    expect(draft.to).toBe("Sam <sam@example.com>");
  });

  it("forwards with the original's headers and no recipients", () => {
    const draft = startReply(message({ subject: "Re: Sunday lunch" }), "forward", accounts);
    expect(draft.subject).toBe("Fwd: Re: Sunday lunch");
    expect(draft.to).toBe("");
    expect(draft.inReplyTo).toBeNull();
    expect(draft.body).toContain("---------- Forwarded message ----------\nFrom: Grandma <grandma@example.org>");
  });

  it("doesn't add a second Re:", () => {
    expect(startReply(message({ subject: "RE: lunch" }), "reply", accounts).subject).toBe("RE: lunch");
  });
});

describe("chooseFrom", () => {
  it("never picks an address that can't send", () => {
    expect(chooseFrom({ to: [{ name: "", address: "alex@work.example" }], cc: [], from: null }, accounts)).toBe("alex@example.com");
  });
});

describe("addresses", () => {
  it("quotes names that need it", () => {
    expect(formatAddress({ name: "Doe, Jane", address: "j@x.com" })).toBe('"Doe, Jane" <j@x.com>');
    expect(formatAddress({ name: "", address: "j@x.com" })).toBe("j@x.com");
  });

  it("reads typed lists and refuses what isn't an address", () => {
    expect(parseAddressList('"Doe, Jane" <j@x.com>; sam@example.com,')).toEqual(['"Doe, Jane" <j@x.com>', "sam@example.com"]);
    expect(parseAddressList("")).toEqual([]);
    expect(parseAddressList("grandma")).toBeNull();
  });
});

describe("sameMessageId", () => {
  it("matches a Message-ID with or without its angle brackets", () => {
    expect(sameMessageId("<a1@x>", "a1@x")).toBe(true);
    expect(sameMessageId("<a1@x>", "<a2@x>")).toBe(false);
    expect(sameMessageId(null, "")).toBe(false);
  });
});
