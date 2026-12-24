import { isTeamWorkspace } from "@mini/types/workspace";
import { dayString } from "./days";
export type Health = "on_track" | "at_risk" | "off_track";
export interface Task { id: string; title: string; column: string; columnId?: string; due?: string | null; blocked?: boolean; labels?: string[]; milestoneId?: string | null; fields?: Record<string, unknown>; assignee?: unknown; risk?: string; approvalStatus?: string; updatedAt?: number }
export interface Draft { done: string; next: string; blockers: string; suggestedHealth: Health }
export interface Signoff { id: string; title: string; reviewedAt: number | null; reviewer?: string }
export interface Update { id: string; health: Health; title?: string; body: string; createdAt: number; author?: { name: string } }
export interface Milestone { id: string; title: string; status?: string }
export const bare = (id?: string | null) => (id ?? "").split("/").pop() ?? "";
export const personal = (c: Context) => !isTeamWorkspace(c);
export interface Context { account?: string; org?: string; workspace: string; project?: string }
export const scopeKey = (c: Context) => [c.account ?? "local", c.workspace, c.project ?? ""].map(encodeURIComponent).join(":");
export const doneTask = (t: Task, doneColumn = "done") => (t.columnId ?? t.column).toLowerCase() === doneColumn.toLowerCase();
export const isBlocked = (t: Task) => !!t.blocked || (t.labels ?? []).some(l => l.toLowerCase() === "blocked");
export const overdue = (t: Task, today: string, doneColumn = "done") => !doneTask(t, doneColumn) && !!t.due && t.due.slice(0, 10) < today;
export function markdown(d: Pick<Draft, "done" | "next" | "blockers">): string {
  return `## Completed\n${d.done.trim() || "None"}\n\n## Up next\n${d.next.trim() || "None"}\n\n## Blockers\n${d.blockers.trim() || "None"}`;
}
export function readiness(tasks: Task[], signoffs: Signoff[], doneColumn = "done", today = dayString(Date.now())) {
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

export type SourceId = "board" | "agent" | "focus" | "notes";
export type Bucket = "done" | "today" | "blockers";
/** `line`: what is written for it, when that is more than its title. `rest`: an open task that is not likely to be next. */
export interface Candidate { key: string; source: SourceId; bucket: Bucket; title: string; detail?: string; line?: string; rest?: boolean }
export const sourceLabel: Record<SourceId, string> = { board: "Board", agent: "Agent runs", focus: "Focus sessions", notes: "Notes" };
const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
export const oneLine = (s: string, max = 140) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };
/**
 * What was made since a moment (`since`, in ms). A parser returns null when the payload has an unexpected shape (source
 * unavailable). An item that does not say when it is from is kept: these are only offered, never written unasked.
 */
export function runCandidates(out: unknown, since: number): Candidate[] | null {
  const runs = rec(out)?.runs; if (!Array.isArray(runs)) return null;
  return runs.flatMap((x): Candidate[] => {
    const r = rec(x); if (!r || r.status !== "done" || !str(r.id) || !str(r.title)) return [];
    const at = num(r.endedAt) ?? num(r.startedAt);
    if (at !== undefined && at <= since) return [];
    return [{ key: `agent:${str(r.id)}`, source: "agent", bucket: "done", title: oneLine(str(r.title)), detail: "Agent run" }];
  }).slice(0, 10);
}
export function focusCandidates(out: unknown, since: number): Candidate[] | null {
  const digests = rec(out)?.digests; if (!Array.isArray(digests)) return null;
  return digests.flatMap((x): Candidate[] => {
    const d = rec(x); if (!d || !str(d.id) || !str(d.title) || Date.parse(str(d.completedAt)) <= since) return [];
    const m = num(d.focusedMin);
    return [{ key: `focus:${str(d.id)}`, source: "focus", bucket: "done", title: oneLine(str(d.title)), detail: m !== undefined ? `${Math.round(m)} min focused` : "Focus session" }];
  }).slice(0, 10);
}
export function noteCandidates(out: unknown, since: number): Candidate[] | null {
  const notes = rec(out)?.notes; if (!Array.isArray(notes)) return null;
  return notes.flatMap((x): Candidate[] => {
    const n = rec(x); if (!n || !str(n.id)) return [];
    const at = num(n.updatedAt) ?? num(n.createdAt);
    if (at !== undefined && at <= since) return [];
    const title = str(n.title) || str(n.text).split("\n")[0]; if (!title) return [];
    return [{ key: `notes:${str(n.id)}`, source: "notes", bucket: "today", title: oneLine(title), detail: "Note" }];
  }).slice(0, 8);
}
/** Structured Done · Today · Blockers draft from the chosen candidates. */
export function composeDraft(items: Candidate[]): Draft {
  const lines = (b: Bucket) => items.filter(i => i.bucket === b).map(i => `- ${b === "done" ? i.title : i.line ?? i.title}`).join("\n");
  const blockers = items.filter(i => i.bucket === "blockers");
  return { done: lines("done"), next: lines("today"), blockers: lines("blockers"), suggestedHealth: blockers.some(i => i.source === "board" && i.detail?.startsWith("Blocked")) ? "off_track" : blockers.length || items.some(i => i.detail?.startsWith("Was due")) ? "at_risk" : "on_track" };
}
/** Only Team board items start selected, without the open tasks that are not likely to be next; other sources are opt-in. */
export const selectedByDefault = (c: Candidate) => c.source === "board" && !c.rest;
/** Append composed lines to existing text, skipping lines already present. Never removes typed text. */
export function mergeDraft(existing: Pick<Draft, "done" | "next" | "blockers">, add: Pick<Draft, "done" | "next" | "blockers">): Pick<Draft, "done" | "next" | "blockers"> {
  const join = (a: string, b: string) => {
    const have = new Set(a.split("\n").map(l => l.trim()).filter(Boolean));
    const fresh = b.split("\n").filter(l => l.trim() && !have.has(l.trim()));
    return [a.replace(/\s+$/, ""), ...fresh].filter(Boolean).join("\n");
  };
  return { done: join(existing.done, add.done), next: join(existing.next, add.next), blockers: join(existing.blockers, add.blockers) };
}
