import type { Row } from "./core";
import { fold } from "./words";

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

/** True when the task's title contains every word of the query (any case, with or without accents). */
export function matchesTitle(task: Row, query: string): boolean {
  const words = fold(query.trim()).split(/\s+/).filter(Boolean);
  const title = fold(String(task.title ?? ""));
  return words.every(word => title.includes(word));
}

/** How long ago a timestamp was, in plain words ("just now", "12 min ago", "3 h ago", "2 days ago"); "" when unknown. */
export function timeAgo(stamp: unknown, now = Date.now()): string {
  const at = Date.parse(String(stamp ?? ""));
  if (!Number.isFinite(at)) return "";
  const min = Math.floor(Math.max(0, now - at) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  const days = Math.floor(h / 24);
  return days === 1 ? "1 day ago" : `${days} days ago`;
}
