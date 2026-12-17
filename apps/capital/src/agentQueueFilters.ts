import type { Row } from "./core";

/** The Agent queue's status filters: a few plain groups over the statuses `task.update` accepts. */
export type QueueFilter = "all" | "waiting" | "running" | "needs_input" | "done";

export const QUEUE_FILTERS: { id: QueueFilter; label: string; empty: string }[] = [
  { id: "all", label: "All", empty: "No tasks queued yet." },
  { id: "waiting", label: "Waiting", empty: "Nothing is waiting." },
  { id: "running", label: "Running", empty: "Nothing is running." },
  { id: "needs_input", label: "Needs input", empty: "No task needs your input." },
  { id: "done", label: "Done", empty: "Nothing is done yet." },
];

/** Which group a task's status falls in; an unknown status counts as waiting so it is never hidden from view. */
export function queueGroup(status: unknown): Exclude<QueueFilter, "all"> {
  switch (status) {
    case "running": return "running";
    case "needs_input": return "needs_input";
    case "completed":
    case "cancelled": return "done";
    default: return "waiting";
  }
}

export function matchesFilter(task: Row, filter: QueueFilter): boolean {
  return filter === "all" || queueGroup(task.status) === filter;
}

export function filterCounts(tasks: readonly Row[]): Record<QueueFilter, number> {
  const counts: Record<QueueFilter, number> = { all: tasks.length, waiting: 0, running: 0, needs_input: 0, done: 0 };
  for (const t of tasks) counts[queueGroup(t.status)]++;
  return counts;
}
