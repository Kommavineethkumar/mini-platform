// The small sign on a card and in the table that a task repeats, with its pattern in words.
import { Icon } from "@mini/kit";
import type { Task } from "./core";
import { capital, patternWords, repeatOf } from "./repeat";
import type { Repeat } from "./repeat";
import "./repeat.css";

/** A board draws every card often and its notes change rarely, so each task's are read once. */
const read = new WeakMap<Task, Repeat | null>();
export function repeatIn(task: Task): Repeat | null {
  let r = read.get(task);
  if (r === undefined) { r = repeatOf(task.notes ?? ""); read.set(task, r); }
  return r;
}
export function RepeatBadge({ task }: { task: Task }) {
  const r = repeatIn(task);
  if (!r) return null;
  const words = `Repeats ${patternWords(r)}`;
  return <span class="repeat-badge" title={capital(words)}><Icon name="sync" size={12} /><span class="sr-only">{words}</span></span>;
}
