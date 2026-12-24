// When a hello could be (frame/FirstDayDialog.tsx): the next times in working hours when neither of the two is busy, by the same rules
// Schedule's own "Find a time" goes by, from what the team's schedule and the busy times people share say. Pure, and read only with
// the dialog.
import { AHEAD_DAYS, busyProblem, readBusy, type BusyEntry } from "../../../../apps/schedule/src/busy";
import { goesBy, slotLabel, timesThatSuit, unknownHere } from "../../../../apps/schedule/src/findTime";
import { MINUTE, addDays, eventProblem, expandEvents, startOfDay, type Person, type ScheduleEvent, type Span, type Stored } from "../../../../apps/schedule/src/model";

/** Long enough to meet, short enough to say yes to. */
export const HELLO_MINUTES = 30;
export interface Slot extends Span { label: string }
export interface Times { slots: Slot[]; /** What they go by, so an open time is not read as more than it is. */ goes: string }

const hour12 = (): boolean => new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 !== false;

export function helloTimes(o: { events: readonly { id: string; value: unknown }[]; busy: readonly BusyEntry[]; me: Person; them: Person; now: number }): Times {
  const stored: Stored[] = o.events.flatMap(({ id, value: v }) => (eventProblem(v) === null ? [{ id, value: v as ScheduleEvent, private: false, readOnly: true }] : []));
  const from = startOfDay(o.now), until = addDays(from, AHEAD_DAYS), people = [o.me, o.them], names = new Map(people.map((p) => [p.id, p.name]));
  const shared = readBusy(o.busy.filter((b) => busyProblem(b.value) === null), { own: null, me: o.me, names, now: o.now });
  const spans = timesThatSuit({ occurrences: expandEvents(stored, { start: from, end: until }), shared, people, me: o.me, length: HELLO_MINUTES * MINUTE, fromDay: o.now, now: o.now });
  return {
    slots: spans.map((s) => ({ ...s, label: slotLabel(s, o.now, hour12()) })),
    goes: `${goesBy({ onlyMe: false, offline: false, unknown: unknownHere(stored, people, o.me, shared), busy: { shared, people, me: o.me, now: o.now, until, missing: false } })} Your own Only me events are not counted${shared.some((b) => b.person.id === o.me.id) ? " beyond what you share" : ""}.`,
  };
}

/** The event as Schedule keeps one: hosted by whoever leaves the hello, with the new person invited. `live`: held in Mini. */
export function helloEvent(o: { me: Person; them: Person; slot: Span; words: string; live: boolean }): ScheduleEvent {
  const [a, b] = [o.them.name.trim(), o.me.name.trim()].map((n) => [...n].slice(0, 50).join(""));
  return { title: `Hello: ${a} and ${b}`, kind: "meeting", start: o.slot.start, end: o.slot.end, host: o.me, attendees: [o.them], ...(o.words ? { notes: o.words } : {}), ...(o.live ? { live: true } : {}) };
}
