// A calendar invitation in a message: what, when, where and who asks, and Yes / Maybe / No, which answers the
// organiser from the person's own address and puts it on their calendar (src/app/calendar/invite-actions.ts).

import { CalendarDays } from "lucide-react";
import { answerInvite } from "@/app/calendar/invite-actions";
import type { Answer } from "@/calendar/invites";
import type { InviteCard } from "@/server/invites";

export type InviteSource = { readonly account: string; readonly id: string } | { readonly folder: string; readonly uid: number };

interface Props {
  readonly card: InviteCard;
  readonly source: InviteSource;
  /** This page's address, to come back to. */
  readonly back: string;
  /** What the page was just told (?answered=yes, ?problem=…). */
  readonly answered?: string;
  readonly problem?: string;
  readonly timeZone: string | undefined;
}

const SAID: Record<Answer, string> = {
  yes: "You said yes.",
  maybe: "You said maybe.",
  no: "You said no.",
};

function when(card: InviteCard, timeZone: string): string {
  const { start, end, allDay } = card.invite.when;
  const day = (at: number, zone: string) => new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(at);
  if (allDay) {
    const last = end - 86_400_000;
    return last > start ? `${day(start, "UTC")} to ${day(last, "UTC")}` : `${day(start, "UTC")}, all day`;
  }
  const time = (at: number) => new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(at);
  const sameDay = day(start, timeZone) === day(end, timeZone);
  return sameDay ? `${day(start, timeZone)}, ${time(start).replace(/ [A-Z]{2,5}$/, "")}–${time(end)}` : `${day(start, timeZone)} ${time(start)} to ${day(end, timeZone)} ${time(end)}`;
}

const button = "rounded-full border border-line bg-card px-4 py-1.5 text-sm hover:bg-card-hover aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:font-medium";

export function Invite({ card, source, back, answered, problem, timeZone }: Props) {
  const { invite } = card;
  const current = (["yes", "maybe", "no"] as const).find((a) => a === answered) ?? card.answered;
  const others = invite.attendees.filter((a) => a.email !== card.address && a.email !== invite.organizer?.email).length;
  const from = invite.organizer ? invite.organizer.name || invite.organizer.email : null;
  return (
    <section aria-label="Invitation" className="flex flex-col gap-3 rounded-xl border border-line bg-paper px-4 py-3">
      <div className="flex items-start gap-3">
        <CalendarDays className="mt-0.5 size-5 shrink-0 text-accent" aria-hidden="true" />
        <div className="min-w-0 text-sm">
          <p className="font-medium">{invite.method === "CANCEL" ? `Cancelled: ${invite.title}` : invite.title}</p>
          {invite.method !== "CANCEL" || invite.when.start > 0 ? <p>{when(card, timeZone ?? "UTC")}</p> : null}
          {invite.location ? <p className="text-ink-soft">{invite.location}</p> : null}
          {from ? <p className="text-ink-soft">From {from}{others > 0 ? `, with ${others} ${others === 1 ? "other" : "others"}` : ""}</p> : null}
        </div>
      </div>
      {problem ? <p role="alert" className="text-sm text-attention">That didn&rsquo;t work: {problem}</p> : null}
      {invite.method === "CANCEL" ? (
        <p className="text-sm text-ink-soft">
          This event was cancelled.{card.onCalendar ? " It's still on your calendar; open it there to delete it." : ""}
        </p>
      ) : card.canAnswer ? (
        <form action={answerInvite} className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="back" value={back} />
          {"account" in source ? (
            <>
              <input type="hidden" name="account" value={source.account} />
              <input type="hidden" name="id" value={source.id} />
            </>
          ) : (
            <>
              <input type="hidden" name="folder" value={source.folder} />
              <input type="hidden" name="uid" value={source.uid} />
            </>
          )}
          <span className="mr-1 text-sm">Going?</span>
          <button type="submit" name="answer" value="yes" aria-pressed={current === "yes"} className={button}>Yes</button>
          <button type="submit" name="answer" value="maybe" aria-pressed={current === "maybe"} className={button}>Maybe</button>
          <button type="submit" name="answer" value="no" aria-pressed={current === "no"} className={button}>No</button>
          {current ? <span role="status" className="text-sm text-ink-soft">{SAID[current]}{answered && current !== "no" ? " It's on your calendar." : ""}</span> : null}
        </form>
      ) : (
        <p className="text-sm text-ink-soft">
          {card.address === null
            ? "This invitation isn't addressed to one of your addresses, so it can't be answered here."
            : `Answer it from ${card.address}'s own mail app: that address can't send from here.`}
        </p>
      )}
    </section>
  );
}
