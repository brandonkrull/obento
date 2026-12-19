"use client";

// Making or changing an event: what, when (or all day), in which calendar, where and notes. A repeating event's
// times aren't offered: changing when a series happens is for the phone or Google Calendar.

import { useActionState, useState } from "react";
import { saveEvent, type EventState } from "@/app/calendar/actions";
import type { EventFields } from "@/calendar/events";

export interface EventFormStart extends EventFields {
  readonly calendar: string;
  /** The event's file when changing one; null for a new event. */
  readonly file: string | null;
  readonly recurring: boolean;
}

interface Props {
  readonly start: EventFormStart;
  readonly calendars: readonly { readonly id: string; readonly name: string }[];
}

const field = "w-full min-w-0 rounded-lg border border-line bg-paper px-3 py-2 text-base outline-none focus:border-accent sm:text-sm";
const label = "flex flex-col gap-1 text-sm text-ink-soft";

export function EventForm({ start, calendars }: Props) {
  const [state, action, pending] = useActionState<EventState, FormData>(saveEvent, { error: null });
  const [allDay, setAllDay] = useState(start.allDay);
  const [startDay, setStartDay] = useState(start.startDay);
  const [endDay, setEndDay] = useState(start.endDay);
  const timesFixed = start.recurring;

  return (
    <form action={action} className="flex flex-col gap-4 rounded-2xl border border-line bg-card p-4 sm:p-5">
      <input type="hidden" name="file" value={start.file ?? ""} />
      <label className={label}>
        Title
        <input name="title" defaultValue={start.title} required autoFocus={start.file === null} className={field} />
      </label>

      {timesFixed ? (
        <>
          <input type="hidden" name="allDay" value={start.allDay ? "on" : ""} />
          <input type="hidden" name="startDay" value={start.startDay} />
          <input type="hidden" name="startTime" value={start.startTime} />
          <input type="hidden" name="endDay" value={start.endDay} />
          <input type="hidden" name="endTime" value={start.endTime} />
          <p className="text-sm text-ink-soft">This event repeats. Change when it happens on your phone or in Google Calendar; here you can change the rest.</p>
        </>
      ) : (
        <fieldset className="flex flex-col gap-3">
          <legend className="sr-only">When</legend>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="allDay" checked={allDay} onChange={(e) => setAllDay(e.currentTarget.checked)} className="size-4 accent-[var(--accent)]" />
            All day
          </label>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <label className={label}>
              Starts
              <input
                type="date"
                name="startDay"
                value={startDay}
                onChange={(e) => {
                  const day = e.currentTarget.value;
                  // Moving the start moves a same-day end with it.
                  if (endDay === startDay || endDay < day) setEndDay(day);
                  setStartDay(day);
                }}
                required
                className={field}
              />
            </label>
            {allDay ? null : (
              <label className={label}>
                at
                <input type="time" name="startTime" defaultValue={start.startTime} required className={field} />
              </label>
            )}
            <label className={label}>
              Ends
              <input type="date" name="endDay" value={endDay} min={startDay} onChange={(e) => setEndDay(e.currentTarget.value)} required className={field} />
            </label>
            {allDay ? null : (
              <label className={label}>
                at
                <input type="time" name="endTime" defaultValue={start.endTime} required className={field} />
              </label>
            )}
          </div>
        </fieldset>
      )}

      <label className={label}>
        Calendar
        <select name="calendar" defaultValue={start.calendar} disabled={start.file !== null} className={`${field} cursor-pointer`}>
          {calendars.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
        {/* A disabled select isn't sent: an event stays in its calendar. */}
        {start.file !== null ? <input type="hidden" name="calendar" value={start.calendar} /> : null}
      </label>
      <label className={label}>
        Where
        <input name="location" defaultValue={start.location} className={field} />
      </label>
      <label className={label}>
        Notes
        <textarea name="description" defaultValue={start.description} rows={4} className={`${field} resize-y`} />
      </label>

      {state.error ? <p role="alert" className="text-sm text-attention">{state.error}</p> : null}
      <div>
        <button type="submit" disabled={pending} className="rounded-full bg-accent px-5 py-2 text-sm font-medium text-paper hover:opacity-90 disabled:opacity-60">
          {pending ? "Saving…" : start.file === null ? "Add event" : "Save changes"}
        </button>
      </div>
    </form>
  );
}
