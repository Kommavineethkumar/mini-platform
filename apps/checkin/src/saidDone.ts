// "What you said, what happened" (Labs, this app's `labsSaidAndDone` setting, off by default). Each Up next line of the person's
// own last check-in, beside what the Board says became of it. Pure: SaidDoneCard.tsx reads the board and draws it.
import { parseCheckin, withoutNote } from "./checkinBody";
import type { Task, Update } from "./core";
import { dayString } from "./days";
import { lateWords, stateOf, taskFor, type BoardTasks, type TaskState } from "./boardTasks";
import type { LeftItem } from "./leftOff";

export type Became = TaskState | "missing";
export interface Said { item: LeftItem; text: string; became: Became; task?: string; title?: string; words: string }

const WORDS: Record<Became, string> = { done: "Done", underway: "Under way", blocked: "Blocked", todo: "Not started", missing: "Not on the board" };

/** The lines a check-in planned, before anyone has looked at the board. */
export const plannedItems = (last: Update | null): LeftItem[] =>
  (last && parseCheckin(last.body)?.next || []).map((e, i) => ({ ...e, id: `next:${i}`, from: "next" }));

export function saidAndDone(last: Update, board: BoardTasks, now: number): Said[] {
  const today = dayString(now);
  // A task finished before that check-in is not what it planned.
  const before = (t: Task) => stateOf(t, board) === "done" && (t.updatedAt ?? 0) <= last.createdAt;
  return plannedItems(last).map(item => {
    const task = taskFor(item.lines[0] ?? item.text, board.tasks, before);
    const became = task ? stateOf(task, board) : "missing", late = task && became !== "done" ? lateWords(task, today) : "";
    return { item, text: withoutNote(item.text), became, ...(task ? { task: task.id, title: task.title } : {}), words: late ? `${WORDS[became]}, ${late}` : WORDS[became] };
  });
}

/** "Last time you planned 5 things: 3 done, 1 under way, 1 not started." */
export function saidSentence(list: readonly Said[]): string {
  const n = list.length, start = `Last time you planned ${n} ${n === 1 ? "thing" : "things"}`;
  const parts = (["done", "underway", "blocked", "todo", "missing"] as const).flatMap(b => {
    const k = list.filter(s => s.became === b).length;
    return k ? [{ k, words: WORDS[b].toLowerCase() }] : [];
  });
  const [first, second] = parts;
  if (first && !second) return `${start}: ${n === 1 ? "" : "all "}${first.words}.`;
  return `${start}: ${parts.map(p => `${p.k} ${p.words}`).join(", ")}.`;
}
