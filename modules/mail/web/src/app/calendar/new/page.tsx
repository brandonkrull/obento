import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { EventForm } from "@/components/EventForm";
import { Shell } from "@/components/Shell";
import { Unavailable } from "@/components/Unavailable";
import { isDay, todayIn } from "@/calendar/days";
import { CalendarRefused, CalendarUnavailable, calendarEnabled, calendars, type CalendarInfo } from "@/server/calendar";
import { mailEnv } from "@/server/mail";
import { forPerson } from "@/server/pages";

export const dynamic = "force-dynamic";

export default async function NewEventPage({ searchParams }: { readonly searchParams: Promise<{ day?: string; calendar?: string }> }) {
  if (!calendarEnabled()) notFound();
  const { day, calendar } = await searchParams;
  const timeZone = mailEnv().timeZone ?? "UTC";
  const startDay = day !== undefined && isDay(day) ? day : todayIn(timeZone);
  const loaded = await forPerson(async ({ credentials, accounts, folders }) => {
    let writable: CalendarInfo[] = [];
    let failed: string | null = null;
    try {
      writable = (await calendars(credentials)).filter((c) => !c.readOnly);
    } catch (error) {
      if (!(error instanceof CalendarUnavailable || error instanceof CalendarRefused)) throw error;
      failed = error.message;
    }
    return { person: credentials.person, accounts, folders, writable, failed };
  });
  if (!loaded.ok) return <Unavailable />;
  const { person, accounts, folders, writable, failed } = loaded.value;
  const chosen = writable.find((c) => c.id === calendar)?.id ?? writable[0]?.id ?? "calendar";
  return (
    <Shell person={person} folders={folders} accounts={accounts} current="/calendar">
      <Link href={`/calendar?from=${startDay}`} data-shortcut="u" className="mb-3 inline-flex items-center gap-1.5 text-sm text-ink-soft hover:text-ink">
        <ArrowLeft className="size-4" aria-hidden="true" /> Calendar
      </Link>
      <h1 className="mb-4 font-serif text-2xl font-medium tracking-tight sm:text-3xl">New event</h1>
      {failed !== null || writable.length === 0 ? (
        <p role="alert" className="rounded-2xl border border-line bg-card px-5 py-8 text-center text-ink-soft">
          Your calendars can&rsquo;t be reached right now{failed ? ` (${failed})` : ""}. Try again in a minute.
        </p>
      ) : (
        <EventForm
          calendars={writable}
          start={{ calendar: chosen, file: null, recurring: false, title: "", location: "", description: "", allDay: false, startDay, startTime: "09:00", endDay: startDay, endTime: "10:00" }}
        />
      )}
    </Shell>
  );
}
