import { isTeamWorkspace } from "@mini/types/workspace";
import { dayString } from "./days";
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
/** An answer to one of a project's own questions (questions.ts). `asked`: the question as it read when it was answered. */
export interface Answered { asked: string; text: string }
/** The first line of a check-in that also has answers. Versions before 0.14 know no such line and show the whole text as it is, so they never take an answer for a blocker. */
export const WITH_ANSWERS = "# Check-in";
/** A line of a person's own that reads like a heading is kept apart from the real ones, the way Markdown does it: "\\## like this". */
const guarded = (text: string): string => text.replace(/^(\\*)(?=#{1,6}(?:\s|$))/gm, "\\$1");
/** A check-in as text. `answers`: those left empty leave no trace, and without any the text is what it always was. checkinBody.ts reads it back. */
export function markdown(d: Pick<Draft, "done" | "next" | "blockers"> & { answers?: readonly Answered[] }): string {
  const answers = (d.answers ?? []).filter(a => a.text.trim()), own = (text: string) => { const t = text.trim() || "None"; return answers.length ? guarded(t) : t; };
  const usual = `## Completed\n${own(d.done)}\n\n## Up next\n${own(d.next)}\n\n## Blockers\n${own(d.blockers)}`;
  return answers.length ? [WITH_ANSWERS, usual, ...answers.map(a => `## ${a.asked}\n${own(a.text)}`)].join("\n\n") : usual;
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
  // Without the Board the host names the action it looked for, which says nothing to a person.
  if (/^No installed app provides teamboard\./.test(x?.message ?? "")) return "The Board app isn't in Mini here, so its tasks can't be counted. You can add it from the Library.";
  if (/^Could not reach the Mini host/i.test(x?.message ?? "")) return "Mini did not answer. Wait a moment, then try again.";
  // What the network library said comes after the host's colon ("timeout: global"); it says nothing to a person.
  if (x?.code === "upstream_error" || x?.code === "network_error" || /^Could not reach the portal/i.test(x?.message ?? "")) return "The portal could not be reached. Check your connection, then try again.";
  return x?.message ?? String(e);
}
export const healthLabel = (h: Health) => h === "on_track" ? "On track" : h === "at_risk" ? "At risk" : "Off track";

export type SourceId = "board" | "schedule" | "agent" | "focus" | "notes";
export type Bucket = "done" | "today" | "blockers";
/**
 * `line`: what is written for it, when that is more than its title. `rest`: an open task that is not likely to be next, and
 * `whole`: a whole note. Both wait behind a press.
 */
export interface Candidate { key: string; source: SourceId; bucket: Bucket; title: string; detail?: string; line?: string; rest?: true; /** A run that says when it ended. */ at?: number; whole?: true }
export const sourceLabel: Record<SourceId, string> = { board: "Board", schedule: "Schedule", agent: "Agent runs", focus: "Focus sessions", notes: "Notes" };
const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
/** Never ends in half a character: neither the Portal nor this device keeps words that hold one. */
export const cut = (s: string, max: number): string => s.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
export const oneLine = (s: string, max = 140) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > max ? `${cut(t, max - 1)}…` : t; };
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
    return [{ key: `agent:${str(r.id)}`, source: "agent", bucket: "done", title: oneLine(str(r.title)), detail: "Agent run", ...(at === undefined ? {} : { at }) }];
  }).slice(0, 10);
}
export function noteCandidates(out: unknown, since: number): Candidate[] | null {
  const notes = rec(out)?.notes; if (!Array.isArray(notes)) return null;
  return notes.flatMap((x): Candidate[] => {
    const n = rec(x); if (!n || !str(n.id)) return [];
    const at = num(n.updatedAt) ?? num(n.createdAt);
    if (at !== undefined && at <= since) return [];
    const title = str(n.title) || str(n.text).split("\n")[0]; if (!title) return [];
    return [{ key: `notes:${str(n.id)}`, source: "notes", bucket: "today", title: oneLine(title), detail: "Note", whole: true }];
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
