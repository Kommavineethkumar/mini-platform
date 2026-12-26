// Labels already used on the board, offered under the task sheet's Labels field so nobody has to remember how one was spelt.
import { parseLabels } from "./core";
import type { Task } from "./core";

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** The words after the last comma: what is being typed now. */
const tail = (text: string) => text.slice(text.lastIndexOf(",") + 1).trim();

/** The board's most used labels that this task does not have yet; while one is being typed, only those that start that way. */
export function labelChoices(tasks: readonly Pick<Task, "labels">[], text: string, max = 6): string[] {
  const has = parseLabels(text);
  const uses = new Map<string, { label: string; n: number }>();
  for (const t of tasks) for (const label of t.labels) {
    const key = label.trim().toLowerCase();
    // "Decision" and "Blocked" say something about the task: their own controls set them.
    if (!key || key === "decision" || key === "blocked" || has.some((h) => same(h, label))) continue;
    const use = uses.get(key);
    if (use) use.n++; else uses.set(key, { label: label.trim(), n: 1 });
  }
  const all = [...uses.values()].sort((a, b) => b.n - a.n || a.label.localeCompare(b.label)).map((u) => u.label);
  const typed = tail(text).toLowerCase();
  const starting = typed ? all.filter((l) => l.toLowerCase().startsWith(typed)) : [];
  return (starting.length ? starting : all).slice(0, max);
}

/** Adds a label to the comma separated text. A half-typed word that begins it is completed, anything else is kept. */
export function addLabel(text: string, label: string): string {
  const typed = tail(text);
  const kept = typed && label.toLowerCase().startsWith(typed.toLowerCase()) ? text.slice(0, text.lastIndexOf(",") + 1) : text;
  return [...parseLabels(kept), label].join(", ");
}
