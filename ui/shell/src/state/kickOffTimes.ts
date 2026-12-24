// When everybody in a project could meet for the first time (frame/KickOffDialog.tsx): the next times when nobody is busy, by Schedule's own
// rules, in the usual hours of everyone who wrote theirs. Where no time suits all of them, it says for whom one is early or late. Pure,
// and read only with the dialog.
import { AHEAD_DAYS, busyProblem, readBusy, type BusyEntry } from "../../../../apps/schedule/src/busy";
import { goesBy, slotLabel, timesThatSuit, unknownHere } from "../../../../apps/schedule/src/findTime";
import { MINUTE, addDays, eventProblem, expandEvents, startOfDay, type Person, type ScheduleEvent, type Span, type Stored } from "../../../../apps/schedule/src/model";
import { awayTimes, type Hours } from "@mini/types/aboutPeople";
import { names } from "./firstDay";
import { allHours, hour12 } from "./firstDayTimes";

export type Goer = Person & { hours?: Hours };
export interface CrewSlot extends Span { label: string; /** Whose usual hours it is outside of. */ off?: string }

export function crewTimes(o: { events: readonly { id: string; value: unknown }[]; busy: readonly BusyEntry[]; /** The busy times could not be read: it says so. */ missing?: boolean; me: Goer; them: readonly Goer[]; now: number; minutes: number }): { slots: CrewSlot[]; goes: string } {
  const stored: Stored[] = o.events.flatMap(({ id, value: v }) => (eventProblem(v) === null ? [{ id, value: v as ScheduleEvent, private: false, readOnly: true }] : []));
  const from = startOfDay(o.now), until = addDays(from, AHEAD_DAYS), all = [o.me, ...o.them], people: Person[] = all.map(({ id, name }) => ({ id, name })), me = people[0];
  const shared = readBusy(o.busy.filter((b) => busyProblem(b.value) === null), { own: null, me, names: new Map(people.map((p) => [p.id, p.name])), now: o.now });
  const occurrences = expandEvents(stored, { start: from, end: until }), away = all.flatMap((p) => (p.hours ? [{ who: p, spans: awayTimes(p.hours, from, until) }] : []));
  const find = (also: Span[]) => timesThatSuit({ occurrences, shared, also, people, me, length: o.minutes * MINUTE, fromDay: o.now, now: o.now, ...(o.me.hours && { hours: allHours }) });
  let spans = find(away.flatMap((a) => a.spans)), said = away.length ? "In the usual hours of everyone who wrote theirs. " : "";
  if (!spans.length && away.some((a) => a.who.id !== me.id)) { spans = find(away.filter((a) => a.who.id === me.id).flatMap((a) => a.spans)); said = "No time is in everybody’s usual hours. "; }
  return {
    slots: spans.map((s) => {
      const off = away.filter((a) => a.who.id !== me.id && a.spans.some((x) => x.start < s.end && x.end > s.start)).map((a) => a.who);
      return { ...s, label: slotLabel(s, o.now, hour12()), ...(off.length && { off: `Early or late for ${names(off)}` }) };
    }),
    goes: `${said}${goesBy({ onlyMe: false, offline: false, unknown: unknownHere(stored, people, me, shared), busy: { shared, people, me, now: o.now, until, missing: !!o.missing } })}`,
  };
}

/** The event as Schedule keeps one, hosted by whoever kicks it off, with everybody invited. `live`: held in Mini. */
export const kickEvent = (o: { place: string; me: Person; them: readonly Person[]; slot: Span; aim: string; live: boolean }): ScheduleEvent => ({
  title: `Kick-off: ${[...o.place.trim()].slice(0, 90).join("")}`, kind: "meeting", start: o.slot.start, end: o.slot.end, host: { id: o.me.id, name: o.me.name }, attendees: o.them.map(({ id, name }) => ({ id, name })),
  ...(o.aim ? { notes: [...o.aim].slice(0, 1500).join("") } : {}), ...(o.live ? { live: true } : {}),
});
