// What an invitation's card shows: the invitation, whom of the person's addresses it's for, whether they can
// answer from here, and the answer their calendar already holds.

import { sendingAddresses } from "@/mail/accounts";
import { answerIn, ownAttendee, readInvite, type Answer, type Invite } from "@/calendar/invites";
import type { Credentials } from "@/mail/session";
import type { Account } from "@/mail/types";
import { CalendarRefused, CalendarUnavailable, calendarEnabled, calendars, findByUid } from "./calendar";

export interface InviteCard {
  readonly invite: Invite;
  /** The person's address the invitation is for, or null when it names none of theirs. */
  readonly address: string | null;
  /** They can answer: it's for one of their addresses that sends from here, and there's an organiser to tell. */
  readonly canAnswer: boolean;
  /** Their answer as their calendar holds it (null: not answered, or no calendar here). */
  readonly answered: Answer | null;
  readonly onCalendar: boolean;
}

export async function inviteCard(credentials: Credentials, accounts: readonly Account[], ics: string): Promise<InviteCard | null> {
  const invite = readInvite(ics);
  if (invite === null || invite.method === "REPLY") return null;
  const address = ownAttendee(invite, accounts.map((a) => a.address))?.email ?? null;
  let answered: Answer | null = null;
  let onCalendar = false;
  if (calendarEnabled() && address !== null && invite.uid) {
    try {
      const found = await findByUid(credentials, (await calendars(credentials)).filter((c) => !c.readOnly), invite.uid);
      onCalendar = found !== null;
      answered = found === null ? null : answerIn(found.ics, address);
    } catch (error) {
      if (!(error instanceof CalendarUnavailable || error instanceof CalendarRefused)) throw error;
    }
  }
  return {
    invite,
    address,
    canAnswer: invite.method === "REQUEST" && address !== null && invite.organizer !== null && sendingAddresses(accounts).some((a) => a.toLowerCase() === address),
    answered,
    onCalendar,
  };
}
