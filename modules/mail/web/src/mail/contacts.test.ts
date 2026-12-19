import { describe, expect, it } from "vitest";
import { isMachine, rankContacts, suggest, typedAt, withChosen } from "./contacts";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 18);
const person = (address: string, name = "") => ({ address, name });

describe("rankContacts", () => {
  it("puts people written to before people who wrote, and leaves out machines and oneself", () => {
    const ranked = rankContacts(
      [
        { sent: false, at: NOW - DAY, people: [person("news@shop.example", "Shop")] },
        { sent: false, at: NOW - DAY, people: [person("news@shop.example", "Shop")] },
        { sent: true, at: NOW - 30 * DAY, people: [person("Grandma@Example.org", "Grandma"), person("alex@example.com")] },
        { sent: false, at: NOW - 2 * DAY, people: [person("no-reply@bank.example", "Bank")] },
        { sent: false, at: NOW - 3 * DAY, people: [person("coach@club.example", "Coach Kim")] },
      ],
      ["alex@example.com"],
      NOW,
    );
    expect(ranked.map((c) => c.address)).toEqual(["grandma@example.org", "news@shop.example", "coach@club.example"]);
    expect(ranked[0]?.name).toBe("Grandma");
  });

  it("keeps the latest name someone used", () => {
    const ranked = rankContacts(
      [
        { sent: true, at: NOW - 9 * DAY, people: [person("sam@example.net", "S")] },
        { sent: true, at: NOW - DAY, people: [person("sam@example.net", "Sam Lee")] },
        { sent: true, at: NOW, people: [person("sam@example.net", "sam@example.net")] },
      ],
      [],
      NOW,
    );
    expect(ranked).toEqual([{ name: "Sam Lee", address: "sam@example.net" }]);
  });

  it("knows machines from people", () => {
    expect(["noreply@x.com", "no-reply@x.com", "notifications@github.com", "mailer-daemon@x", "bounce-123@x"].every(isMachine)).toBe(true);
    expect(["nora@x.com", "info@school.example", "sam@example.net"].some(isMachine)).toBe(false);
  });
});

describe("typing addresses", () => {
  const contacts = [
    { name: "Grandma Krull", address: "grandma@example.org" },
    { name: "Sam Lee", address: "sam@example.net" },
    { name: "", address: "office@school.example" },
  ];

  it("finds what's being typed after the last comma", () => {
    expect(typedAt("sam@example.net, gr", 19)).toEqual({ start: 17, text: "gr" });
    expect(typedAt("", 0)).toEqual({ start: 0, text: "" });
  });

  it("suggests by any word of the name, the address or its domain, without those already there", () => {
    expect(suggest(contacts, "kr", "").map((c) => c.address)).toEqual(["grandma@example.org"]);
    expect(suggest(contacts, "school", "").map((c) => c.address)).toEqual(["office@school.example"]);
    expect(suggest(contacts, "s", "Sam Lee <sam@example.net>, s").map((c) => c.address)).toEqual(["office@school.example"]);
    expect(suggest(contacts, "", "")).toEqual([]);
  });

  it("puts the chosen one in place of the typing, ready for the next", () => {
    expect(withChosen("sam@example.net, gr", 19, "Grandma Krull <grandma@example.org>")).toEqual({
      value: "sam@example.net, Grandma Krull <grandma@example.org>, ",
      cursor: 54,
    });
    expect(withChosen("gr, sam@example.net", 2, "G <g@x.org>")).toEqual({ value: "G <g@x.org>, sam@example.net", cursor: 13 });
  });
});
