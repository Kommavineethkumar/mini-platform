import { isTeamWorkspace } from "@mini/types/workspace";
export type Health = "on_track" | "at_risk" | "off_track";
export interface Task { id: string; title: string; column: string; columnId?: string; due?: string | null; blocked?: boolean; labels?: string[]; milestoneId?: string | null; fields?: Record<string, unknown>; assignee?: unknown; risk?: string; approvalStatus?: string; updatedAt?: number }
export interface Draft { done: string; next: string; blockers: string; suggestedHealth: Health }
/** `waits`: why it still waits, when there is more to say than that it does (a shared checklist, signoffs.ts). */
export interface Signoff { id: string; title: string; reviewedAt: number | null; reviewer?: string; waits?: string }
export interface Update { id: string; health: Health; title?: string; body: string; createdAt: number; author?: { name: string } }
export interface Milestone { id: string; title: string; status?: string }
export const bare = (id?: string | null) => (id ?? "").split("/").pop() ?? "";
export const personal = (c: Context) => !isTeamWorkspace(c);
export interface Context { account?: string; org?: string; workspace: string; project?: string }
export const scopeKey = (c: Context) => [c.account ?? "local", c.workspace, c.project ?? ""].map(encodeURIComponent).join(":");
export const doneTask = (t: Task, doneColumn = "done") => (t.columnId ?? t.column).toLowerCase() === doneColumn.toLowerCase();
export const isBlocked = (t: Task) => !!t.blocked || (t.labels ?? []).some(l => l.toLowerCase() === "blocked");
export const overdue = (t: Task, today: string, doneColumn = "done") => !doneTask(t, doneColumn) && !!t.due && t.due.slice(0, 10) < today;
export function draft(tasks: Task[], doneColumn = "done", today = new Date().toISOString().slice(0, 10)): Draft {
  const lines = (ts: Task[]) => ts.map(t => `- ${t.title}`).join("\n");
  const blockers = tasks.filter(t => !doneTask(t, doneColumn) && (isBlocked(t) || overdue(t, today, doneColumn)));
  return { done: lines(tasks.filter(t => doneTask(t, doneColumn))), next: lines(tasks.filter(t => !doneTask(t, doneColumn) && !blockers.includes(t))), blockers: lines(blockers), suggestedHealth: blockers.some(isBlocked) ? "off_track" : blockers.length ? "at_risk" : "on_track" };
}
export function markdown(d: Pick<Draft, "done" | "next" | "blockers">): string {
  return `## Completed\n${d.done.trim() || "None"}\n\n## Up next\n${d.next.trim() || "None"}\n\n## Blockers\n${d.blockers.trim() || "None"}`;
}
export function readiness(tasks: Task[], signoffs: Signoff[], doneColumn = "done", today = new Date().toISOString().slice(0, 10)) {
  const open = tasks.filter(t => !doneTask(t, doneColumn));
  const highRisk = tasks.filter(t => t.risk === "high" || (t.labels ?? []).some(l => l.toLowerCase() === "high risk"));
  const unapproved = highRisk.filter(t => t.approvalStatus !== "approved" && !(t.labels ?? []).some(l => l.toLowerCase() === "approved"));
  const result = { total: tasks.length, done: tasks.length - open.length, blocked: open.filter(isBlocked).length, overdue: open.filter(t => overdue(t, today, doneColumn)).length, unapproved: unapproved.length, unsigned: signoffs.filter(s => !s.reviewedAt).length };
  return { ...result, ready: result.total > 0 && result.done === result.total && !result.blocked && !result.overdue && !result.unapproved && !result.unsigned };
}
export function explain(e: unknown): string {
  const x = e as { message?: string; code?: string; detail?: { reason?: string; code?: string; paths?: string[] } } | null;
  if (x?.code === "secret_detected" || x?.detail?.reason === "secret_detected" || x?.detail?.code === "secret_detected") return `The portal found what looks like a secret${x.detail?.paths?.length ? ` in ${x.detail.paths.slice(0, 3).join(", ")}` : ""}. Remove it and try again.`;
  return x?.message ?? String(e);
}
export const healthLabel = (h: Health) => h === "on_track" ? "On track" : h === "at_risk" ? "At risk" : "Off track";

export type SourceId = "board" | "schedule" | "agent" | "focus" | "notes";
export type Bucket = "done" | "today" | "blockers";
export interface Candidate { key: string; source: SourceId; bucket: Bucket; title: string; detail?: string; /** When it was finished (or, on Board, last changed), where the app says. */ at?: number; /** A whole note: listed after the to-dos, and folded away while there are any. */ whole?: true }
export const sourceLabel: Record<SourceId, string> = { board: "Board", schedule: "Schedule", agent: "Agent runs", focus: "Focus sessions", notes: "Notes" };
const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const oneLine = (s: string, max = 140) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };
/** Parsers return null when the payload has an unexpected shape (source unavailable). */
export function boardCandidates(tasks: unknown, doneColumn = "done", today = new Date().toISOString().slice(0, 10)): Candidate[] | null {
  if (!Array.isArray(tasks)) return null;
  return tasks.flatMap((x): Candidate[] => {
    const t = rec(x); if (!t || !str(t.title) || !str(t.id)) return [];
    // Only the title and id are checked above: a board row can lack a column, labels or a due date, or carry odd ones.
    const task = { ...t, column: typeof t.column === "string" ? t.column : "", columnId: typeof t.columnId === "string" ? t.columnId : undefined, labels: Array.isArray(t.labels) ? t.labels.filter(l => typeof l === "string") : [], due: typeof t.due === "string" ? t.due : null } as unknown as Task;
    const bucket: Bucket = doneTask(task, doneColumn) ? "done" : isBlocked(task) || overdue(task, today, doneColumn) ? "blockers" : "today";
    const at = bucket === "done" ? num(t.updatedAt) : undefined;
    return [{ key: `board:${task.id}`, source: "board", bucket, title: oneLine(task.title), detail: bucket === "blockers" ? (isBlocked(task) ? "Blocked" : "Overdue") : undefined, ...(at === undefined ? {} : { at }) }];
  });
}
export function runCandidates(out: unknown, now = Date.now(), days = 3): Candidate[] | null {
  const runs = rec(out)?.runs; if (!Array.isArray(runs)) return null;
  return runs.flatMap((x): Candidate[] => {
    const r = rec(x); if (!r || r.status !== "done" || !str(r.id) || !str(r.title)) return [];
    const at = num(r.endedAt) ?? num(r.startedAt);
    if (at !== undefined && now - at > days * 86_400_000) return [];
    return [{ key: `agent:${str(r.id)}`, source: "agent", bucket: "done", title: oneLine(str(r.title)), detail: "Agent run", ...(at === undefined ? {} : { at }) }];
  }).slice(0, 10);
}
export function noteCandidates(out: unknown): Candidate[] | null {
  const notes = rec(out)?.notes; if (!Array.isArray(notes)) return null;
  return notes.flatMap((x): Candidate[] => {
    const n = rec(x); if (!n || !str(n.id)) return [];
    const title = str(n.title) || str(n.text).split("\n")[0]; if (!title) return [];
    return [{ key: `notes:${str(n.id)}`, source: "notes", bucket: "today", title: oneLine(title), detail: "Note", whole: true }];
  }).slice(0, 8);
}
/** Structured Done · Today · Blockers draft from the chosen candidates. */
export function composeDraft(items: Candidate[]): Draft {
  const lines = (b: Bucket) => items.filter(i => i.bucket === b).map(i => `- ${i.title}`).join("\n");
  const blockers = items.filter(i => i.bucket === "blockers");
  return { done: lines("done"), next: lines("today"), blockers: lines("blockers"), suggestedHealth: blockers.some(i => i.detail === "Blocked") ? "off_track" : blockers.length ? "at_risk" : "on_track" };
}
/** Only Team board items start selected; other sources are opt-in. */
export const selectedByDefault = (c: Candidate) => c.source === "board";
/** Append composed lines to existing text, skipping lines already present. Never removes typed text. */
export function mergeDraft(existing: Pick<Draft, "done" | "next" | "blockers">, add: Pick<Draft, "done" | "next" | "blockers">): Pick<Draft, "done" | "next" | "blockers"> {
  const join = (a: string, b: string) => {
    const have = new Set(a.split("\n").map(l => l.trim()).filter(Boolean));
    const fresh = b.split("\n").filter(l => l.trim() && !have.has(l.trim()));
    return [a.replace(/\s+$/, ""), ...fresh].filter(Boolean).join("\n");
  };
  return { done: join(existing.done, add.done), next: join(existing.next, add.next), blockers: join(existing.blockers, add.blockers) };
}
