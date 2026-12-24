// Search and quick triage filters for the board and the table. Pure: no DOM, no host calls.
import { daysUntil } from "./core";
import type { BlockedBy, Task } from "./core";

export type Quick = "overdue" | "soon" | "blocked";
export const QUICK_FILTERS: { id: Quick; label: string; hint: string }[] = [
  { id: "overdue", label: "Overdue", hint: "Open tasks past their due date" },
  { id: "soon", label: "Due soon", hint: "Open tasks due today or in the next three days" },
  { id: "blocked", label: "Blocked", hint: "Open tasks labelled blocked, or held up by another task" },
];
/** "Due soon" reaches this many days past today (today included). */
export const DUE_SOON_DAYS = 3;

const words = (q: string | undefined | null): string[] => (q ?? "").toLowerCase().split(/\s+/).filter(Boolean);

// A task is replaced, never edited, when it changes, so its search text can be remembered per object.
const haystacks = new WeakMap<Task, string>();
function haystack(t: Task): string {
  let h = haystacks.get(t);
  if (h === undefined) {
    h = [t.title, t.notes, ...t.labels, t.assigneeLabel ?? ""].join("\n").toLowerCase();
    haystacks.set(t, h);
  }
  return h;
}

/** Tasks whose title, notes, labels or assignee name contain every word of `q` (any case). An empty query keeps all. */
export function searchTasks(tasks: Task[], q: string): Task[] {
  const ws = words(q);
  if (!ws.length) return tasks;
  return tasks.filter((t) => { const h = haystack(t); return ws.every((w) => h.includes(w)); });
}

/** Open blockers of a task: the ones that are not done. */
export function openBlockers(t: Pick<Task, "blockedBy">): BlockedBy[] {
  return (t.blockedBy ?? []).filter((b) => !b.done);
}
const hasBlockedLabel = (t: Pick<Task, "labels">): boolean => t.labels.some((l) => l.trim().toLowerCase() === "blocked");

/** Whether the portal says so: `blocked === true`, or an open task in `blockedBy`. Older portals send neither. */
export function blockedByServer(t: Pick<Task, "blocked" | "blockedBy">): boolean {
  return t.blocked === true || openBlockers(t).length > 0;
}
/** Blocked by the portal's data or by a "blocked" label. */
export function isBlocked(t: Pick<Task, "blocked" | "blockedBy" | "labels">): boolean {
  return blockedByServer(t) || hasBlockedLabel(t);
}

/**
 * What another app hears about it: nothing where the board does not know (no word from the portal and no "blocked" label), and
 * never that a finished task is held up.
 */
export function blockedFacts(t: Pick<Task, "blocked" | "blockedBy" | "labels" | "column">, doneColumn?: string): { blocked?: boolean; blockedBy?: string[] } {
  const known = t.blocked !== undefined || t.blockedBy !== undefined || hasBlockedLabel(t);
  if (!known) return {};
  const blocked = t.column !== doneColumn && isBlocked(t), by = blocked ? openBlockers(t).map((b) => b.title) : [];
  return { blocked, ...(by.length ? { blockedBy: by } : {}) };
}

export function isOverdue(t: Pick<Task, "due">, today: string): boolean {
  const d = daysUntil(t.due, today);
  return d !== null && d < 0;
}
export function isDueSoon(t: Pick<Task, "due">, today: string, days = DUE_SOON_DAYS): boolean {
  const d = daysUntil(t.due, today);
  return d !== null && d >= 0 && d <= days;
}

/** Whether a task passes one quick filter. A task in the done column is finished work: it is never overdue, due soon or blocked. */
export function matchesQuick(t: Task, q: Quick, today: string, doneColumn?: string): boolean {
  if (doneColumn && t.column === doneColumn) return false;
  if (q === "overdue") return isOverdue(t, today);
  if (q === "soon") return isDueSoon(t, today);
  return isBlocked(t);
}

/** Tasks passing any of the chosen filters (they add up: Overdue and Blocked shows both). None chosen keeps all. */
export function applyQuick(tasks: Task[], quick: Quick[], today: string, doneColumn?: string): Task[] {
  if (!quick.length) return tasks;
  return tasks.filter((t) => quick.some((q) => matchesQuick(t, q, today, doneColumn)));
}

export function quickCounts(tasks: Task[], today: string, doneColumn?: string): Record<Quick, number> {
  const out: Record<Quick, number> = { overdue: 0, soon: 0, blocked: 0 };
  for (const t of tasks) for (const q of QUICK_FILTERS) if (matchesQuick(t, q.id, today, doneColumn)) out[q.id]++;
  return out;
}

export function toggleQuick(cur: Quick[], q: Quick): Quick[] {
  return cur.includes(q) ? cur.filter((x) => x !== q) : [...cur, q];
}
