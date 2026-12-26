// "Put it in my schedule" in Plan today: each picked task gets the next open time that is long enough, in the order they were
// picked, as the same Only me event "Plan time" makes for one task (taskTime.ts). Pure: Schedule is handed in. One task after
// another, since each time taken is one the next task cannot have.
import type { PlanTask, Slot } from "./taskTime";

export interface PlaceWay {
  /** The next open time of a length, null when there is none, undefined when Schedule gave no answer. */
  next: (minutes: number) => Promise<Slot | null | undefined>;
  /** The event that was added, or why it was not, in words. */
  add: (task: PlanTask, slot: Slot) => Promise<Added | string>;
  /** False once the person has left this workspace: nothing more is added. */
  still: () => boolean;
}
export interface Added { id: string; version: number }
export interface PlacedTask extends Added { task: string; slot: Slot }
export interface Placing {
  made: PlacedTask[];
  /** Titles no open time was long enough for. */
  without: string[];
  /** Why it stopped before the end, or "". */
  problem: string;
}

export async function placeAll(tasks: readonly (PlanTask & { minutes: number })[], way: PlaceWay): Promise<Placing> {
  const out: Placing = { made: [], without: [], problem: "" };
  for (const t of tasks) {
    if (!way.still()) break;
    const slot = await way.next(t.minutes);
    if (slot === undefined) { out.problem = "Schedule did not answer."; break; }
    if (slot === null) { out.without.push(t.title); continue; }
    if (!way.still()) break;
    const added = await way.add(t, slot);
    if (typeof added === "string") { out.problem = added; break; }
    out.made.push({ ...added, task: t.id, slot });
  }
  return out;
}

const tasksWord = (n: number): string => `${n} ${n === 1 ? "task" : "tasks"}`;
/** What was put in the schedule, what went to another day, and what was not. */
export function placedWords(r: Placing, today: string): string {
  const n = r.made.length, later = r.made.filter((m) => m.slot.day !== today).length, out: string[] = [];
  if (n) out.push(`${tasksWord(n)} ${n === 1 ? "is" : "are"} in your schedule now.`);
  if (later) out.push(later === n ? "The next open time was on another day." : `For ${later} of them the next open time was on another day.`);
  if (r.without.length) out.push(r.without.length === 1 ? `No open time is long enough for “${r.without[0]}”.` : `No open time is long enough for ${r.without.length} of them.`);
  if (r.problem) out.push(n ? `The rest were not added. ${r.problem}` : r.problem);
  return out.join(" ");
}

/** Takes back what one press added. An event that was moved or edited since stays, and Schedule says so. */
export async function takeBackAll(made: readonly PlacedTask[], undo: (e: Added) => Promise<boolean>): Promise<{ words: string; left: PlacedTask[] }> {
  const left: PlacedTask[] = [];
  for (const m of [...made].reverse()) if (!(await undo({ id: m.id, version: m.version }))) left.unshift(m);
  const n = made.length - left.length;
  const kept = left.length === 1 ? "1 event could not be taken off. Open it in Schedule." : `${left.length} events could not be taken off. Open them in Schedule.`;
  return { left, words: [n ? `${tasksWord(n)} taken off your schedule.` : "", left.length ? kept : ""].filter(Boolean).join(" ") };
}
