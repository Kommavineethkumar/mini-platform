// "Earlier times of a meeting" (Labs, `labsEarlier`, off by default): what the earlier times of a repeating event, or of the meetings a follow-up
// goes on from, decided and left to do, the latest first, so they read as one thread. Pure: it only reads the agenda's own room (talk.ts, cameOfIt.ts), which everyone
// on this schedule can read already; EarlierTimes.tsx draws it.
import { stepDone, type Decided, type LeftReader, type NextStep } from "./cameOfIt";
import { addDays, expandEvents, startOfDay, type ScheduleEvent, type Stored } from "./model";
import { POINT_MAX, comesNext, cut, oneLine, type Meeting, type Talk, type TalkPoint } from "./talk";

/** As long as what a meeting left behind is kept, and never more dates than this. */
const BACK_DAYS = 90;
export const EARLIER_MOST = 30;
/** How many dates show before "Show more". */
export const EARLIER_SHOWN = 3;

export interface Earlier { event: string; day: string; start: number; decided: readonly Decided[]; steps: readonly NextStep[]; /** The points nobody got to. */ open: readonly TalkPoint[] }

/** Every earlier time of the meeting's family (talk.ts) that left something: its series, a date that is an event by itself now, a series that this one went on from, and what it follows. */
export function earlierTimes(o: { talk: Talk; left: LeftReader; events: ReadonlyMap<string, ScheduleEvent>; meeting: Pick<Meeting, "event" | "start"> }): Earlier[] {
  const { talk, left, events, meeting } = o;
  const stored = [...talk.family(meeting.event)].flatMap((id): Stored[] => { const value = events.get(id); return value ? [{ id, value, private: false, readOnly: true }] : []; });
  return expandEvents(stored, { start: addDays(startOfDay(meeting.start), -BACK_DAYS), end: meeting.start })
    .filter((x) => x.value.start < meeting.start)
    .map((x): Earlier => {
      const came = left(x.eventId, x.day);
      return { event: x.eventId, day: x.day, start: x.value.start, decided: came.outcomes, steps: came.steps, open: talk.of(x.eventId, x.day).filter((p) => !p.done) };
    })
    .filter((e) => e.decided.length + e.steps.length + e.open.length > 0)
    .sort((a, b) => b.start - a.start)
    .slice(0, EARLIER_MOST);
}

/** A next step of an earlier time, and when that time was. */
export interface Carried { start: number; step: NextStep }
/**
 * What became of the next steps since last time, for the time that comes next and no later one: those that are still open, the latest
 * first, whichever earlier time they are of, then those that are done. Done ones are of the last time that left any, or were ticked off
 * since it began; one that was finished before then is old news. It is the step itself and not a copy: ticked off here it is done there.
 * On for everyone, unlike the thread above: the next meeting is where somebody asks after it.
 */
export function sinceLast(o: { talk: Talk; left: LeftReader; events: ReadonlyMap<string, ScheduleEvent>; meeting: Pick<Meeting, "event" | "start" | "end">; now: number }): Carried[] {
  if (!comesNext(o.talk, o.meeting, o.events, o.now)) return [];
  const times = earlierTimes(o).filter((e) => e.steps.length > 0), last = times[0]?.start ?? 0;
  const all = times.flatMap((e) => e.steps.map((step): Carried => ({ start: e.start, step })));
  return [...all.filter((c) => !stepDone(c.step)), ...all.filter((c) => stepDone(c.step) && (c.start === last || (c.step.done?.at ?? 0) >= last))];
}
/** "Since last time: 2 done, 1 still open". Empty when there was nothing to do. */
export function sinceSaid(since: readonly Carried[]): string {
  const done = since.filter((c) => stepDone(c.step)).length, open = since.length - done;
  return since.length === 0 ? "" : `Since last time: ${[done > 0 && `${done} done`, open > 0 && `${open} still open`].filter(Boolean).join(", ")}`;
}

const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
/** "2 decided, 1 next step, 1 not talked about". */
export const earlierSaid = (e: Earlier): string => [
  e.decided.length > 0 && `${e.decided.length} decided`, e.steps.length > 0 && count(e.steps.length, "next step"), e.open.length > 0 && `${e.open.length} not talked about`,
].filter(Boolean).join(", ");

/** What a next step says when it is talked about again: its words, and whose it was. */
export const againText = (s: NextStep): string => {
  const who = ` (${cut(s.who.name, 40)})`;
  return `${cut(s.text, POINT_MAX - who.length)}${who}`;
};
/** Whether those words are on the list of this time already. */
export const isHere = (text: string, points: readonly Pick<TalkPoint, "text">[]): boolean => { const t = oneLine(text).toLocaleLowerCase(); return points.some((p) => oneLine(p.text).toLocaleLowerCase() === t); };
