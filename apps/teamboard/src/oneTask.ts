// One task in full (`teamboard.task.get.v1`): what a recipe or an agent needs to do something with a task the person picked, as
// plain values and as a text to paste. It is read from the board that is open here, so it never says more than the list does.
// Pure.
import { assigneeKind, assigneeName, slimTask } from "./core";
import type { BoardData, SlimTask, Task } from "./core";
import { addDays } from "./plan";
import { notesBody } from "./repeat";
import { openSteps, stepsOf } from "./steps";

export const NO_TASK = "This task is not on the board that is open here any more. Choose another one.";

export interface OneTask extends Omit<SlimTask, "notes"> {
  /** All of its notes, never cut. */
  notes: string;
  done: boolean;
  /** Its notes without their steps. */
  about: string;
  /** Its steps as a checklist, or the task itself as the one line of it. */
  checklist: string;
  /** Its notes with every step open again, for doing it once more. */
  notesAgain: string;
  /** The same weekday one week after its date, never a day that is over; a week from today without a date. */
  nextWeek: string;
  /** The person it is given to, by name; "" for nobody, a bot or an agent. */
  person: string;
  /** The task in words: where it stands, then its notes. */
  text: string;
  count: number;
}

/** `day` a week later, and as many weeks more as it takes to be after today. */
export function weekLater(day: string | null, today: string): string {
  let next = addDays(day ?? today, 7);
  while (next <= today) next = addDays(next, 7);
  return next;
}

/** The notes with their steps taken out, a step's own further lines with it. */
export function aboutOf(notes: string): string {
  let out = "", at = 0;
  for (const s of stepsOf(notes)) {
    if (s.start > at) out += notes.slice(at, s.start);
    at = Math.max(at, s.blockEnd);
  }
  return (out + notes.slice(at)).replace(/\n{3,}/g, "\n\n").trim();
}

const checklistOf = (t: Task): string => {
  const steps = stepsOf(t.notes ?? "").filter((s) => s.text);
  return steps.length ? steps.map((s) => `${"  ".repeat(s.depth)}- [${s.done ? "x" : " "}] ${s.text}`).join("\n") : `- [ ] ${t.title}`;
};

export function oneTask(id: string, d: BoardData | null, today: string, doneColumn: string | undefined): OneTask {
  const t = d?.tasks.find((x) => x.id === id);
  if (!d || !t) throw new Error(NO_TASK);
  // How it repeats is said by itself (`repeat`): notes made into another task must not start a second one that repeats.
  const notes = notesBody(t.notes ?? "");
  const slim = slimTask(t, d.board.columns, Number.POSITIVE_INFINITY, d.board.fields ?? [], d.people);
  const person = assigneeKind(t) === "user" ? assigneeName(t) : "";
  const stands = [`In ${slim.column}`, ...(t.due ? [`due ${t.due}`] : []), ...(person ? [`given to ${person}`] : [])].join(", ");
  return {
    ...slim, repeat: slim.repeat ?? "none", notes, done: t.column === doneColumn, about: aboutOf(notes), checklist: checklistOf(t), notesAgain: openSteps(notes), nextWeek: weekLater(t.due, today), person,
    text: [`${stands}.`, ...(notes.trim() ? [notes.trim()] : [])].join("\n\n"), count: 1,
  };
}
