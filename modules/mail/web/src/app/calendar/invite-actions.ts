"use server";

// Answering a calendar invitation from the email it came in: the answer goes to the organiser from the person's
// own address (as a calendar app's would, so their calendar records it), and the event goes on the person's
// calendar with the answer (the copy already there, from the Google sync or an earlier answer, else their own
// Calendar). The invitation is read again from the message itself, never taken from the page.

import { redirect } from "next/navigation";
import { replySubject, replyTo, withAnswer, type Answer } from "@/calendar/invites";
import { ArchiveUnavailable, parse } from "@/server/archive";
import { CalendarRefused, CalendarUnavailable, calendarEnabled, calendars, findByUid, putEvent } from "@/server/calendar";
import { inviteCard } from "@/server/invites";
import { liveMessage, LiveRefused, LiveUnavailable } from "@/server/live";
import { accountsFor, mailEnv, renewSession, requirePerson, withArchive } from "@/server/mail";
import { send, SendRefused } from "@/server/outgoing";

const ANSWERS = new Set<Answer>(["yes", "maybe", "no"]);
const VERB: Record<Answer, string> = { yes: "accepted", maybe: "tentatively accepted", no: "declined" };

function safeBack(value: FormDataEntryValue | null): string {
  const back = String(value ?? "");
  return back.startsWith("/") && !back.startsWith("//") ? back : "/calendar";
}

function withParam(back: string, key: string, value: string): string {
  const url = new URL(back, "http://app");
  url.searchParams.delete("answered");
  url.searchParams.delete("problem");
  url.searchParams.set(key, value);
  return `${url.pathname}${url.search}`;
}

/** Sends, turning a failure into what to tell the person (nothing was sent). */
async function sendOrSay(sending: () => Promise<string>): Promise<void> {
  try {
    await sending();
  } catch (error) {
    if (error instanceof SendRefused) throw new SendRefused("the answer wasn't sent: the computer refused it");
    throw new SendRefused("the answer couldn't be sent right now; nothing went out, try again in a minute");
  }
}

export async function answerInvite(form: FormData): Promise<void> {
  const credentials = await requirePerson();
  const answer = String(form.get("answer") ?? "") as Answer;
  const back = safeBack(form.get("back"));
  if (!ANSWERS.has(answer)) redirect(back);
  let problem: string | null = null;
  let sent = false;
  try {
    // The message, from where the page showed it: a live inbox, or the archive.
    let raw: Buffer;
    const account = String(form.get("account") ?? "");
    const id = String(form.get("id") ?? "");
    const folder = String(form.get("folder") ?? "");
    const uid = Number(form.get("uid"));
    if (account && /^\d{1,20}$/.test(id)) {
      raw = Buffer.from((await liveMessage(credentials, account, id)).raw, "base64");
    } else if (folder && Number.isSafeInteger(uid) && uid > 0) {
      raw = await withArchive(credentials, (archive) => archive.raw(folder, uid));
    } else {
      throw new CalendarRefused("there's no such message");
    }
    const view = await parse(raw, folder || account, 0, false, Date.now());
    const accounts = await accountsFor(credentials.person);
    const card = view.invite === null ? null : await inviteCard(credentials, accounts, view.invite);
    if (card === null || view.invite === null) throw new CalendarRefused("that message has no invitation");
    if (!card.canAnswer || card.address === null || card.invite.organizer === null) {
      throw new CalendarRefused("this invitation can't be answered from here (it isn't for an address you send from)");
    }
    const address = card.address;
    const organizer = card.invite.organizer;
    const inviteText = view.invite;
    const now = Date.now();
    const { smtpHost, smtpPort } = mailEnv();
    const name = credentials.person.charAt(0).toUpperCase() + credentials.person.slice(1);
    await sendOrSay(() => send(smtpHost, smtpPort, credentials.person, credentials.password, {
      from: address,
      to: [organizer.email],
      cc: [],
      bcc: [],
      subject: replySubject(answer, card.invite.title),
      text: `${name} has ${VERB[answer]} this invitation.\n`,
      inReplyTo: view.messageId,
      references: view.messageId ? [...view.references, view.messageId] : view.references,
      attachments: [],
      calendar: { method: "REPLY", content: replyTo(inviteText, address, answer, now) },
    }));
    sent = true;
    if (calendarEnabled()) {
      const writable = (await calendars(credentials)).filter((c) => !c.readOnly);
      const found = await findByUid(credentials, writable, card.invite.uid);
      if (found !== null) {
        await putEvent(credentials, found.calendar, found.file, withAnswer(found.ics, address, answer, now), found.etag);
      } else if (answer !== "no" && writable.some((c) => c.id === "calendar")) {
        const file = `${card.invite.uid.replace(/[^A-Za-z0-9@._-]/g, "-").slice(0, 120)}.ics`;
        await putEvent(credentials, "calendar", file, withAnswer(inviteText, address, answer, now), null);
      }
    }
  } catch (error) {
    if (error instanceof SendRefused) problem = error.message;
    else if (sent && (error instanceof CalendarRefused || error instanceof CalendarUnavailable)) {
      problem = `your answer went to the organiser, but it couldn't be put on your calendar (${error.message})`;
    } else if (error instanceof CalendarRefused || error instanceof CalendarUnavailable) problem = error.message;
    else if (error instanceof LiveUnavailable || error instanceof LiveRefused || error instanceof ArchiveUnavailable) problem = "the message can't be reached right now";
    else throw error;
  }
  await renewSession();
  redirect(problem === null ? withParam(back, "answered", answer) : withParam(back, "problem", problem));
}
