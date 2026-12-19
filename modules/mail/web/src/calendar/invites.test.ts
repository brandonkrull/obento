import { describe, expect, it } from "vitest";
import { answerIn, ownAttendee, readInvite, replySubject, replyTo, withAnswer } from "./invites";

// As Google sends one.
const INVITE = [
  "BEGIN:VCALENDAR", "PRODID:-//Google Inc//Google Calendar 70.9054//EN", "VERSION:2.0", "METHOD:REQUEST",
  "BEGIN:VEVENT", "DTSTART:20261228T180000Z", "DTEND:20261228T190000Z", "DTSTAMP:20261219T010000Z",
  "ORGANIZER;CN=Sam Lee:mailto:sam@example.net", "UID:inv1@google.com",
  "ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE;CN=alex@example.com:mailto:alex@example.com",
  "ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;RSVP=TRUE;CN=Sam Lee:mailto:sam@example.net",
  "SEQUENCE:2", "STATUS:CONFIRMED", "SUMMARY:Lunch to plan the trip", "LOCATION:Cafe Luna", "END:VEVENT", "END:VCALENDAR", "",
].join("\r\n");

describe("invitations", () => {
  it("reads what the invitation says and whom it's for", () => {
    const invite = readInvite(INVITE);
    expect(invite).toMatchObject({ method: "REQUEST", uid: "inv1@google.com", title: "Lunch to plan the trip", location: "Cafe Luna", organizer: { name: "Sam Lee", email: "sam@example.net" } });
    expect(invite?.when.start).toBe(Date.parse("2026-12-28T18:00Z"));
    expect(ownAttendee(invite!, ["Alex@Example.com"])).toEqual({ name: "", email: "alex@example.com", partstat: "NEEDS-ACTION" });
    expect(ownAttendee(invite!, ["other@example.org"])).toBeNull();
    expect(readInvite("not a calendar")).toBeNull();
  });

  it("replies with only this attendee and the event's identity", () => {
    const reply = replyTo(INVITE, "alex@example.com", "yes", Date.parse("2026-12-19T02:00Z"));
    expect(reply).toContain("METHOD:REPLY");
    expect(reply).toContain("UID:inv1@google.com");
    expect(reply).toContain("SEQUENCE:2");
    expect(reply).toMatch(/ATTENDEE;PARTSTAT=ACCEPTED:mailto:alex@example.com/);
    expect(reply).not.toContain("sam@example.net;"); // Sam is the organiser, not an attendee of the reply
    expect(reply.match(/ATTENDEE/g)).toHaveLength(1);
    expect(replySubject("maybe", "Lunch")).toBe("Tentatively accepted: Lunch");
  });

  it("puts the answer into the event on the calendar", () => {
    const copy = withAnswer(INVITE, "alex@example.com", "maybe", 0);
    expect(copy).not.toContain("METHOD:");
    expect(answerIn(copy, "alex@example.com")).toBe("maybe");
    expect(answerIn(INVITE, "alex@example.com")).toBeNull();
    expect(answerIn(withAnswer(copy, "alex@example.com", "no", 0), "alex@example.com")).toBe("no");
    expect(answerIn(withAnswer(INVITE, "new@example.com", "yes", 0), "new@example.com")).toBe("yes");
  });
});
