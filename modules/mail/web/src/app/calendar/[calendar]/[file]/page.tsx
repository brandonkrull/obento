import { ArrowLeft, Trash2 } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { removeEvent } from "@/app/calendar/actions";
import { EventForm } from "@/components/EventForm";
import { Shell } from "@/components/Shell";
import { Unavailable } from "@/components/Unavailable";
import { dayLabel, todayIn } from "@/calendar/days";
import { fieldsOf } from "@/calendar/events";
import { CalendarRefused, CalendarUnavailable, calendarEnabled, calendars, eventFile, safeName } from "@/server/calendar";
import { mailEnv } from "@/server/mail";
import { forPerson } from "@/server/pages";

export const dynamic = "force-dynamic";

interface Props {
  readonly params: Promise<{ calendar: string; file: string }>;
}

export default async function EventPage({ params }: Props) {
  if (!calendarEnabled()) notFound();
  const raw = await params;
  const calendar = safeName(decodeURIComponent(raw.calendar));
  const file = safeName(decodeURIComponent(raw.file));
  if (calendar === null || file === null) notFound();
  const timeZone = mailEnv().timeZone ?? "UTC";
  const loaded = await forPerson(async ({ credentials, accounts, folders }) => {
    try {
      const [all, found] = await Promise.all([calendars(credentials), eventFile(credentials, calendar, file)]);
      return { person: credentials.person, accounts, folders, all, found, failed: null };
    } catch (error) {
      if (!(error instanceof CalendarUnavailable || error instanceof CalendarRefused)) throw error;
      return { person: credentials.person, accounts, folders, all: [], found: null, failed: error.message };
    }
  });
  if (!loaded.ok) return <Unavailable />;
  const { person, accounts, folders, all, found, failed } = loaded.value;
  if (failed === null && found === null) notFound();
  const info = all.find((c) => c.id === calendar);
  const fields = found === null ? null : fieldsOf(found.ics, timeZone);
  const back = fields ? `/calendar?from=${fields.startDay}` : "/calendar";
  const today = todayIn(timeZone);
  const when =
    fields === null
      ? ""
      : fields.allDay
        ? fields.startDay === fields.endDay
          ? `${dayLabel(fields.startDay, today)}, all day`
          : `${dayLabel(fields.startDay, today)} to ${dayLabel(fields.endDay, today)}`
        : `${dayLabel(fields.startDay, today)}, ${fields.startTime}–${fields.endTime}${fields.endDay !== fields.startDay ? ` (${dayLabel(fields.endDay, today)})` : ""}`;

  return (
    <Shell person={person} folders={folders} accounts={accounts} current="/calendar">
      <Link href={back} data-shortcut="u" className="mb-3 inline-flex items-center gap-1.5 text-sm text-ink-soft hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden="true" /> Calendar
      </Link>
      {failed !== null || fields === null ? (
        <p role="alert" className="rounded-2xl border border-line bg-card px-5 py-8 text-center text-ink-soft">
          {failed !== null ? <>This event can&rsquo;t be reached right now ({failed}).</> : "This isn't an event the calendar page can show."}
        </p>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-3">
            <h1 className="font-serif text-2xl font-medium tracking-tight sm:text-3xl">{fields.title || "(no title)"}</h1>
            <p className="text-sm text-ink-soft">{info?.name ?? calendar}</p>
          </div>
          {info?.readOnly || fields.seriesElsewhere ? (
            <p className="rounded-2xl border border-line bg-card px-5 py-4 text-sm text-ink-soft">
              <span className="text-ink">{when}</span>
              {fields.location ? <><br />Where: {fields.location}</> : null}
              {fields.description ? <><br /><span className="whitespace-pre-wrap">{fields.description}</span></> : null}
              <br />
              {info?.readOnly
                ? "This calendar is shared with you read-only in Google, so it can\u2019t be changed here."
                : "This is part of someone else\u2019s repeating event, so change your answer in Google Calendar or on your phone."}
            </p>
          ) : (
            <>
              <EventForm calendars={all.filter((c) => !c.readOnly)} start={{ ...fields, calendar, file }} />
              <form action={removeEvent} className="mt-4">
                <input type="hidden" name="calendar" value={calendar} />
                <input type="hidden" name="file" value={file} />
                <input type="hidden" name="back" value={back} />
                <button type="submit" className="inline-flex items-center gap-1.5 rounded-full border border-line bg-card px-4 py-1.5 text-sm text-attention hover:bg-card-hover">
                  <Trash2 className="size-4" aria-hidden="true" /> {fields.recurring ? "Delete every time it happens" : "Delete event"}
                </button>
              </form>
            </>
          )}
        </>
      )}
    </Shell>
  );
}
