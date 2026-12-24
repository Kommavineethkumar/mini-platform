// "What is holding the release" (Labs, this app's `labsWhatHolds` setting, off by default). The tasks and sign-offs behind the
// counts of Release gates, each once under its strongest reason. Pure: HoldingList.tsx draws it.
//
// It goes by the rules of `readiness()` in core.ts, so the two never disagree: an unfinished task is blocked, overdue or just
// unfinished, a high-risk task without approval counts even when it is finished, and a sign-off counts until it is reviewed.
import { doneTask, isBlocked, overdue, readiness, type Signoff, type Task } from "./core";

export type Why = "blocked" | "overdue" | "unapproved" | "signoff" | "unfinished";
export interface Holding {
  key: string; why: Why; title: string;
  /** The task to open on the Board; a sign-off has none. */
  task?: string;
  /** Every reason it stands in the way, the strongest first, in words. */
  reasons: string[];
  who?: string;
}
export interface InTheWay {
  ready: boolean; total: number;
  /** Blocked, overdue (the latest first), high risk without approval, then sign-offs. */
  main: Holding[];
  /** Tasks with nothing against them but that they are not finished. */
  unfinished: Holding[];
}

const text = (v: unknown): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "");
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Whole days between a due date and today, both calendar dates; null for a date that cannot be read. */
export function daysLate(due: string | null | undefined, today: string): number | null {
  const at = (v: string) => (/^\d{4}-\d{2}-\d{2}/.test(v) ? Date.parse(`${v.slice(0, 10)}T00:00:00Z`) : NaN);
  const days = Math.round((at(today) - at(due ?? "")) / 86_400_000);
  return Number.isFinite(days) ? days : null;
}

/** Who has the task, when the board gives a name. An address (`user:…`, `bot:…`) is not one. */
export function whoHas(task: Task): string | undefined {
  const label = text((task as { assigneeLabel?: unknown }).assigneeLabel);
  if (label) return label;
  const name = text(task.assignee).replace(/^agent:/, "");
  return name && !/^(user|bot):/.test(name) ? name : undefined;
}

/** The unfinished tasks it waits on, when the board names them. */
export function waitsOn(task: Task): string[] {
  const by = (task as { blockedBy?: unknown }).blockedBy;
  return !Array.isArray(by) ? [] : by.flatMap((b: { title?: unknown; done?: unknown } | null) => (b && b.done !== true && text(b.title) ? [text(b.title)] : []));
}

/** "waiting on “Keys” and “Budget”", when the board names what a blocked task waits on; else nothing. */
export function waitWords(task: Task): string {
  const on = waitsOn(task), more = on.length - 2;
  return on.length ? `waiting on ${on.slice(0, 2).map(t => `“${t}”`).join(more > 0 ? ", " : " and ")}${more > 0 ? ` and ${more} more` : ""}` : "";
}

function taskReasons(task: Task, doneColumn: string, today: string): { why: Why; reasons: string[] } | null {
  const finished = doneTask(task, doneColumn), found: [Why, string][] = [];
  if (!finished && isBlocked(task)) {
    const on = waitWords(task);
    found.push(["blocked", on ? `Blocked, ${on}` : "Blocked"]);
  }
  if (overdue(task, today, doneColumn)) {
    const late = daysLate(task.due, today);
    found.push(["overdue", late ? `${count(late, "day")} late` : "Overdue"]);
  }
  // The rule for high risk and approval lives in readiness(), so it is asked about this one task.
  if (readiness([task], [], doneColumn, today).unapproved) found.push(["unapproved", `High risk, not approved${finished ? " (finished)" : ""}`]);
  const first = found[0];
  if (first) return { why: first[0], reasons: found.map(([, words]) => words) };
  return finished ? null : { why: "unfinished", reasons: ["Not finished"] };
}

export function inTheWay(tasks: readonly Task[], signoffs: readonly Signoff[], doneColumn: string, today: string): InTheWay {
  const by: Record<Why, Holding[]> = { blocked: [], overdue: [], unapproved: [], signoff: [], unfinished: [] };
  const late = new Map<Holding, number>();
  for (const task of tasks) {
    const found = taskReasons(task, doneColumn, today);
    if (!found) continue;
    const row: Holding = { key: `task:${task.id}`, why: found.why, title: text(task.title) || "Untitled task", task: task.id, reasons: found.reasons, who: whoHas(task) };
    late.set(row, daysLate(task.due, today) ?? 0);
    by[found.why].push(row);
  }
  by.overdue.sort((a, b) => (late.get(b) ?? 0) - (late.get(a) ?? 0));
  for (const s of signoffs) if (!s.reviewedAt) by.signoff.push({ key: `sign:${s.id}`, why: "signoff", title: text(s.title) || "Untitled sign-off", reasons: [text(s.waits) || "Sign-off still open"] });
  return { ready: readiness([...tasks], [...signoffs], doneColumn, today).ready, total: tasks.length,
    main: [...by.blocked, ...by.overdue, ...by.unapproved, ...by.signoff], unfinished: by.unfinished };
}

const NUMBERS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
const NAMES: [Why, string, string][] = [["blocked", "blocked task", "blocked tasks"], ["overdue", "overdue task", "overdue tasks"],
  ["unapproved", "high-risk task without approval", "high-risk tasks without approval"], ["unfinished", "unfinished task", "unfinished tasks"], ["signoff", "open sign-off", "open sign-offs"]];

/** "Two things stand in the way: 1 blocked task and 1 open sign-off." */
export function holdingSentence(list: InTheWay): string {
  const rows = [...list.main, ...list.unfinished], n = rows.length;
  if (list.ready) return "Nothing stands in the way of this release.";
  if (!n) return "This milestone has no tasks yet, so there is nothing to go by.";
  const parts = NAMES.flatMap(([why, one, many]) => { const k = rows.filter(r => r.why === why).length; return k ? [count(k, one, many)] : []; });
  const last = parts.pop();
  return `${NUMBERS[n] ?? n} ${n === 1 ? "thing stands" : "things stand"} in the way: ${parts.length ? `${parts.join(", ")} and ` : ""}${last}.${list.total ? "" : " This milestone has no tasks yet."}`;
}

/** Said once a task has more than one reason, since the counts above the list then add up to more than the list. */
export const isSharedReason = (list: InTheWay) => list.main.some(r => r.reasons.length > 1);

/** The muted line of a row: its reasons and who has it. The unfinished tasks stand under that name already. */
export const rowWords = (row: Holding) => [...(row.why === "unfinished" ? [] : row.reasons), ...(row.who ? [row.who] : [])].join(" · ");

export function holdingText(list: InTheWay, milestone: string): string {
  const rows = [...list.main, ...list.unfinished].map(r => `- ${r.title} (${[...r.reasons, ...(r.who ? [r.who] : [])].join("; ")})`);
  return [`What is holding ${text(milestone) || "the release"}`, holdingSentence(list), ...(rows.length ? ["", ...rows] : [])].join("\n");
}
