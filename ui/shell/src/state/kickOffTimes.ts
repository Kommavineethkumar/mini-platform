// When everybody in a project could meet for the first time (frame/KickOffDialog.tsx): the next times when nobody is busy, as Schedule
// finds them for several people (apps/schedule/src/crewTimes.ts), in words. Pure, and read only with the dialog.
import { crewTimes as timesOf, type Goer } from "../../../../apps/schedule/src/crewTimes";
import type { BusyEntry } from "../../../../apps/schedule/src/busy";
import { slotLabel } from "../../../../apps/schedule/src/findTime";
import type { Person, ScheduleEvent, Span } from "../../../../apps/schedule/src/model";
import { names } from "./firstDay";
import { hour12 } from "./firstDayTimes";

export type { Goer };
export interface CrewSlot extends Span { label: string; /** Whose usual hours it is outside of. */ off?: string }

export function crewTimes(o: { events: readonly { id: string; value: unknown }[]; busy: readonly BusyEntry[]; /** The busy times could not be read: it says so. */ missing?: boolean; me: Goer; them: readonly Goer[]; now: number; minutes: number }): { slots: CrewSlot[]; goes: string } {
  const { times, goes } = timesOf(o);
  return { goes, slots: times.map(({ off, ...s }) => ({ ...s, label: slotLabel(s, o.now, hour12()), ...(off.length && { off: `Early or late for ${names(off)}` }) })) };
}

/** The event as Schedule keeps one, hosted by whoever kicks it off, with everybody invited. `live`: held in Mini. */
export const kickEvent = (o: { place: string; me: Person; them: readonly Person[]; slot: Span; aim: string; live: boolean }): ScheduleEvent => ({
  title: `Kick-off: ${[...o.place.trim()].slice(0, 90).join("")}`, kind: "meeting", start: o.slot.start, end: o.slot.end, host: { id: o.me.id, name: o.me.name }, attendees: o.them.map(({ id, name }) => ({ id, name })),
  ...(o.aim ? { notes: [...o.aim].slice(0, 1500).join("") } : {}), ...(o.live ? { live: true } : {}),
});
