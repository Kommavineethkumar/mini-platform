// Pure logic of the Team board: types, ids, filters, ordering, due dates and the worker's views of a task.
// No DOM and no host calls in here, so the UI, the worker and the tests share it.

export interface Column { id: string; name: string }
export type Assignee = { kind: "user"; id: string; name: string; email?: string } | { kind: "agent"; name: string } | null;
/** What the portal accepts for an assignee. */
export type AssigneeIn = { kind: "user"; id: string } | { kind: "agent"; name: string };

export interface Task {
  id: string;
  boardId: string;
  workspaceId: string;
  projectId: string | null;
  title: string;
  notes: string;
  column: string;
  order: number;
  assignee: Assignee;
  due: string | null;
  labels: string[];
  createdBy: { id: string; name: string };
  via: string | null;
  createdAt: number;
  updatedAt: number;
  commentCount: number;
}
export interface MyTask extends Task {
  scope: { workspace: { id: string; name: string }; project: { id: string; name: string } | null };
  columnName: string;
  done: boolean;
}
export interface Person { id: string; name: string; email: string; role: string }
export interface Board {
  id: string;
  workspace: { id: string; name: string } | null;
  project: { id: string; name: string } | null;
  columns: Column[];
}
export interface BoardData { board: Board; tasks: Task[]; people: Person[]; can: { write: boolean; delete: boolean; columns: boolean } }
export interface Comment { id: string; taskId: string; author: { id: string; name: string }; via: string | null; body: string; createdAt: number }
export type Filter = "everyone" | "me" | "agents";

export interface Ctx { account?: string; org?: string; workspace: string; project?: string }

// ---------------------------------------------------------------- context

/** Strip the account prefix a host adds to ids ("acct_1/ws_2" -> "ws_2"). */
export function bare(id: string | undefined | null): string {
  if (!id) return "";
  const i = id.lastIndexOf("/");
  return i >= 0 ? id.slice(i + 1) : id;
}

/** A board only exists in an organisation workspace: a portal account and a non-local workspace. */
export function inOrganisation(ctx: Ctx | undefined | null): boolean {
  return !!ctx && !!ctx.account && !!ctx.workspace && !ctx.workspace.startsWith("local:");
}

/** Portal path of the board the context points at: the project's, else the workspace's. */
export function scopeBase(ctx: Ctx): string | null {
  if (!inOrganisation(ctx)) return null;
  const p = bare(ctx.project);
  return p ? `/projects/${encodeURIComponent(p)}` : `/workspaces/${encodeURIComponent(bare(ctx.workspace))}`;
}

// ---------------------------------------------------------------- grouping, filtering, ordering

export function applyFilter(tasks: Task[], filter: Filter, meId: string): Task[] {
  if (filter === "me") return tasks.filter((t) => t.assignee?.kind === "user" && t.assignee.id === meId);
  if (filter === "agents") return tasks.filter((t) => t.assignee?.kind === "agent");
  return tasks;
}

/** Tasks per column id, each list ordered by `order`. Tasks in an unknown column are dropped. */
export function groupByColumn(columns: Column[], tasks: Task[]): Record<string, Task[]> {
  const out: Record<string, Task[]> = {};
  for (const c of columns) out[c.id] = [];
  for (const t of tasks) out[t.column]?.push(t);
  for (const c of columns) out[c.id]!.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
  return out;
}

/**
 * The same placement the portal does: remove the task, insert it at `index` (clamped, default the end) in
 * `column`, renumber the two columns it touches. Used to show a drop at once, before the portal answers.
 */
export function moveLocal(tasks: Task[], id: string, column: string, index?: number): Task[] {
  const moving = tasks.find((t) => t.id === id);
  if (!moving) return tasks;
  const bySort = (a: Task, b: Task) => a.order - b.order || a.createdAt - b.createdAt;
  const dest = tasks.filter((t) => t.column === column && t.id !== id).sort(bySort);
  const at = index === undefined ? dest.length : Math.max(0, Math.min(index, dest.length));
  dest.splice(at, 0, { ...moving, column });
  const renumbered = new Map<string, Task>();
  dest.forEach((t, i) => renumbered.set(t.id, { ...t, order: i }));
  if (moving.column !== column) {
    tasks.filter((t) => t.column === moving.column && t.id !== id).sort(bySort).forEach((t, i) => renumbered.set(t.id, { ...t, order: i }));
  }
  return tasks.map((t) => renumbered.get(t.id) ?? t);
}

/** Position for a drop at pointer height `y`, given the vertical midpoints of the column's other cards, top to bottom. */
export function indexFromY(mids: number[], y: number): number {
  let i = 0;
  while (i < mids.length && y > mids[i]!) i++;
  return i;
}

// ---------------------------------------------------------------- people, assignees, labels

export function assigneeName(a: Assignee): string {
  return a ? a.name : "Unassigned";
}

/** Value of the assignee `<select>`: `""`, `user:<id>`, `agent:<name>`. */
export function assigneeValue(a: Assignee): string {
  return !a ? "" : a.kind === "user" ? `user:${a.id}` : `agent:${a.name}`;
}
export function assigneeFromValue(v: string): AssigneeIn | null {
  if (v.startsWith("user:") && v.length > 5) return { kind: "user", id: v.slice(5) };
  if (v.startsWith("agent:") && v.length > 6) return { kind: "agent", name: v.slice(6) };
  return null;
}

/** Agent names already on the board, for the picker. */
export function agentNames(tasks: Task[]): string[] {
  return [...new Set(tasks.flatMap((t) => (t.assignee?.kind === "agent" ? [t.assignee.name] : [])))].sort((a, b) => a.localeCompare(b));
}

export function parseLabels(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(",")) {
    const l = raw.trim();
    if (l && !out.some((x) => x.toLowerCase() === l.toLowerCase())) out.push(l);
  }
  return out;
}

export type PillKind = "ok" | "agent" | "warn" | "danger" | "progress" | "neutral" | "private";
/** Label colour: a few well-known words get a meaning, everything else is neutral. */
export function labelKind(label: string): PillKind {
  const l = label.trim().toLowerCase();
  if (l === "agent") return "agent";
  if (l === "high risk" || l === "bug" || l === "blocked" || l === "urgent") return "danger";
  if (l === "waiting" || l === "needs approval") return "warn";
  if (l === "verified" || l === "done" || l === "shipped") return "ok";
  return "neutral";
}

/** The portal's own `assignee` filter for the words it understands (`me`, `unassigned`, `agents`, `agent:<name>`); otherwise undefined. */
export function serverAssignee(input: string): string | undefined {
  const s = input.trim();
  const l = s.toLowerCase();
  if (l === "me" || l === "myself") return "me";
  if (l === "unassigned" || l === "none" || l === "nobody") return "unassigned";
  if (l === "agents") return "agents";
  if (l.startsWith("agent:") && s.slice(6).trim()) return `agent:${s.slice(6).trim()}`;
  if (l.startsWith("user:") && s.slice(5).trim()) return `user:${s.slice(5).trim()}`;
  return undefined;
}

/**
 * Resolves what an agent typed into an assignee: `me`, `unassigned`/`none`/empty, `agent:<name>`, an email, a full name,
 * or a first name that is unique on the board. `undefined` means "leave as is".
 */
export function resolveAssignee(input: unknown, people: Person[], meId: string): AssigneeIn | null | undefined {
  if (input === undefined) return undefined;
  if (input === null) return null;
  if (typeof input === "object") {
    const o = input as { kind?: unknown; id?: unknown; name?: unknown };
    if (o.kind === "agent" && typeof o.name === "string" && o.name.trim()) return { kind: "agent", name: o.name.trim() };
    if (o.kind === "user" && typeof o.id === "string") return { kind: "user", id: o.id };
    throw new Error('"assignee" must be a name, an email, "me", "agent:<name>" or "unassigned".');
  }
  if (typeof input !== "string") throw new Error('"assignee" must be a string.');
  const s = input.trim();
  const l = s.toLowerCase();
  if (!s || l === "unassigned" || l === "none" || l === "nobody") return null;
  if (l === "me" || l === "myself") return { kind: "user", id: meId };
  if (l.startsWith("agent:")) {
    const name = s.slice(6).trim();
    if (!name) throw new Error('Say which agent: "agent:<name>".');
    return { kind: "agent", name };
  }
  const exact = people.filter((p) => p.email.toLowerCase() === l || p.name.toLowerCase() === l);
  const found = exact.length ? exact : people.filter((p) => p.name.toLowerCase().split(/\s+/)[0] === l);
  if (found.length === 1) return { kind: "user", id: found[0]!.id };
  const names = people.map((p) => p.name).join(", ") || "nobody";
  if (found.length > 1) throw new Error(`More than one person matches "${s}". Use an email address. People on this board: ${names}.`);
  throw new Error(`There is nobody called "${s}" on this board. People on this board: ${names}. Use "agent:<name>" for an agent.`);
}

// ---------------------------------------------------------------- dates

const DAY = 86_400_000;
/** `YYYY-MM-DD` of a local date. */
export function dayString(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function dayNumber(s: string): number {
  const [y, m, d] = s.split("-").map(Number);
  return Math.round(Date.UTC(y!, m! - 1, d!) / DAY);
}

export type DueTone = "overdue" | "today" | "soon" | "later";
/** "Due today", "Due tomorrow", "Overdue 2 d" (then wk, mo), "Due Fri", "Due Dec 3". `today` is the local `YYYY-MM-DD`. */
export function dueInfo(due: string | null | undefined, today: string): { label: string; tone: DueTone } | null {
  if (!due || !/^\d{4}-\d{2}-\d{2}$/.test(due)) return null;
  const diff = dayNumber(due) - dayNumber(today);
  if (diff < 0) {
    const n = -diff;
    return { label: n < 14 ? `Overdue ${n} d` : n < 90 ? `Overdue ${Math.round(n / 7)} wk` : `Overdue ${Math.round(n / 30)} mo`, tone: "overdue" };
  }
  if (diff === 0) return { label: "Due today", tone: "today" };
  if (diff === 1) return { label: "Due tomorrow", tone: "soon" };
  const [y, m, d] = due.split("-").map(Number);
  const date = new Date(Date.UTC(y!, m! - 1, d!));
  if (diff < 7) return { label: `Due ${date.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })}`, tone: "soon" };
  return { label: `Due ${date.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}`, tone: "later" };
}

// ---------------------------------------------------------------- what agents see

export interface SlimTask {
  id: string;
  title: string;
  notes?: string;
  column: string;
  columnId: string;
  assignee: string | null;
  due: string | null;
  labels: string[];
  comments: number;
  createdBy: string;
  updatedAt: number;
}

/** A task as the list action returns it: names instead of ids, `agent:<name>` for agents. */
export function slimTask(t: Task, columns: Column[], notesMax = 600): SlimTask {
  const out: SlimTask = {
    id: t.id,
    title: t.title,
    column: columns.find((c) => c.id === t.column)?.name ?? t.column,
    columnId: t.column,
    assignee: !t.assignee ? null : t.assignee.kind === "agent" ? `agent:${t.assignee.name}` : t.assignee.name,
    due: t.due,
    labels: t.labels,
    comments: t.commentCount,
    createdBy: t.createdBy.name,
    updatedAt: t.updatedAt,
  };
  if (t.notes) out.notes = t.notes.length > notesMax ? `${t.notes.slice(0, notesMax)}…` : t.notes;
  return out;
}

/** Column id for what a person or agent typed: an id (`doing`) or a name (`In progress`), any case. */
export function resolveColumn(columns: Column[], input: unknown): string | undefined {
  if (input === undefined || input === null || input === "") return undefined;
  if (typeof input !== "string") throw new Error('"column" must be a string.');
  const l = input.trim().toLowerCase();
  const hit = columns.find((c) => c.id.toLowerCase() === l) ?? columns.find((c) => c.name.toLowerCase() === l);
  if (!hit) throw new Error(`This board has no column "${input}". Columns: ${columns.map((c) => c.name).join(", ")}.`);
  return hit.id;
}

/** Words for people. Server messages are plain already and kept. */
export function explain(e: unknown): string {
  const code = (e as { code?: string })?.code;
  const msg = ((e as { message?: string })?.message ?? String(e)).trim();
  switch (code) {
    case "capability_not_granted":
    case "capability_not_declared":
      return "Team board is not allowed to reach your organisation's portal. Reinstall it, or allow portal access in the app's settings.";
    case "unauthenticated": return "Your sign-in to the portal has expired. Sign in again under Settings › Accounts.";
    case "network_error":
    case "upstream_error": return "The portal could not be reached. Check your connection and try again.";
    case "timeout": return "That took too long. Try again.";
    case "not_found": return msg && !/^not found\.?$/i.test(msg) ? msg : "That no longer exists. It may have been deleted, or you may not have access to it any more.";
    case "forbidden": return msg && msg !== "forbidden" ? msg : "You can view this board but not change it.";
    case "request_denied": return "That change was not allowed.";
    case "request_expired": return "Nobody answered the approval request in time.";
    default: return msg || "Something went wrong. Try again.";
  }
}
