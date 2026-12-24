// "2/5" on a card and in the table: how many of a task's steps are done. Nothing for a task without steps.
import { Icon } from "@mini/kit";
import type { Task } from "./core";
import { countSteps, countWords } from "./steps";
import type { StepCount } from "./steps";
import "./steps.css";

/** A board draws every card often and its notes change rarely, so each task's are read once. */
const counts = new WeakMap<Task, StepCount | null>();
export function stepsIn(task: Task): StepCount | null {
  let c = counts.get(task);
  if (c === undefined) { c = countSteps(task.notes ?? ""); counts.set(task, c); }
  return c;
}

export function StepsBadge({ task }: { task: Task }) {
  const c = stepsIn(task);
  if (!c) return null;
  const all = c.done === c.total;
  return (
    <span class="steps-badge num" data-done={all ? "" : undefined} title={all ? `All ${c.total} steps done` : `${countWords(c)} steps done`}>
      <Icon name={all ? "check" : "list"} size={12} /> <span aria-hidden="true">{c.done}/{c.total}</span><span class="sr-only">{countWords(c)} steps done</span>
    </span>
  );
}
