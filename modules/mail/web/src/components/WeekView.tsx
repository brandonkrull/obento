// The calendar's week: a column a day, the hours down the side, all-day events in a row on top, each event a
// block from its start to its end in its calendar's colour. On a phone the week scrolls sideways in its card.

import Link from "next/link";
import { timeLabel } from "@/calendar/days";
import type { Week } from "@/calendar/week";
import type { CalendarEvent } from "@/server/calendar";

interface Props {
  readonly week: Week<CalendarEvent>;
  readonly today: string;
  readonly timeZone: string;
  readonly colours: ReadonlyMap<string, string>;
  /** Minutes since midnight now, for the line across today. */
  readonly nowMinutes: number;
}

/** Height of an hour, in rem. */
const HOUR = 3;

function eventHref(event: CalendarEvent): string {
  return `/calendar/${encodeURIComponent(event.calendar)}/${encodeURIComponent(event.file)}`;
}

function hourLabel(hour: number): string {
  if (hour === 0 || hour === 24) return "12 AM";
  if (hour === 12) return "Noon";
  return hour < 12 ? `${hour} AM` : `${hour - 12} PM`;
}

function dayHeading(day: string): { weekday: string; date: string; full: string } {
  const date = new Date(`${day}T00:00:00Z`);
  const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options }).format(date);
  return { weekday: format({ weekday: "short" }), date: format({ day: "numeric" }), full: format({ weekday: "long", month: "long", day: "numeric" }) };
}

/** The calendar's colour, or the app's accent, as a block's edge and a light fill. */
function tint(colour: string | undefined): React.CSSProperties {
  return colour
    ? { borderLeftColor: colour, backgroundColor: `color-mix(in srgb, ${colour} 22%, var(--card))` }
    : { borderLeftColor: "var(--accent)", backgroundColor: "var(--accent-soft)" };
}

export function WeekView({ week, today, timeZone, colours, nowMinutes }: Props) {
  const { days, from, to } = week;
  const hours = Array.from({ length: to - from }, (_, n) => from + n);
  const columns = "grid grid-cols-[3.25rem_repeat(7,minmax(0,1fr))]";
  const anyAllDay = days.some((d) => d.allDay.length > 0);

  return (
    <div className="overflow-x-auto rounded-2xl border border-line bg-card">
      <div className="min-w-[42rem]">
        <div className={`${columns} border-b border-line`}>
          <div />
          {days.map(({ day }) => {
            const { weekday, date, full } = dayHeading(day);
            const isToday = day === today;
            return (
              <Link key={day} href={`/calendar/new?day=${day}`} title={`New event on ${full}`} className="relative flex flex-col items-center py-2 hover:bg-card-hover">
                <span className={`text-xs ${isToday ? "text-accent" : "text-ink-soft"}`}>{weekday}</span>
                <span className={`flex size-7 items-center justify-center rounded-full text-sm ${isToday ? "bg-accent font-medium text-paper" : ""}`}>{date}</span>
                <span className="sr-only">{full}{isToday ? ", today" : ""}</span>
              </Link>
            );
          })}
        </div>

        {anyAllDay ? (
          <div className={`${columns} border-b border-line`}>
            <div className="px-1 py-1.5 text-right text-[0.7rem] leading-5 text-ink-soft">All day</div>
            {days.map(({ day, allDay }) => (
              <ul key={day} className="flex min-w-0 flex-col gap-0.5 border-l border-line p-0.5">
                {allDay.map((event) => (
                  <li key={`${event.calendar}/${event.file}/${event.start}`}>
                    <Link href={eventHref(event)} className="block truncate rounded border-l-[3px] px-1.5 text-xs leading-5 hover:opacity-80" style={tint(colours.get(event.calendar))}>
                      {event.title}
                    </Link>
                  </li>
                ))}
              </ul>
            ))}
          </div>
        ) : null}

        <div className={columns}>
          <div className="relative" style={{ height: `${hours.length * HOUR}rem` }} aria-hidden="true">
            {hours.slice(1).map((hour) => (
              <span key={hour} className="absolute right-1.5 -translate-y-1/2 text-[0.7rem] text-ink-soft" style={{ top: `${(hour - from) * HOUR}rem` }}>
                {hourLabel(hour)}
              </span>
            ))}
          </div>
          {days.map(({ day, timed }) => (
            <ol key={day} aria-label={dayHeading(day).full} className="relative border-l border-line" style={{ height: `${hours.length * HOUR}rem` }}>
              {hours.slice(1).map((hour) => (
                <li key={hour} aria-hidden="true" className="absolute inset-x-0 border-t border-line/60" style={{ top: `${(hour - from) * HOUR}rem` }} />
              ))}
              {day === today && nowMinutes >= from * 60 && nowMinutes < to * 60 ? (
                <li aria-hidden="true" className="absolute inset-x-0 z-10 border-t-2 border-attention" style={{ top: `${((nowMinutes - from * 60) / 60) * HOUR}rem` }} />
              ) : null}
              {timed.map(({ event, top, bottom, lane, lanes }) => {
                const height = ((bottom - top) / 60) * HOUR;
                return (
                  <li
                    key={`${event.calendar}/${event.file}/${event.start}`}
                    className="absolute p-px"
                    style={{ top: `${((top - from * 60) / 60) * HOUR}rem`, height: `${height}rem`, left: `${(lane / lanes) * 100}%`, width: `${100 / lanes}%` }}
                  >
                    <Link
                      href={eventHref(event)}
                      className="flex h-full flex-col overflow-hidden rounded border-l-[3px] px-1.5 py-0.5 text-xs leading-tight hover:opacity-80"
                      style={tint(colours.get(event.calendar))}
                    >
                      <span className="truncate font-medium">{event.title}</span>
                      {height >= 2 ? (
                        <span className="truncate text-ink-soft">
                          {timeLabel(event.start, timeZone)}
                          {event.location ? ` · ${event.location}` : ""}
                        </span>
                      ) : null}
                    </Link>
                  </li>
                );
              })}
            </ol>
          ))}
        </div>
      </div>
    </div>
  );
}
