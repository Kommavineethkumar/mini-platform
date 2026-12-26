// "Earlier times of a meeting" (Labs, `labsEarlier`, off by default): what the earlier dates of a repeating event decided and left to do,
// the latest first, so a series reads as one thread. Pure: it only reads the agenda's own room (talk.ts, cameOfIt.ts), which everyone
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

/** Every earlier time of the meeting's series that left something, also a date that is an event by itself now, or a series that this one went on from. */
export function earlierTimes(o: { talk: Talk; left: LeftReader; events: ReadonlyMap<string, ScheduleEvent>; meeting: Pick<Meeting, "event" | "start"> }): Earlier[] {
  const { talk, left, events, meeting } = o, root = talk.seriesOf(meeting.event);
  const family = [...events].filter(([id]) => id === meeting.event || id === root || talk.seriesOf(id) === root);
  const stored = family.map(([id, value]): Stored => ({ id, value, private: false, readOnly: true }));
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

/** A next step of an earlier time that nobody has done yet, and when that time was. */
export interface Carried { start: number; step: NextStep }
/**
 * What earlier times of a repeating event left to do, for the time that comes next and no later one, the latest first. It is the step
 * itself and not a copy: ticked off here it is done there, and one that is done on the Board is not here. On for everyone, unlike the
 * thread above: the next meeting is where somebody asks after it.
 */
export function carriedSteps(o: { talk: Talk; left: LeftReader; events: ReadonlyMap<string, ScheduleEvent>; meeting: Pick<Meeting, "event" | "start" | "end">; now: number }): Carried[] {
  if (!comesNext(o.talk, o.meeting, o.events, o.now)) return [];
  return earlierTimes(o).flatMap((e) => e.steps.filter((s) => !stepDone(s)).map((step) => ({ start: e.start, step })));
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
