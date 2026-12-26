// "While a meeting is on" (Labs, `labsDuring`, off by default): the meeting's card in Up next says which point it is at and takes one line
// about what came of it, so nobody has to open the event to write something down. Pure. It shows and writes what the event's own
// agenda does (talk.ts, cameOfIt.ts), so nobody sees more here than there. DuringCard.tsx draws it.
import type { Left } from "./cameOfIt";
import { MINUTE, type Occurrence } from "./model";
import type { TalkPoint } from "./talk";

/** A longer entry is a day blocked out, not a meeting (as meetingNow.ts has it). */
export const LONG_MIN = 4 * 60;
/** From here on, what is still open is said. */
export const SOON_MIN = 5;

/** The meeting that is on: the person's own, with an agenda to show; of more than one, the one that began last. */
export function onNow(occurrences: readonly Occurrence[], now: number, mine: (o: Occurrence) => boolean): Occurrence | null {
  return occurrences.filter((o) => !o.private && o.value.about === undefined && o.value.start <= now && o.value.end > now && o.value.end - o.value.start <= LONG_MIN * MINUTE && mine(o))
    .sort((a, b) => b.value.start - a.value.start || a.value.end - b.value.end || (a.id < b.id ? -1 : 1))[0] ?? null;
}

export interface During {
  /** The point it is at: the first that is not ticked off. Null once there is none. */
  at: TalkPoint | null;
  /** The one after it. */
  after: TalkPoint | null;
  done: number;
  count: number;
  /** "2 decisions, 1 next step": what is written down so far; empty without any. */
  kept: string;
  /** "About 8 min each": the time that is left, shared out over the points that are; empty with one left or near the end. */
  pace: string;
  /** Said near the end while points are open; empty otherwise. */
  late: string;
}
const some = (n: number, one: string): string => (n === 0 ? "" : `${n} ${one}${n === 1 ? "" : "s"}`);
const endOf = (min: number): string => (min <= 1 ? "Ends in a minute" : `Ends in ${min} minutes`);

export function duringOf(o: { points: readonly TalkPoint[]; left: Left; end: number; now: number }): During {
  const open = o.points.filter((p) => !p.done), min = Math.ceil((o.end - o.now) / MINUTE);
  return {
    at: open[0] ?? null, after: open[1] ?? null, done: o.points.length - open.length, count: o.points.length,
    kept: [some(o.left.outcomes.length, "decision"), some(o.left.steps.length, "next step")].filter(Boolean).join(", "),
    pace: open.length > 1 && min > SOON_MIN ? (min < open.length ? "Under a minute each" : `About ${Math.floor(min / open.length)} min each`) : "",
    late: min <= SOON_MIN && open.length > 0 ? `${endOf(min)}. ${some(open.length, "point")} still open.` : "",
  };
}
