export type Health = "on_track" | "at_risk" | "off_track";
export interface Task { id: string; title: string; column: string; columnId?: string; due?: string | null; blocked?: boolean; labels?: string[]; milestoneId?: string | null; fields?: Record<string, unknown>; assignee?: unknown; risk?: string; approvalStatus?: string; approval_status?: string }
export interface Draft { done: string; next: string; blockers: string; suggestedHealth: Health }
export interface Signoff { id: string; title: string; reviewedAt: number | null; reviewer?: string }
export interface Update { id: string; health: Health; title?: string; body: string; createdAt: number; author?: { name: string } }
export interface Milestone { id: string; title: string; status?: string }
export const bare = (id?: string | null) => (id ?? "").split("/").pop() ?? "";
export const personal = (c: Context) => !c.account || !c.workspace || c.workspace.startsWith("local:");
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
  const unapproved = highRisk.filter(t => t.approvalStatus !== "approved" && t.approval_status !== "approved" && !(t.labels ?? []).some(l => l.toLowerCase() === "approved"));
  const result = { total: tasks.length, done: tasks.length - open.length, blocked: open.filter(isBlocked).length, overdue: open.filter(t => overdue(t, today, doneColumn)).length, unapproved: unapproved.length, unsigned: signoffs.filter(s => !s.reviewedAt).length };
  return { ...result, ready: result.total > 0 && result.done === result.total && !result.blocked && !result.overdue && !result.unapproved && !result.unsigned };
}
export function explain(e: unknown): string {
  const x = e as { message?: string; code?: string; detail?: { reason?: string; code?: string; paths?: string[] } } | null;
  if (x?.code === "secret_detected" || x?.detail?.reason === "secret_detected" || x?.detail?.code === "secret_detected") return `The portal found what looks like a secret${x.detail?.paths?.length ? ` in ${x.detail.paths.slice(0, 3).join(", ")}` : ""}. Remove it and try again.`;
  return x?.message ?? String(e);
}
export const healthLabel = (h: Health) => h === "on_track" ? "On track" : h === "at_risk" ? "At risk" : "Off track";
