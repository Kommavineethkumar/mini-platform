// The next times when nobody of several people is busy, for whoever asks from outside Schedule's own window: Mini's "Kick off" dialog
// (ui/shell/src/state/kickOffTimes.ts) and an agent (apps/platform/src/teamTimes.ts). It goes by Schedule's own rules, and by the usual
// hours people wrote about themselves ("Meet your team"). Where no time suits all of those hours, only the asker's count, and each time
// says for whom it is early or late. Pure: the words for a time are left to whoever shows it.
import { awayTimes, type Hours } from "@mini/types/aboutPeople";
import { AHEAD_DAYS, busyProblem, readBusy, type BusyEntry, type SharedBusy } from "./busy";
import { clashesAt, clashSaid, goesBy, timesThatSuit, unknownHere } from "./findTime";
import { MINUTE, addDays, eventProblem, expandEvents, startOfDay, type Occurrence, type Person, type ScheduleEvent, type Span, type Stored } from "./model";
import type { WorkHours } from "./workHours";

export type Goer = Person & { /** What they wrote as their usual hours. */ hours?: Hours };
export interface CrewTime extends Span { /** Whose usual hours it is outside of. */ off: Goer[] }
export interface CrewTimes { times: CrewTime[]; /** What they go by, so an open time is not read as more than it is. */ goes: string }
type Asked = { events: readonly { id: string; value: unknown }[]; busy: readonly BusyEntry[]; /** The busy times could not be read: it says so. */ missing?: boolean; me: Goer; them: readonly Goer[]; now: number; /** The first day looked at. */ from?: number };

const day: WorkHours["days"][number] = { from: 0, to: 24 * 60 };
/** When a person wrote their own hours, the hours of Schedule do not count. */
export const allHours: WorkHours = { days: [null, day, day, day, day, day, null], lunch: null };

/** What a place's Schedule holds of these people from a day on: its events, and the busy times they share there. */
function held(o: Asked): { stored: Stored[]; occurrences: Occurrence[]; shared: readonly SharedBusy[]; all: Goer[]; people: Person[]; from: number; until: number } {
  const stored: Stored[] = o.events.flatMap(({ id, value: v }) => (eventProblem(v) === null ? [{ id, value: v as ScheduleEvent, private: false, readOnly: true }] : []));
  const from = startOfDay(Math.max(o.from ?? o.now, o.now)), until = addDays(from, AHEAD_DAYS), all = [o.me, ...o.them], people = all.map(({ id, name }) => ({ id, name }));
  const shared = readBusy(o.busy.filter((b) => busyProblem(b.value) === null), { own: null, me: people[0], names: new Map(people.map((p) => [p.id, p.name])), now: o.now });
  return { stored, occurrences: expandEvents(stored, { start: from, end: until }), shared, all, people, from, until };
}

export function crewTimes(o: Asked & { minutes: number; /** When somebody is not there at all, as their status says. */ gone?: readonly Span[] }): CrewTimes {
  const { stored, occurrences, shared, all, people, from, until } = held(o), me = people[0];
  const away = all.flatMap((p) => (p.hours ? [{ who: p, spans: awayTimes(p.hours, from, until) }] : []));
  const find = (also: Span[]) => timesThatSuit({ occurrences, shared, also: [...also, ...(o.gone ?? [])], people, me, length: o.minutes * MINUTE, fromDay: from, now: o.now, ...(o.me.hours && { hours: allHours }) });
  let spans = find(away.flatMap((a) => a.spans)), said = away.length ? "In the usual hours of everyone who wrote theirs. " : "";
  if (!spans.length && away.some((a) => a.who.id !== me.id)) { spans = find(away.filter((a) => a.who.id === me.id).flatMap((a) => a.spans)); said = "No time is in everybody’s usual hours. "; }
  return {
    times: spans.map((s) => ({ ...s, off: away.filter((a) => a.who.id !== me.id && a.spans.some((x) => x.start < s.end && x.end > s.start)).map((a) => a.who) })),
    goes: `${said}${goesBy({ onlyMe: false, offline: false, unknown: unknownHere(stored, people, me, shared), busy: { shared, people, me, now: o.now, until, missing: !!o.missing } })}`,
  };
}

/** Who is busy at a time, in words ("Ben is busy then: Design review"), one line for each thing in the way. */
export function crewClashes(o: Asked, span: Span): string[] {
  const h = held({ ...o, from: span.start });
  return clashesAt(h.occurrences, h.people, h.people[0], span, h.shared).map((c) => clashSaid(c, h.people[0]));
}
