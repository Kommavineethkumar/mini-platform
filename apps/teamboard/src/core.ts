// Pure logic of the Team board: types, ids, filters, ordering, due dates and the worker's views of a task.
// No DOM and no host calls in here, so the UI, the worker and the tests share it.
import { homeDates } from "@mini/types/region";
import { addressParts, parseAddress, userAddress, type Address, type TaskAssignee } from "@mini/types";
import { isTeamWorkspace } from "@mini/types/workspace";

export interface Column { id: string; name: string }

/** The start of a text, never ending in half a character: an emoji is two units long, and half of one is nothing the host or a portal takes. */
export const cutTo = (text: string, n: number): string => (text.length > n ? text.slice(0, n).replace(/[\uD800-\uDBFF]$/, "") : text);

// ---------------------------------------------------------------- custom fields (set per organisation, workspace or board)

export type FieldType = "text" | "longtext" | "number" | "select" | "multiselect" | "date" | "person" | "agent" | "checkbox" | "url" | "tags";
export interface FieldOption { id: string; label: string; color: string }
export interface FieldDef {
  id: string;
  name: string;
  type: FieldType;
  description?: string;
  required?: boolean;
  hidden?: boolean;
  options?: FieldOption[];
  default?: unknown;
  min?: number;
  max?: number;
}
/** What the portal stores per type: text/longtext/date/url/person(user id)/agent(name)/select(option id) -> string, number, checkbox -> boolean, multiselect/tags -> string[]. */
export type FieldValue = string | number | boolean | string[] | null | undefined;
export type FieldValues = Record<string, FieldValue>;
export type SettingsLevel = "org" | "workspace" | "project";
/**
 * What the portal accepts for an assignee: a person or a bot by address, or a free-text agent by name (the shape tasks had
 * before addresses, kept until bots are registered: docs/design/company-and-federation.md § 2).
 */
export type AssigneeIn = Address | { kind: "agent"; name: string };

/** `assignee` is a person or a bot; `assigneeLabel` is what to call them (with no address: a free-text agent). */
export interface Task extends TaskAssignee {
  id: string;
  boardId: string;
  workspaceId: string;
  projectId: string | null;
  title: string;
  notes: string;
  column: string;
  order: number;
  due: string | null;
  labels: string[];
  /** Custom field values by field id. Values for hidden or removed fields are kept by the portal and not sent. */
  fields: FieldValues;
  createdBy: { id: string; name: string };
  via: string | null;
  createdAt: number;
  updatedAt: number;
  /** On a personal board, after a change was taken back at `at`: the `updatedAt` it is as it was at. Holds until the next change. */
  asOf?: { at: number; was: number };
  commentCount: number;
  /** Newer portals may say a task is blocked, and by what. Both are optional: an older portal sends neither. */
  blocked?: boolean;
  blockedBy?: BlockedBy[];
  /** The milestone the task counts towards, if any. */
  milestoneId?: string | null;
  /** How risky it is to let an agent run the task. A high risk task needs an approver's yes on an organisation board. */
  risk?: Risk | null;
  approvalStatus?: ApprovalStatus;
  approvedBy?: Approver;
  /** A bot assignee's work (docs/design/company-and-federation.md § 2); absent from older portals and for anyone else. */
  work?: TaskWork | null;
  /**
   * A personal board's task only: who wrote its title and notes, `me` for its owner on the board, else the app or agent whose
   * action wrote them (`app:<id>`, `agent`, `external:<name>`). A bot starts on its own only on a task its owner alone wrote.
   */
  writtenBy?: string[];
  /** A personal board's task only: who gave it its assignee, the same way (`me`, or the app or agent whose action did). */
  assignedVia?: string;
  /** A personal board's task only: the import that made it, and which task of that file it is (bringBoard.ts). */
  brought?: { by: string; key: string };
  /** Who gave the task its assignee: a person, or a lead bot. */
  assignedBy?: Address | null;
  /** The task a lead bot split this one from. */
  parentId?: string | null;
}
export type WorkState = "queued" | "claimed" | "running" | "waiting_owner" | "done" | "failed";
/** `error`: why it failed or waits, as the portal says it to every board reader (a fixed message for `errorCode` or `wait`). */
export interface TaskWork { state: WorkState; wait?: "start" | "approval" | "result" | null; host?: string | null; claimedAt?: number | null; error?: string | null; errorCode?: string | null }
/** A bot its owner registered to take work (`GET /orgs/{org}/bots/members`). */
export interface BotMember { address: Address; name: string; role?: string; acceptsFrom: "owner" | "team" | "org"; mine: boolean; owner?: { id: string; name: string } }

/** Where a bot's work is, in a few words, for a card and the task sheet. */
export function workLabel(w: TaskWork | null | undefined): string | null {
  if (!w) return null;
  switch (w.state) {
    case "queued": return "Queued";
    case "claimed": return "Picked up";
    case "running": return "Working";
    case "done": return "Bot done";
    case "failed": return "Bot failed";
    case "waiting_owner": return w.wait === "result" ? "Report waits for its owner" : w.wait === "approval" ? "Needs its owner's approval" : "Waits for its owner";
  }
}
export const workTone = (w: TaskWork): "ok" | "warn" | "danger" | "agent" | "neutral" =>
  w.state === "done" ? "ok" : w.state === "failed" ? "danger" : w.state === "waiting_owner" ? "warn" : w.state === "queued" ? "neutral" : "agent";

/** A registered bot in the assignee list: its name, whose it is, and "(yours)" for the person's own. */
export function memberLabel(m: BotMember): string {
  return `Bot: ${m.name}${m.mine ? " (yours)" : m.owner?.name ? ` · ${m.owner.name}'s` : ""}`;
}
/**
 * How the portal shows another person's bot while the organisation does not share bots: no name, no owner
 * (crates/mini-portal/src/service/bots.rs `HIDDEN_BOT`).
 */
export const HIDDEN_BOT = "A bot";
/** A bot the assignee list does not offer (someone else's, or one no longer registered), as the task names it. */
export const unofferedBotLabel = (t: Assigned): string => (t.assigneeLabel === HIDDEN_BOT ? HIDDEN_BOT : `Bot: ${assigneeName(t)}`);
export type Risk = "low" | "medium" | "high";
export type ApprovalStatus = "none" | "pending" | "approved" | "rejected";
export type Approver = { id: string; name?: string } | string | null;
export interface BlockedBy { id: string; title: string; done?: boolean }
export interface Milestone {
  id: string;
  workspaceId?: string;
  /** Null for a workspace-wide milestone. */
  projectId?: string | null;
  title: string;
  description?: string;
  /** `YYYY-MM-DD`, the target date. */
  dueDate: string | null;
  status: "open" | "closed";
  createdAt?: number;
  updatedAt?: number;
  /** A personal board's only: the move that brought it here (moveModel.ts). */
  brought?: string;
  /** Counted by the portal; `doneTasks` are the ones in the last column of their board. */
  totalTasks?: number;
  doneTasks?: number;
}
export interface MyTask extends Task {
  scope: { workspace: { id: string; name: string }; project: { id: string; name: string } | null };
  columnName: string;
  done: boolean;
}
export interface Person { id: string; name: string; email: string; role: string }
export interface ReviewWorkflow { reviewColumn: string; doneColumn: string; reviewerId: string; revision: string; requireExactReview?: boolean }
export interface Board {
  id: string;
  orgId?: string;
  workspaceId?: string;
  projectId?: string | null;
  workspace: { id: string; name: string } | null;
  project: { id: string; name: string } | null;
  columns: Column[];
  reviewWorkflow?: ReviewWorkflow | null;
  /** Portal supports project-level enforcement of the exact reviewed task revision. */
  exactReviewVersion?: number;
  /** The board's field set (empty until an admin or a template adds some). */
  fields: FieldDef[];
  /** Ids of up to two fields shown on cards. */
  cardFields: string[];
  /** The template last applied, if any. */
  template?: string | null;
  /** False until an admin has chosen (or kept) a template: shows the "Choose a template" card. */
  onboarded?: boolean;
  /** Where each setting comes from: default, org, workspace or project. */
  sources?: Record<string, string>;
  /** A personal board: kept on this device in a local workspace, not on a portal. */
  personal?: boolean;
}
export function boardDoneColumn(board: Board | undefined): string | undefined {
  return board?.reviewWorkflow?.doneColumn ?? board?.columns[board.columns.length - 1]?.id;
}

/** "pending" allows opening the exact preview, never committing a completion without a decision from Portal. */
export function reviewMoveReason(board: Board | undefined, from: string, to: string, userId: string | undefined,
  authority?: "pending" | boolean): string | undefined {
  const rule = board?.reviewWorkflow;
  if (!rule || to !== rule.doneColumn || from === to) return;
  const review = board?.columns.find((c) => c.id === rule.reviewColumn)?.name ?? "Review";
  if (from !== rule.reviewColumn) return `Move this task to ${review} first.`;
  if (authority === false) return "You are not the current reviewer for this task.";
  if (authority === true || authority === "pending") return;
  if (userId !== rule.reviewerId) return "Only the board's designated reviewer can mark this task done.";
}

/** What the reader may do on this board. `force` is "may start a card before its blockers are done" (project managers,
 *  workspace and org admins); a portal that predates it does not send it, and then any writer may. */
export interface BoardCan { write: boolean; delete: boolean; columns: boolean; force?: boolean; /** This Portal keeps a deleted task for a while (DeletedTasks.tsx). */ restore?: boolean; levels?: Record<SettingsLevel, boolean> }
/** Whether the reader may move a card past its unfinished blockers. */
export function canForce(can: BoardCan): boolean { return can.write && can.force !== false; }
export interface BoardData { board: Board; tasks: Task[]; people: Person[]; can: BoardCan }
export interface Comment { id: string; taskId: string; author: { id: string; name: string }; via: string | null; body: string; createdAt: number; /** Written as one of the author's bots, and what it is called. */ from?: Address | null; fromName?: string | null; thread?: {parentId: string | null; reactions: {emoji:string;userId:string}[]} }
export type Filter = "everyone" | "me" | "agents";

export interface Ctx { account?: string; org?: string; workspace: string; project?: string }

// ---------------------------------------------------------------- context

/** Strip the account prefix a host adds to ids ("acct_1/ws_2" -> "ws_2"). */
export function bare(id: string | undefined | null): string {
  if (!id) return "";
  const i = id.lastIndexOf("/");
  return i >= 0 ? id.slice(i + 1) : id;
}

/** A shared board exists only in a team workspace. */
export function inOrganisation(ctx: Ctx | undefined | null): boolean {
  return isTeamWorkspace(ctx);
}

/** Portal path of the board the context points at: the project's, else the workspace's. */
export function scopeBase(ctx: Ctx): string | null {
  if (!inOrganisation(ctx)) return null;
  const p = bare(ctx.project);
  return p ? `/projects/${encodeURIComponent(p)}` : `/workspaces/${encodeURIComponent(bare(ctx.workspace))}`;
}

// ---------------------------------------------------------------- grouping, filtering, ordering

export function applyFilter(tasks: Task[], filter: Filter, meId: string): Task[] {
  if (filter === "me") return tasks.filter((t) => isAssignedTo(t, meId));
  if (filter === "agents") return tasks.filter(isBotTask);
  return tasks;
}

/** Whether a task is as it was at `v`: nothing changed since, or all that did was taken back. */
export const standsAt = (t: Task, v: unknown): boolean => t.updatedAt === v || (t.asOf?.at === t.updatedAt && t.asOf.was === v);

/** Tasks per column id, each list ordered by `order`. Tasks in an unknown column are dropped. */
export function groupByColumn(columns: Column[], tasks: Task[]): Record<string, Task[]> {
  const out: Record<string, Task[]> = {};
  for (const c of columns) out[c.id] = [];
  for (const t of tasks) out[t.column]?.push(t);
  for (const c of columns) out[c.id].sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
  return out;
}

/** The task that `id` goes right under at `index` of a column, itself not counted; none at the top. `there`: which ones the Portal knows. */
export function taskAbove(tasks: readonly Task[], id: string, column: string, index: number | undefined, there: (id: string) => boolean = () => true): string | undefined {
  if (index === undefined) return undefined;
  const list = tasks.filter((t) => t.column === column && t.id !== id).sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
  return list.slice(0, Math.max(0, index)).filter((t) => there(t.id)).at(-1)?.id;
}

/** Where `at` is by now, when it was counted a while ago: still under the card it was under (`above`), where that is in the column. */
export function placeNow(tasks: readonly Task[], id: string, column: string, at: number | undefined, above: string | undefined): number | undefined {
  if (at === undefined || !above) return at;
  const i = tasks.filter((t) => t.column === column && t.id !== id).sort((a, b) => a.order - b.order || a.createdAt - b.createdAt).findIndex((t) => t.id === above);
  return i < 0 ? at : i + 1;
}

/**
 * The same placement the portal does: remove the task, insert it at `index` (clamped, default the end) in
 * `column`, renumber the two columns it touches. Used to show a drop at once, before the portal answers.
 */
export function moveLocal(tasks: Task[], id: string, column: string, index?: number): Task[] {
  let moving: Task | undefined;
  for (let i = 0; i < tasks.length; i++) {
    if (tasks[i].id === id) { moving = tasks[i]; break; }
  }
  if (!moving) return tasks;
  const srcCol = moving.column;
  const sameCol = srcCol === column;
  const dest: Task[] = [];
  const src: Task[] = [];
  for (let i = 0; i < tasks.length; i++) {
    const t = tasks[i];
    if (t.id === id) continue;
    if (t.column === column) dest.push(t);
    else if (!sameCol && t.column === srcCol) src.push(t);
  }
  const bySort = (a: Task, b: Task) => a.order - b.order || a.createdAt - b.createdAt;
  dest.sort(bySort);
  const at = index === undefined ? dest.length : Math.max(0, Math.min(index, dest.length));
  dest.splice(at, 0, { ...moving, column });
  const renumbered = new Map<string, Task>();
  for (let i = 0; i < dest.length; i++) {
    const t = dest[i];
    renumbered.set(t.id, t.order === i && t.id !== id ? t : { ...t, order: i });
  }
  if (!sameCol) {
    src.sort(bySort);
    for (let i = 0; i < src.length; i++) {
      const t = src[i];
      renumbered.set(t.id, t.order === i ? t : { ...t, order: i });
    }
  }
  return tasks.map((t) => renumbered.get(t.id) ?? t);
}

/** Position for a drop at pointer height `y`, given the vertical midpoints of the column's other cards, top to bottom. */
export function indexFromY(mids: number[], y: number): number {
  let lo = 0, hi = mids.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (y > mids[mid]) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// ---------------------------------------------------------------- people, assignees, labels

type Assigned = Pick<Task, "assignee" | "assigneeLabel">;

/** A person, a bot, a free-text agent (no address, only a name), or nobody. */
export function assigneeKind(t: Assigned): "user" | "bot" | "agent" | null {
  if (t.assignee) return addressParts(t.assignee)?.kind ?? null;
  return t.assigneeLabel ? "agent" : null;
}

export function assigneeName(t: Assigned): string {
  return t.assigneeLabel ?? (t.assignee ? t.assignee : "Unassigned");
}

/** The person a task is assigned to, by user id; `null` for a bot, an agent or nobody. */
export function assignedUserId(t: Assigned): string | null {
  const p = t.assignee ? addressParts(t.assignee) : null;
  return p?.kind === "user" && p.host === null ? p.id : null;
}

export const isAssignedTo = (t: Assigned, userId: string): boolean => !!userId && assignedUserId(t) === userId;
/** Assigned to a bot, or to a free-text agent from before bots had addresses. */
export const isBotTask = (t: Assigned): boolean => { const k = assigneeKind(t); return k === "bot" || k === "agent"; };

/** Value of the assignee `<select>`: `""`, an address, or `agent:<name>` for a free-text agent. */
export function assigneeValue(t: Assigned): string {
  return t.assignee ?? (t.assigneeLabel ? `agent:${t.assigneeLabel}` : "");
}
export function assigneeFromValue(v: string): AssigneeIn | null {
  if (v.startsWith("agent:") && v.length > 6) return { kind: "agent", name: v.slice(6) };
  return parseAddress(v);
}

/** A bot by address, or a free-text agent. */
export function isBotAssignee(a: AssigneeIn | null | undefined): boolean {
  return !!a && (typeof a !== "string" || addressParts(a)?.kind === "bot");
}

/** The person `a` names, by user id; `null` for a bot, an agent or nobody. */
export function assigneeUserId(a: AssigneeIn | null | undefined): string | null {
  return typeof a === "string" ? assignedUserId({ assignee: a, assigneeLabel: null }) : null;
}

/** What Recipes and bots are told a task was assigned to: a bot's address, or `agent:<name>` for a free-text agent. */
export const assignedTo = (t: Assigned): string => t.assignee ?? `agent:${t.assigneeLabel ?? ""}`;

/** The value of `assigneeValue` that `a` would give a saved task. */
export function assigneeInValue(a: AssigneeIn | null): string {
  return !a ? "" : typeof a === "string" ? a : `agent:${a.name}`;
}

/** Agent names already on the board (free-text agent assignees and agent fields), for the pickers. */
export function agentNames(tasks: Task[], defs: FieldDef[] = []): string[] {
  const fromFields = defs.filter((d) => d.type === "agent").flatMap((d) => tasks.map((t) => t.fields?.[d.id])).filter((v): v is string => typeof v === "string" && !!v);
  return [...new Set([...tasks.flatMap((t) => (assigneeKind(t) === "agent" ? [t.assigneeLabel!] : [])), ...fromFields])].sort((a, b) => a.localeCompare(b));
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

/** The portal's own `assignee` filter for the words it understands (`me`, `unassigned`, `bots`, `mybots`, an address, `agent:<name>`); otherwise undefined. */
export function serverAssignee(input: string): string | undefined {
  const s = input.trim();
  const l = s.toLowerCase();
  if (l === "me" || l === "myself") return "me";
  if (l === "unassigned" || l === "none" || l === "nobody") return "unassigned";
  if (l === "agents" || l === "bots") return "bots";
  if (l === "mybots" || l === "my bots") return "mybots";
  if (l.startsWith("agent:") && s.slice(6).trim()) return `agent:${s.slice(6).trim()}`;
  return parseAddress(s) ?? undefined;
}

/** A no that whoever asked can put right. Without a code an action's caller reads it as Board being broken (docs/dev/CONVENTIONS.md, "Error codes"). */
const wrong = (message: string, code: "invalid_input" | "not_found" = "invalid_input"): Error => Object.assign(new Error(message), { code });

/**
 * Resolves what an agent typed into an assignee: `me`, `unassigned`/`none`/empty, an address (`user:<id>`, `bot:<owner>/<bot>`),
 * `agent:<name>`, an email, a full name, or a first name that is unique on the board. `undefined` means "leave as is".
 */
export function resolveAssignee(input: unknown, people: Person[], meId: string): AssigneeIn | null | undefined {
  if (input === undefined) return undefined;
  if (input === null) return null;
  const person = (id: string) => {
    const a = userAddress(id);
    if (!a) throw wrong(`"${id}" is not a person's id.`);
    return a;
  };
  if (typeof input === "object") {
    const o = input as { kind?: unknown; id?: unknown; name?: unknown };
    if (o.kind === "agent" && typeof o.name === "string" && o.name.trim()) return { kind: "agent", name: o.name.trim() };
    if (o.kind === "user" && typeof o.id === "string") return person(o.id);
    throw wrong('"assignee" must be a name, an email, "me", an address, "agent:<name>" or "unassigned".');
  }
  if (typeof input !== "string") throw wrong('"assignee" must be a string.');
  const s = input.trim();
  const l = s.toLowerCase();
  if (!s || l === "unassigned" || l === "none" || l === "nobody") return null;
  if (l === "me" || l === "myself") return person(meId);
  if (l.startsWith("agent:")) {
    const name = s.slice(6).trim();
    if (!name) throw wrong('Say which agent: "agent:<name>".');
    return { kind: "agent", name };
  }
  const address = parseAddress(s);
  if (address) return address;
  const exact = people.filter((p) => p.email.toLowerCase() === l || p.name.toLowerCase() === l);
  const found = exact.length ? exact : people.filter((p) => p.name.toLowerCase().split(/\s+/)[0] === l);
  if (found.length === 1) return person(found[0].id);
  const names = people.map((p) => p.name).join(", ") || "nobody";
  if (found.length > 1) throw wrong(`More than one person matches "${s}". Use an email address. People on this board: ${names}.`);
  throw wrong(`There is nobody called "${s}" on this board. People on this board: ${names}. Use "agent:<name>" for an agent.`, "not_found");
}

// ---------------------------------------------------------------- dates

const DAY = 86_400_000;
/** `YYYY-MM-DD` of a local date. */
export function dayString(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
/** Whole days from `today` to `due` (negative when overdue); null when either is not a `YYYY-MM-DD` date. */
export function daysUntil(due: string | null | undefined, today: string): number | null {
  if (!due || !/^\d{4}-\d{2}-\d{2}$/.test(due) || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return null;
  return dayNumber(due) - dayNumber(today);
}
function dayNumber(s: string): number {
  const [y, m, d] = s.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY);
}

export type DueTone = "overdue" | "today" | "soon" | "later";
/** "Due today", "Due tomorrow", "Overdue 2 days" (then weeks, months), "Due Fri", "Due Dec 3", with the year when it is most of one away. `today` is the local `YYYY-MM-DD`. */
export function dueInfo(due: string | null | undefined, today: string): { label: string; tone: DueTone } | null {
  if (!due || !/^\d{4}-\d{2}-\d{2}$/.test(due)) return null;
  const diff = dayNumber(due) - dayNumber(today);
  if (diff < 0) {
    const n = -diff;
    const [many, unit] = n < 14 ? [n, "day"] : n < 90 ? [Math.round(n / 7), "week"] : [Math.round(n / 30), "month"];
    return { label: `Overdue ${many} ${unit}${many === 1 ? "" : "s"}`, tone: "overdue" };
  }
  if (diff === 0) return { label: "Due today", tone: "today" };
  if (diff === 1) return { label: "Due tomorrow", tone: "soon" };
  const [y, m, d] = due.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (diff < 7) return { label: `Due ${date.toLocaleDateString(homeDates(), { weekday: "short", timeZone: "UTC" })}`, tone: "soon" };
  return { label: `Due ${date.toLocaleDateString(homeDates(), { month: "short", day: "numeric", ...(diff > 300 ? { year: "numeric" } : {}), timeZone: "UTC" })}`, tone: "later" };
}

// ---------------------------------------------------------------- what agents see

export interface SlimTask {
  id: string;
  title: string;
  notes?: string;
  /** Its notes are longer than this: read the whole task before they are changed. */
  notesCut?: true;
  column: string;
  columnId: string;
  assignee: string | null;
  due: string | null;
  labels: string[];
  /** Custom fields by field name, in words: option labels, people's names. Empty values are left out. */
  fields: Record<string, unknown>;
  /** The id of the milestone it counts towards, if any. */
  milestone?: string;
  /** Left out when it is low or was never said. */
  risk?: "medium" | "high";
  comments: number;
  createdBy: string;
  updatedAt: number;
  /** When it was made (listed tasks only). Left out for one of the board's own starting points that nobody has touched. */
  createdAt?: number;
  /** One of those starting points: about the board, and nothing to do. Another app leaves it out of what it offers (listed tasks only). */
  starter?: true;
  /** Whether it is held up, where the board can say so (listed tasks only). A finished task never is. */
  blocked?: boolean;
  /** The titles of the open tasks it waits for. Left out when none is known. */
  blockedBy?: string[];
}

/** A task as the list action returns it: a person's name, a bot's address, `agent:<name>` for a free-text agent. */
export function slimTask(t: Task, columns: Column[], notesMax = 600, defs: FieldDef[] = [], people: Person[] = []): SlimTask {
  const out: SlimTask = {
    id: t.id,
    title: t.title,
    column: columns.find((c) => c.id === t.column)?.name ?? t.column,
    columnId: t.column,
    assignee: slimAssignee(t),
    due: t.due,
    labels: t.labels,
    fields: slimFields(defs, t.fields, people),
    comments: t.commentCount,
    createdBy: t.createdBy.name,
    updatedAt: t.updatedAt,
  };
  if (t.notes) out.notes = t.notes.length > notesMax ? `${cutTo(t.notes, notesMax)}…` : t.notes;
  if (t.notes && t.notes.length > notesMax) out.notesCut = true;
  if (t.milestoneId) out.milestone = t.milestoneId;
  if (t.risk === "medium" || t.risk === "high") out.risk = t.risk;
  return out;
}

function slimAssignee(t: Assigned): string | null {
  const k = assigneeKind(t);
  return k === "user" ? assigneeName(t) : k === "bot" ? t.assignee : k === "agent" ? `agent:${t.assigneeLabel}` : null;
}

/** The open milestone a person or agent named, by its id or its name. `null` for none; `undefined` means "leave as is". */
export async function resolveMilestone(input: unknown, read: () => Promise<Milestone[]>): Promise<string | null | undefined> {
  if (input === undefined || input === null) return input;
  if (typeof input !== "string") throw wrong('"milestone" must be a milestone’s id or name.');
  const want = input.trim(), open = want ? (await read()).filter((m) => m.status !== "closed") : [];
  if (!want) return null;
  const byId = open.find((m) => m.id === want), named = open.filter((m) => m.title.trim().toLowerCase() === want.toLowerCase());
  if (byId) return byId.id;
  if (named.length > 1) throw wrong(`More than one milestone is called "${want}". Use its id, from teamboard.fields.list.v1.`);
  if (named[0]) return named[0].id;
  throw wrong(`There is no open milestone "${want}" on this board. Milestones: ${open.map((m) => m.title).join(", ") || "none yet (they are added in Board)"}.`, "not_found");
}

/** How risky an agent or app says a task is; anything but the three words is refused. */
export function riskOf(v: unknown): Risk | undefined {
  if (v === undefined) return undefined;
  const risk = (["low", "medium", "high"] as const).find((r) => typeof v === "string" && r === v.trim().toLowerCase());
  if (!risk) throw wrong('"risk" must be low, medium or high.');
  return risk;
}

/** Column id for what a person or agent typed: an id (`doing`) or a name (`In progress`), any case. */
export function resolveColumn(columns: Column[], input: unknown): string | undefined {
  if (input === undefined || input === null || input === "") return undefined;
  if (typeof input !== "string") throw wrong('"column" must be a string.');
  const l = input.trim().toLowerCase();
  const hit = columns.find((c) => c.id.toLowerCase() === l) ?? columns.find((c) => c.name.toLowerCase() === l);
  if (!hit) throw Object.assign(new Error(`This board has no column "${input}". Columns: ${columns.map((c) => c.name).join(", ")}.`), { code: "not_found", detail: { reason: "no_column", column: input.trim() } });
  return hit.id;
}

/** Words for people. Server messages are plain already and kept. */
export function explain(e: unknown): string {
  const code = (e as { code?: string })?.code;
  const detail = (e as { detail?: { reason?: string; paths?: unknown } } | null)?.detail;
  if (detail?.reason === "dependency_cycle") return "That would make a loop: the task you picked already waits on this one, directly or through other tasks. Choose a different blocker.";
  if (detail?.reason === "blocked_by_dependencies") return "This task is waiting on unfinished work.";
  if (detail?.reason === "secret_detected") {
    const paths = Array.isArray(detail.paths) ? detail.paths.map(String).slice(0, 3) : [];
    return `The portal did not accept this because it contains what looks like a secret${paths.length ? ` (${paths.join(", ")})` : ""}. Remove it and try again.`;
  }
  const msg = ((e as { message?: string })?.message ?? String(e)).trim();
  // Mini itself did not answer (it is starting again): said as such, on a personal board too, which has no portal.
  if (code === "network_error" && msg.startsWith("Could not reach the Mini host")) return "Mini did not answer. Wait a moment and try again.";
  // The Portal names these by an id. The board was changed under what the person was doing.
  if (code === "invalid_input" && msg.startsWith("This board has no column '")) return "That column is no longer on this board. Pick another one.";
  if (code === "invalid_input" && msg.startsWith("This board has no field '")) return "A detail you changed is no longer on this board, so nothing was saved. Open the task again.";
  switch (code) {
    case "capability_not_granted":
    case "capability_not_declared":
      return "Board is not allowed to reach your organisation's portal. Reinstall it, or allow portal access in the app's settings.";
    case "unauthenticated": return "Your sign-in to the portal has expired. Sign in again under Settings › Accounts.";
    case "network_error":
    case "upstream_error": return "The portal could not be reached. Check your connection and try again.";
    case "timeout": return "That took too long. Try again.";
    case "not_found": return msg && !/^(task )?not found\.?$/i.test(msg) ? msg : "That no longer exists. It may have been deleted, or you may not have access to it any more.";
    case "forbidden": return msg && msg !== "forbidden" ? msg : "You can view this board but not change it.";
    case "request_denied": return "That change was not allowed.";
    case "request_expired": return "Nobody answered the approval request in time.";
    default: return msg || "Something went wrong. Try again.";
  }
}

// ---------------------------------------------------------------- custom fields: kinds, values, filters

export const FIELD_TYPES: { type: FieldType; label: string; icon: string; hint: string }[] = [
  { type: "text", label: "Text", icon: "note", hint: "A short line" },
  { type: "longtext", label: "Long text", icon: "doc", hint: "Several lines" },
  { type: "number", label: "Number", icon: "chart", hint: "Points, estimates, amounts" },
  { type: "select", label: "Single select", icon: "list", hint: "One of your options, with colours" },
  { type: "multiselect", label: "Multi select", icon: "layers", hint: "Any of your options" },
  { type: "date", label: "Date", icon: "cal", hint: "A day" },
  { type: "person", label: "Person", icon: "user", hint: "A member of the workspace" },
  { type: "agent", label: "Agent", icon: "agent", hint: "An agent's name" },
  { type: "checkbox", label: "Checkbox", icon: "check", hint: "Yes or no" },
  { type: "url", label: "Link", icon: "link", hint: "A web address" },
  { type: "tags", label: "Tags", icon: "tag", hint: "Free-form words" },
];
export const fieldTypeLabel = (t: FieldType): string => FIELD_TYPES.find((x) => x.type === t)?.label ?? t;
export const fieldTypeIcon = (t: FieldType): string => FIELD_TYPES.find((x) => x.type === t)?.icon ?? "note";

/** The nine option colours the portal accepts, with the hue each is drawn in. */
export const OPTION_COLORS: { id: string; label: string; hue: string }[] = [
  { id: "gray", label: "Gray", hue: "#7a8794" },
  { id: "red", label: "Red", hue: "#d64545" },
  { id: "orange", label: "Orange", hue: "#e07b1f" },
  { id: "yellow", label: "Yellow", hue: "#c49a0c" },
  { id: "green", label: "Green", hue: "#2e9e63" },
  { id: "teal", label: "Teal", hue: "#1f9aa6" },
  { id: "blue", label: "Blue", hue: "#3b6fd8" },
  { id: "purple", label: "Purple", hue: "#8a5cd6" },
  { id: "pink", label: "Pink", hue: "#c2477d" },
];
export const colorHue = (color: string | undefined): string => OPTION_COLORS.find((c) => c.id === color)?.hue ?? OPTION_COLORS[0].hue;

export const visibleFields = (defs: FieldDef[] | undefined): FieldDef[] => (defs ?? []).filter((d) => !d.hidden);

/** The fields drawn on cards: the board's `cardFields`, in that order, skipping hidden and missing ones, at most two. */
export function cardFieldDefs(board: Pick<Board, "fields" | "cardFields">): FieldDef[] {
  return (board.cardFields ?? []).flatMap((id) => board.fields?.find((f) => f.id === id && !f.hidden) ?? []).slice(0, 2);
}

export const optionById = (def: FieldDef, id: unknown): FieldOption | undefined => def.options?.find((o) => o.id === id);

export function isEmptyValue(v: unknown): boolean {
  return v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
}

const personName = (people: Person[], id: string): string => people.find((p) => p.id === id)?.name ?? "Someone who left";

/** A value in words: the labels of a select, the names of people, "Yes"/"No". Empty values give an empty list. */
export function valueWords(def: FieldDef, value: unknown, people: Person[] = []): string[] {
  if (isEmptyValue(value)) return [];
  switch (def.type) {
    case "select": return [optionById(def, value)?.label ?? ""].filter(Boolean);
    case "multiselect": return (Array.isArray(value) ? value : []).flatMap((v) => optionById(def, v)?.label ?? []);
    case "person": return [personName(people, String(value))];
    case "checkbox": return [value ? "Yes" : "No"];
    case "tags": return (Array.isArray(value) ? value : []).map(String);
    case "number": return [typeof value === "number" ? String(value) : ""].filter(Boolean);
    case "url": return [hostOf(String(value))];
    default: return [String(value)];
  }
}

export function hostOf(url: string): string {
  try { return new URL(url).host.replace(/^www\./, "") || url; } catch { return url; }
}
export const isWebUrl = (s: string): boolean => /^https?:\/\/\S+$/i.test(s);

/** Values by field name, in words, for the list action. Hidden fields and empty values are left out. */
export function slimFields(defs: FieldDef[], values: FieldValues | undefined, people: Person[] = []): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const d of visibleFields(defs)) {
    const v = values?.[d.id];
    if (isEmptyValue(v)) continue;
    if (d.type === "select" || d.type === "person") out[d.name] = valueWords(d, v, people)[0];
    else if (d.type === "multiselect") out[d.name] = valueWords(d, v, people);
    else out[d.name] = v;
  }
  return out;
}

/** The field a person or agent means: its id, or its name in any case. */
export function findField(defs: FieldDef[], key: string): FieldDef | undefined {
  const l = key.trim().toLowerCase();
  return defs.find((d) => d.id.toLowerCase() === l) ?? defs.find((d) => d.name.toLowerCase() === l);
}

/**
 * Does the task match `want` for this field? `want` is an option id or label, a person's id, name or email, an agent's name,
 * `yes`/`no` for a checkbox, words for text; `none` (or empty) means "has no value". A list matches if any entry does.
 */
export function matchesField(def: FieldDef, values: FieldValues | undefined, want: unknown, people: Person[] = []): boolean {
  if (Array.isArray(want)) return want.some((w) => matchesField(def, values, w, people));
  const v = values?.[def.id];
  const w = String(want ?? "").trim().toLowerCase();
  if (w === "" || w === "none" || w === "empty") return isEmptyValue(v) || (def.type === "checkbox" && v === false);
  if (isEmptyValue(v)) return def.type === "checkbox" && (w === "no" || w === "false");
  const list = Array.isArray(v) ? v.map(String) : [String(v)];
  switch (def.type) {
    case "select":
    case "multiselect": {
      const ids = def.options?.filter((o) => o.id.toLowerCase() === w || o.label.toLowerCase() === w).map((o) => o.id) ?? [];
      return list.some((x) => ids.includes(x));
    }
    case "person": {
      const p = people.find((x) => x.id.toLowerCase() === w || x.email.toLowerCase() === w || x.name.toLowerCase() === w);
      return !!p && list[0] === p.id;
    }
    case "checkbox": return (w === "yes" || w === "true" || w === "on") === (v === true);
    case "tags": return list.some((x) => x.toLowerCase() === w);
    case "text":
    case "longtext":
    case "url": return list[0].toLowerCase().includes(w);
    default: return list[0].toLowerCase() === w;
  }
}

/** Refuses a `fields` filter that names a field the board does not have, whatever its tasks are. */
export function checkFieldFilter(defs: FieldDef[], filter: Record<string, unknown>): void {
  for (const key of Object.keys(filter)) if (!findField(defs, key)) throw noField(defs, key);
}
const noField = (defs: FieldDef[], key: string) => wrong(`This board has no field "${key}". Fields: ${defs.map((d) => d.name).join(", ") || "none"}.`);

/** The worker's `fields` filter: every key must match. Unknown fields say which exist. */
export function matchesFieldFilter(defs: FieldDef[], values: FieldValues | undefined, filter: Record<string, unknown>, people: Person[] = []): boolean {
  return Object.entries(filter).every(([key, want]) => {
    const def = findField(defs, key);
    if (!def) throw noField(defs, key);
    return matchesField(def, values, want, people);
  });
}

export interface Choice { value: string; label: string; color?: string }
/** The values a field can be filtered or grouped by: options, people on the board, agents seen, yes/no — plus "none". */
export function fieldChoices(def: FieldDef, tasks: Task[], people: Person[]): Choice[] {
  const out: Choice[] = [];
  if (def.type === "select" || def.type === "multiselect") for (const o of def.options ?? []) out.push({ value: o.id, label: o.label, color: o.color });
  else if (def.type === "person") for (const p of people) out.push({ value: p.id, label: p.name });
  else if (def.type === "agent") {
    const names = [...new Set(tasks.map((t) => t.fields?.[def.id]).filter((v): v is string => typeof v === "string" && v !== ""))].sort((a, b) => a.localeCompare(b));
    for (const n of names) out.push({ value: n, label: n });
  } else if (def.type === "checkbox") out.push({ value: "yes", label: "Yes" }, { value: "no", label: "No" });
  out.push({ value: "none", label: def.type === "checkbox" ? "Unchecked" : "None" });
  return out;
}
/** Field types that can drive a filter or a grouping in the board's toolbar. */
export const GROUPABLE: FieldType[] = ["select", "person", "agent"];
export const FILTERABLE: FieldType[] = ["select", "multiselect", "person", "agent", "checkbox"];

/** Labels are no field of a board, but people look for them the same way: "Filter by" offers them as if they were. No field has this id. */
export const LABEL_FILTER = "mini:label";
const labelId = (l: string): string => l.trim().toLowerCase();
/** The labels on these tasks as something to filter by, each once however it is written. Null while there are none. */
export function labelFilterDef(tasks: readonly Pick<Task, "labels">[]): FieldDef | null {
  const seen = new Map<string, string>();
  for (const t of tasks) for (const l of t.labels) if (labelId(l) && !seen.has(labelId(l))) seen.set(labelId(l), l.trim());
  if (!seen.size) return null;
  return { id: LABEL_FILTER, name: "Label", type: "multiselect", options: [...seen].map(([id, label]) => ({ id, label, color: OPTION_COLORS[0].id })).sort((a, b) => a.label.localeCompare(b.label)) };
}

export function applyFieldFilter(tasks: Task[], def: FieldDef | undefined, want: string, people: Person[]): Task[] {
  if (!def || !want) return tasks;
  if (def.id === LABEL_FILTER) return tasks.filter((t) => matchesField(def, { [LABEL_FILTER]: t.labels.map(labelId).filter(Boolean) }, want, people));
  return tasks.filter((t) => matchesField(def, t.fields, want, people));
}

export interface TaskGroup { key: string; label: string; color?: string; tasks: Task[] }
/** Splits a column's tasks by a single-valued field, in the order of the field's options (people and agents by name), "None" last. */
export function groupTasks(def: FieldDef, tasks: Task[], people: Person[]): TaskGroup[] {
  const by = new Map<string, Task[]>();
  for (const t of tasks) {
    const raw = t.fields?.[def.id];
    const key = isEmptyValue(raw) ? "" : String(raw);
    by.set(key, [...(by.get(key) ?? []), t]);
  }
  const label = (key: string): string => (def.type === "select" ? optionById(def, key)?.label : def.type === "person" ? personName(people, key) : key) ?? key;
  const known = def.type === "select" ? (def.options ?? []).map((o) => o.id) : [];
  const keys = [...by.keys()].filter((k) => k !== "");
  const ordered = [...known.filter((k) => by.has(k)), ...keys.filter((k) => !known.includes(k)).sort((a, b) => label(a).localeCompare(label(b)))];
  const groups: TaskGroup[] = ordered.map((k) => ({ key: k, label: label(k), color: def.type === "select" ? optionById(def, k)?.color : undefined, tasks: by.get(k)! }));
  if (by.has("")) groups.push({ key: "", label: `No ${def.name.toLowerCase()}`, tasks: by.get("")! });
  return groups;
}

/** The `fields` patch for an edit: only keys that changed; `null` clears. Compares lists as sets of entries in order. */
export function fieldsPatch(defs: FieldDef[], before: FieldValues | undefined, after: FieldValues): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const d of defs) {
    if (d.hidden) continue;
    const a = before?.[d.id];
    const b = after[d.id];
    const same = Array.isArray(a) || Array.isArray(b) ? JSON.stringify(a ?? []) === JSON.stringify(b ?? []) : (isEmptyValue(a) && isEmptyValue(b)) || a === b || (d.type === "checkbox" && !a && !b);
    if (same) continue;
    out[d.id] = isEmptyValue(b) || (d.type === "checkbox" && !b && isEmptyValue(a)) ? null : b;
  }
  return out;
}

/** Required, visible fields that have no value yet. */
export function missingRequired(defs: FieldDef[], values: FieldValues): FieldDef[] {
  return visibleFields(defs).filter((d) => d.required && d.type !== "checkbox" && isEmptyValue(values[d.id]) && isEmptyValue(d.default));
}

/** An id the portal will accept, from a name: lower-case words joined with `_`, made unique among `taken`. */
export function slugId(name: string, taken: Iterable<string>, fallback = "item"): string {
  const used = new Set(taken);
  const base = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) || fallback;
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}_${n}`;
  return id;
}

/** Moves entry `i` by `by` places (clamped); returns a new list. */
export function moveEntry<T>(list: T[], i: number, by: number): T[] {
  const j = Math.max(0, Math.min(list.length - 1, i + by));
  if (j === i || i < 0 || i >= list.length) return list;
  const out = list.slice();
  const [x] = out.splice(i, 1);
  out.splice(j, 0, x!);
  return out;
}

/** What a card or the preview shows for sample data: the first option, a small number, today… */
export function sampleValue(def: FieldDef, today: string): FieldValue {
  switch (def.type) {
    case "select": return def.options?.[0]?.id;
    case "multiselect": return (def.options ?? []).slice(0, 2).map((o) => o.id);
    case "number": return Math.min(Math.max(def.min ?? 5, 5), def.max ?? Infinity);
    case "date": return today;
    case "checkbox": return true;
    case "tags": return ["example"];
    case "url": return "https://example.com";
    case "person": return undefined;
    case "agent": return "Release agent";
    default: return "Sample";
  }
}

// ---------------------------------------------------------------- board setup drafts (the settings sheet)

export interface Template {
  id: string;
  name: string;
  description?: string;
  builtin: boolean;
  columns: Column[];
  fields: FieldDef[];
  cardFields: string[];
}
export interface BoardSetup { columns: Column[]; fields: FieldDef[]; cardFields: string[] }

/** Problems with a draft, in plain words (the portal checks again). Empty means it can be saved. */
export function setupProblems(d: BoardSetup): string[] {
  const out: string[] = [];
  if (d.columns.length < 1) out.push("A board needs at least one column.");
  if (d.columns.length > 8) out.push("A board has at most 8 columns.");
  if (d.columns.some((c) => !c.name.trim())) out.push("Every column needs a name.");
  const dup = (names: string[]) => names.map((n) => n.trim().toLowerCase()).filter((n, i, a) => n && a.indexOf(n) !== i);
  if (dup(d.columns.map((c) => c.name)).length) out.push("Two columns have the same name.");
  if (d.fields.length > 30) out.push("A board has at most 30 fields.");
  if (d.fields.some((f) => !f.name.trim())) out.push("Every field needs a name.");
  if (dup(d.fields.map((f) => f.name)).length) out.push("Two fields have the same name.");
  const reserved = ["title", "status", "column", "assignee", "due", "labels", "notes"];
  const clash = d.fields.find((f) => reserved.includes(f.name.trim().toLowerCase()));
  if (clash) out.push(`"${clash.name}" is already built in. Choose another name.`);
  for (const f of d.fields) {
    if ((f.type === "select" || f.type === "multiselect") && (f.options ?? []).some((o) => !o.label.trim())) out.push(`${f.name || "A field"} has an option without a label.`);
    if ((f.type === "select" || f.type === "multiselect") && (f.options ?? []).length === 0) out.push(`${f.name || "A field"} needs at least one option.`);
    if ((f.type === "select" || f.type === "multiselect") && (f.options ?? []).length > 50) out.push(`${f.name || "A field"} has more than 50 options.`);
    if ((f.type === "select" || f.type === "multiselect") && dup((f.options ?? []).map((o) => o.label)).length) out.push(`${f.name || "A field"} has two options with the same label.`);
  }
  return out;
}

/** Ids of options added in the editor start with this and are replaced when the setup is cleaned for saving. */
export const NEW_ID = "~";

/** Tidies a draft for saving: trims names, drops empty options, keeps card fields that still exist (max two). */
export function cleanSetup(d: BoardSetup): BoardSetup {
  const fields = d.fields.map((f) => {
    const out: FieldDef = { ...f, name: f.name.trim() };
    if (f.type === "select" || f.type === "multiselect") {
      // options made in the editor get their id from their label now, when it is final
      const taken = new Set((f.options ?? []).filter((o) => !o.id.startsWith(NEW_ID)).map((o) => o.id));
      out.options = (f.options ?? []).map((o) => {
        const label = o.label.trim();
        if (!o.id.startsWith(NEW_ID)) return { ...o, label };
        const id = slugId(label, taken, "option");
        taken.add(id);
        return { id, label, color: o.color };
      });
    } else delete out.options;
    if (f.type !== "number") { delete out.min; delete out.max; }
    return out;
  });
  const ids = new Set(fields.map((f) => f.id));
  return {
    columns: d.columns.map((c) => ({ id: c.id, name: c.name.trim() })),
    fields,
    cardFields: d.cardFields.filter((id, i, a) => ids.has(id) && a.indexOf(id) === i).slice(0, 2),
  };
}

/** Names of the templates that ship with the portal, for a template id on a board ("support" -> "Support desk"). */
const SHIPPED_TEMPLATES: Record<string, string> = { simple: "Simple", software: "Software team", support: "Support desk", marketing: "Marketing" };
export const templateName = (id: string | null | undefined): string => (id ? SHIPPED_TEMPLATES[id] ?? id : "");
