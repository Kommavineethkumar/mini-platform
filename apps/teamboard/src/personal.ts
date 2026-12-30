// The personal board: what Team board is in a local workspace, where there is no organisation portal to reach.
// One `storage.kv` key per local workspace holds its columns' tasks and comments; a long board has more (boardParts.ts). It speaks
// the same `BoardApi` as the portal client, so the board view, the task sheet and the worker's actions work on it unchanged.
// No DOM and no host calls here: the view and the worker each pass their own `KvStore`.
import { isStill } from "@mini/sdk/undo";
import { addressParts, parseAddress, userAddress, workMoveAllowed, type BotAddress, type TaskAssignee } from "@mini/types";
import { assigneeKind, bare, cutTo, groupByColumn, isAssignedTo, isBotTask, moveLocal, standsAt } from "./core";
import type { AssigneeIn, BlockedBy, Board, BoardData, Column, Comment, Ctx, FieldDef, FieldValues, Milestone, MyTask, Person, Risk, Task, TaskWork, WorkState } from "./core";
import type { BoardApi, ListFilter, MilestoneIn, MilestonePatch, MoveArgs, NewTask, TaskPatch } from "./portal";
import { boardIsFull, boardOrNothing, type Kept, layOut, partKey, readKept, withOdd } from "./boardParts";
import { realDay } from "./comesRound";
import { MAX_DEPENDENCIES } from "./plan";
import { untouchedSample, type ProjectPlan } from "./projectPlan";
import type { DecisionRecord, WorkDecision } from "./decisions";
import type { ImportRecord } from "./bringPlan";

/** The little of `storage.kv` the personal board needs. */
export interface KvStore {
  get<T = unknown>(key: string): Promise<T | null | undefined>;
  set(key: string, value: unknown): Promise<void>;
  delete?(key: string): Promise<void>;
  /**
   * Replace `key`'s value only while it is still `expected` (`undefined`: absent), atomically across the view and the worker
   * (`storage.kv` `compareExchange`): no write of one ever erases the other's.
   */
  compareExchange?(key: string, expected: unknown, replacement: unknown): Promise<boolean>;
  /** Writes `entries` and deletes `gone` together, only while `key` is still `expected` (`storage.kv` `compareExchangeMany`). */
  swapMany?(key: string, expected: unknown, entries: Record<string, unknown>, gone: string[]): Promise<boolean>;
}

/**
 * A host (or a runtime) without `storage.kv`'s `compareExchange`: the op is unknown there, or there is no capability call at
 * all. Only then does the board write one value at a time; any other error of a swap is a real one.
 */
export const noSwap = (e: unknown): boolean =>
  e instanceof TypeError || /compareExchange|no (such )?op(eration)?|unknown op|not supported|unsupported/i.test(e instanceof Error ? e.message : String(e));

/** A claim (or a run) on a personal board that has not moved or renewed for this long may be taken by another driver. */
export const PERSONAL_RECLAIM_MS = 15 * 60_000;
/** How often a driver renews its claim while its run goes on: well inside {@link PERSONAL_RECLAIM_MS}. */
export const PERSONAL_RENEW_MS = 60_000;

export const PERSONAL_PREFIX = "personal:board:";
/** Scoped by the local workspace id, so each local workspace keeps its own board. */
export const personalKey = (workspace: string): string => `${PERSONAL_PREFIX}${bare(workspace) || "default"}`;

/** The only person on a personal board. */
export const PERSONAL_ME: Person = { id: "me", name: "You", email: "", role: "owner" };
export const PERSONAL_COLUMNS: Column[] = [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
export const PERSONAL_FIELDS: FieldDef[] = [{
  id: "priority", name: "Priority", type: "select",
  options: [{ id: "low", label: "Low", color: "gray" }, { id: "medium", label: "Medium", color: "blue" }, { id: "high", label: "High", color: "orange" }, { id: "urgent", label: "Urgent", color: "red" }],
}];

/** `taskId` waits on `dependsOn`. Milestones and blockers are optional: a board saved before they existed has neither. */
export interface PersonalDep { taskId: string; dependsOn: string }
export interface PersonalState { v: 1; seq: number; createdAt: number; tasks: Task[]; comments: Comment[]; milestones?: Milestone[]; deps?: PersonalDep[]; /** What was imported, the newest first, so it can be taken back (bringBoard.ts). */ imports?: PersonalImport[] }
export interface PersonalImport extends ImportRecord { /** The milestone it made for its tasks. */ milestoneId?: string }

/** A task as it was when it was deleted, with what went with it: enough to put it back. */
export interface DeletedTask { task: Task; /** Where it was in its column. */ index: number; comments: Comment[]; deps: PersonalDep[] }

/** What setting up a project did (projectPlan.ts): enough to take all of it back. */
export interface ProjectMade { milestoneId: string; name: string; added: string[]; removed: DeletedTask[] }

const me = { id: PERSONAL_ME.id, name: PERSONAL_ME.name };
const notFound = () => Object.assign(new Error("That task is no longer on your personal board."), { code: "not_found" });
const fixedSetup = () => new Error("A personal board keeps a simple To do, Doing, Done setup. Board settings and templates belong to organisation boards.");

export function makeTask(workspace: string, id: string, now: number, t: Partial<Task> & Pick<Task, "title" | "column" | "order">): Task {
  return {
    id, boardId: personalKey(workspace), workspaceId: bare(workspace), projectId: null,
    notes: "", assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: me, via: null, createdAt: now, updatedAt: now, commentCount: 0,
    ...t,
  };
}

export const taskId = (now: number, seq: number) => `tsk_${now.toString(36)}${seq.toString(36).padStart(3, "0")}`;

/** A first board that shows what it is for: three real starting points, never an empty page. */
export function seedState(workspace: string, now = Date.now()): PersonalState {
  const tasks = [
    makeTask(workspace, taskId(now, 1), now, {
      title: "Move this card to Doing", column: "todo", order: 0, labels: ["Getting started"], fields: { priority: "medium" },
      notes: "Drag it across, or press Alt with the right arrow while the card is selected. That is how a task says you have started. Move it on to Done when you have finished.",
    }),
    makeTask(workspace, taskId(now, 2), now, {
      title: "Hand a task to the Agent", column: "todo", order: 1, labels: ["Agent"], fields: { priority: "high" },
      notes: "Pick a card and press Run with Agent. The Agent gets the title, status, priority and these notes as a ready-to-send prompt; you review it before anything runs.",
    }),
    makeTask(workspace, taskId(now, 3), now, {
      title: "Write down one thing to finish this week", column: "doing", order: 0, labels: ["Planning"], fields: { priority: "medium" },
      notes: "Press Add task under To do and type it in your own words. Open the new card to give it a day: it then shows on the Timeline too.",
    }),
  ];
  // the board's own starting points, written for its owner when it is first opened: theirs
  return { v: 1, seq: tasks.length, createdAt: now, tasks: tasks.map((t) => ({ ...t, writtenBy: [OWNER_WRITER] })), comments: [] };
}

let starters: Set<string> | undefined;
const isStarterTitle = (title: string): boolean => {
  starters ??= new Set(seedState("").tasks.map((s) => s.title));
  return starters.has(title);
};

/** One of the board's own starting points that nobody has touched yet: it says what the board is for and is nothing to do. */
export const isUntouchedStarter = (t: Task): boolean => !t.assignee && t.updatedAt === t.createdAt && isStarterTitle(t.title);

/**
 * A task saved before assignees were addresses held `{kind: "user", id, name}` or `{kind: "agent", name}`: read as the address
 * and the name. The board is written back in the new shape on its next change.
 */
export function upgradeAssignee(t: Task): Task {
  const old = t.assignee as unknown;
  if ((old === null || typeof old === "string") && t.assigneeLabel !== undefined) return t; // nearly all of them, and copying a long board takes time
  if (old === null || old === undefined || typeof old === "string") return { ...t, assignee: (old as Task["assignee"]) ?? null, assigneeLabel: t.assigneeLabel ?? null };
  const o = old as { kind?: unknown; id?: unknown; name?: unknown };
  const name = typeof o.name === "string" && o.name ? o.name : null;
  if (o.kind === "user" && typeof o.id === "string" && userAddress(o.id)) return { ...t, assignee: userAddress(o.id), assigneeLabel: name };
  return { ...t, assignee: null, assigneeLabel: o.kind === "agent" ? name : null };
}

function upgradeTasks(tasks: Task[]): { tasks: Task[]; changed: boolean } {
  let changed = false;
  let out: Task[] | null = null;
  for (let i = 0; i < tasks.length; i++) {
    const cur = tasks[i];
    const up = upgradeAssignee(cur);
    if (up !== cur) {
      if (!out) out = tasks.slice();
      out[i] = up;
      changed = true;
    }
  }
  return { tasks: out ?? tasks, changed };
}

/** The board as it is saved, all of it, or null where none is. */
export async function savedBoard(store: Pick<KvStore, "get">, workspace: string): Promise<PersonalState | null> {
  const { state } = await readKept(store, personalKey(workspace));
  return state && { ...state, tasks: upgradeTasks(state.tasks).tasks };
}

/**
 * The workspace's board, seeded (and saved) the first time it is opened. Where something is stored that is not a board, the starting
 * points are answered but never saved over it (`personalApi` says that it could not be read).
 */
export async function loadPersonal(store: KvStore, workspace: string, now = Date.now()): Promise<PersonalState> {
  const key = personalKey(workspace);
  const { raw: got, state } = await readKept(store, key);
  if (state) return { ...state, tasks: upgradeTasks(state.tasks).tasks };
  const seeded = seedState(workspace, now);
  if (got !== undefined && got !== null) return seeded;
  const swapped = store.compareExchange ? await store.compareExchange(key, got ?? undefined, seeded).catch((e) => { if ((e as { code?: unknown })?.code === "unsupported") return null; throw e; }) : null;
  if (swapped === null) await store.set(key, seeded);
  else if (!swapped) {
    const again = await savedBoard(store, workspace);
    if (again) return again;
  }
  return seeded;
}

export function personalBoardMeta(workspace: string): Board {
  return {
    id: personalKey(workspace), workspace: null, project: null,
    columns: PERSONAL_COLUMNS, fields: PERSONAL_FIELDS, cardFields: ["priority"], template: null, onboarded: true, personal: true,
  };
}

const words = (q: string | undefined) => (q ?? "").toLowerCase().split(/\s+/).filter(Boolean);

/** The portal's `board?assignee=&label=&q=` filters, applied locally. */
export function filterPersonal(tasks: Task[], f: ListFilter = {}): Task[] {
  const a = (f.assignee ?? "").trim();
  const al = a.toLowerCase();
  const ws = words(f.q);
  const label = f.label?.trim().toLowerCase();
  const ms = f.milestone?.trim();
  return tasks.filter((t) => {
    if (ms === "none" && t.milestoneId) return false;
    if (ms && ms !== "none" && t.milestoneId !== ms) return false;
    if (a) {
      if (al === "me" && !isAssignedTo(t, PERSONAL_ME.id)) return false;
      if (al === "unassigned" && assigneeKind(t)) return false;
      if ((al === "agents" || al === "bots") && !isBotTask(t)) return false;
      if (al === "mybots" && !(t.assignee && addressParts(t.assignee)?.kind === "bot")) return false;
      if (al.startsWith("agent:") && !(assigneeKind(t) === "agent" && t.assigneeLabel!.toLowerCase() === al.slice(6).trim())) return false;
      const address = parseAddress(a);
      if (address && t.assignee !== address) return false;
    }
    if (label && !t.labels.some((l) => l.toLowerCase() === label)) return false;
    if (ws.length) { const hay = `${t.title}\n${t.notes}`.toLowerCase(); if (!ws.every((w) => hay.includes(w))) return false; }
    return true;
  });
}

/** You, one of your bots (`bot:me/<botId>`) or a free-text agent: the only people a personal board knows. */
function assigneeOf(a: AssigneeIn | null | undefined, label: string | undefined): TaskAssignee | undefined {
  if (a === undefined) return undefined;
  if (a === null) return { assignee: null, assigneeLabel: null };
  if (typeof a !== "string") return { assignee: null, assigneeLabel: a.name };
  const p = addressParts(a);
  if (p?.kind === "user" && p.id === PERSONAL_ME.id && p.host === null) return { assignee: a, assigneeLabel: PERSONAL_ME.name };
  if (p?.kind === "bot" && p.owner === PERSONAL_ME.id && p.host === null) return { assignee: a, assigneeLabel: label?.trim() || p.bot };
  throw Object.assign(new Error("On your personal board a task can be assigned to you, one of your bots or an agent."), { code: "invalid_input" });
}

function columnOf(id: string | undefined): string | undefined {
  if (id === undefined) return undefined;
  if (!PERSONAL_COLUMNS.some((c) => c.id === id)) throw Object.assign(new Error(`This board has no column "${id}". Columns: ${PERSONAL_COLUMNS.map((c) => c.name).join(", ")}.`), { code: "invalid_input" });
  return id;
}

function dueOk(due: string | null | undefined): string | null | undefined {
  if (due === undefined || due === null || due === "") return due === "" ? null : due;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) throw Object.assign(new Error('"due" must be a date like 2026-12-01.'), { code: "invalid_input" });
  if (!realDay(due)) throw Object.assign(new Error(`There is no ${due}. "due" must be a real day like 2026-12-01.`), { code: "invalid_input" });
  return due;
}

/** Field values keyed by id or name; select values by option id or label. What the portal would accept, checked here. */
export function personalFields(before: FieldValues, patch: Record<string, unknown> | undefined): FieldValues {
  if (!patch) return before;
  const out: FieldValues = { ...before };
  for (const [key, raw] of Object.entries(patch)) {
    const def = PERSONAL_FIELDS.find((d) => d.id === key || d.name.toLowerCase() === key.toLowerCase());
    if (!def) throw Object.assign(new Error(`This board has no field "${key}". Fields: ${PERSONAL_FIELDS.map((d) => d.name).join(", ")}.`), { code: "invalid_input" });
    if (raw === null || raw === "" || raw === undefined) { delete out[def.id]; continue; }
    const opt = typeof raw === "string" ? def.options?.find((o) => o.id === raw || o.label.toLowerCase() === raw.trim().toLowerCase()) : undefined;
    if (!opt) throw Object.assign(new Error(`${def.name} must be one of ${def.options?.map((o) => o.label).join(", ")}.`), { code: "invalid_input" });
    out[def.id] = opt.id;
  }
  return out;
}

const invalid = (message: string, detail?: unknown) => Object.assign(new Error(message), { code: "invalid_input", ...(detail ? { detail } : {}) });
const LAST_COLUMN = PERSONAL_COLUMNS[PERSONAL_COLUMNS.length - 1].id;
const FIRST_COLUMN = PERSONAL_COLUMNS[0].id;

/**
 * A task with the blockers the portal would send. A board that never had a blocker returns plain tasks, as before; once one
 * was added every task says what it waits on (possibly nothing), so the view's merge never keeps a blocker that was removed.
 */
const withBlockers = (s: PersonalState, t: Task): Task => blockersIn(s)(t);
/** The same for many tasks of one board: its waits and tasks are gone through once, not once for each task. */
function blockersIn(s: PersonalState): (t: Task) => Task {
  if (!s.deps) return (t) => t;
  const waits = new Map<string, string[]>();
  for (const d of s.deps) { const on = waits.get(d.taskId); if (on) on.push(d.dependsOn); else waits.set(d.taskId, [d.dependsOn]); }
  const byId = waits.size ? new Map(s.tasks.map((t) => [t.id, t] as const)) : new Map<string, Task>();
  return (t) => {
    const blockedBy = (waits.get(t.id) ?? []).flatMap((id): BlockedBy[] => {
      const b = byId.get(id);
      return b ? [{ id: b.id, title: b.title, done: b.column === LAST_COLUMN }] : [];
    });
    return { ...t, blockedBy, blocked: blockedBy.some((b) => !b.done) };
  };
}

/** O(T + D) bulk blocker hydration for board/orgTasks reads (avoids O(T * D + D * T) linear scans). */
function withBlockersAll(s: PersonalState, tasks: Task[]): Task[] {
  if (!s.deps) return tasks;
  if (!tasks.length) return [];
  const taskById = new Map<string, Task>();
  for (const x of s.tasks) {
    taskById.set(x.id, x);
  }
  const depsByTask = new Map<string, string[]>();
  for (const d of s.deps) {
    let list = depsByTask.get(d.taskId);
    if (!list) {
      list = [];
      depsByTask.set(d.taskId, list);
    }
    list.push(d.dependsOn);
  }
  const out: Task[] = [];
  for (const t of tasks) {
    const depIds = depsByTask.get(t.id);
    if (!depIds?.length) {
      out.push({ ...t, blockedBy: [], blocked: false });
      continue;
    }
    const blockedBy: BlockedBy[] = [];
    let blocked = false;
    for (const depId of depIds) {
      const b = taskById.get(depId);
      if (b) {
        const done = b.column === LAST_COLUMN;
        if (!done) blocked = true;
        blockedBy.push({ id: b.id, title: b.title, done });
      }
    }
    out.push({ ...t, blockedBy, blocked });
  }
  return out;
}

/** The portal's gate: a blocked task cannot leave the first column unless it is forced. */
function gateMove(s: PersonalState, cur: Task, to: string, force: boolean | undefined): void {
  if (force || to === cur.column || cur.column !== FIRST_COLUMN || to === FIRST_COLUMN) return;
  const t = withBlockers(s, cur);
  if (!t.blocked) return;
  throw Object.assign(new Error("This task is blocked by unfinished dependencies."), {
    code: "conflict",
    detail: { reason: "blocked_by_dependencies", blockers: (t.blockedBy ?? []).filter((b) => !b.done) },
  });
}

/** Whether `from` can already reach `target` by following "waits on" links (so adding target -> from would close a loop). */
function reaches(deps: PersonalDep[], from: string, target: string): boolean {
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === target) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const d of deps) if (d.taskId === id) stack.push(d.dependsOn);
  }
  return false;
}

const RISKS: Risk[] = ["low", "medium", "high"];
function riskOk(r: unknown): Risk | null | undefined {
  if (r === undefined) return undefined;
  if (r === null || r === "") return null;
  if (typeof r === "string" && (RISKS as string[]).includes(r)) return r as Risk;
  throw invalid('"risk" must be low, medium or high.');
}

function milestoneRef(s: PersonalState, id: string | null | undefined): string | null | undefined {
  if (id === undefined) return undefined;
  if (id === null || id === "") return null;
  if (!(s.milestones ?? []).some((m) => m.id === id)) throw invalid("That milestone no longer exists on your personal board.");
  return id;
}

const withProgress = (s: PersonalState, m: Milestone): Milestone => {
  let totalTasks = 0;
  let doneTasks = 0;
  for (let i = 0; i < s.tasks.length; i++) {
    const t = s.tasks[i];
    if (t.milestoneId === m.id) {
      totalTasks++;
      if (t.column === LAST_COLUMN) doneTasks++;
    }
  }
  return { ...m, totalTasks, doneTasks };
};

/** O(T + M) milestone progress aggregation in a single pass over tasks. */
function milestonesWithProgress(s: PersonalState): Milestone[] {
  const list = s.milestones;
  if (!list?.length) return [];
  const counts = new Map<string, { total: number; done: number }>();
  for (let i = 0; i < s.tasks.length; i++) {
    const t = s.tasks[i];
    const mid = t.milestoneId;
    if (!mid) continue;
    let c = counts.get(mid);
    if (!c) {
      c = { total: 0, done: 0 };
      counts.set(mid, c);
    }
    c.total++;
    if (t.column === LAST_COLUMN) c.done++;
  }
  return list.map((m) => {
    const c = counts.get(m.id);
    return { ...m, totalTasks: c?.total ?? 0, doneTasks: c?.done ?? 0 };
  });
}
const milestoneTitleOk = (t: unknown): string => {
  if (typeof t !== "string" || !t.trim()) throw invalid('A milestone needs a "title".');
  return cutTo(t.trim(), 120);
};
const dueDayOk = (d: unknown): string | null => {
  if (d === undefined || d === null || d === "") return null;
  if (typeof d !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw invalid('"dueDate" must be a date like 2026-12-01.');
  if (!realDay(d)) throw invalid(`There is no ${d}. "dueDate" must be a real day like 2026-12-01.`);
  return d;
};
const notApprovals = () => new Error("Agent runs on a personal board need no approval. Approvals belong to organisation boards.");
/** Decision records (versions, approvals, reviewed work) live on the portal; a personal board keeps only the label and template. */
const notDecisions = () => Object.assign(new Error("Decision records belong to organisation boards. A personal board keeps the decision label and template only."), { code: "unsupported" });

const titleOk = (t: unknown): string => {
  if (typeof t !== "string" || !t.trim()) throw Object.assign(new Error('"title" is required.'), { code: "invalid_input" });
  return cutTo(t.trim(), 200);
};

/** The board's owner, as a writer of a task (the Agent's `PERSONAL_OWNER`). */
export const OWNER_WRITER = "me";
/** Whether only the owner wrote a task's title and notes; a task from before writers were kept is not known to be theirs. */
export const ownerWrote = (t: Pick<Task, "writtenBy">): boolean => !!t.writtenBy?.length && t.writtenBy.every((w) => w === OWNER_WRITER);
/**
 * Whether a bot's task is its owner's own work: they alone wrote it and they gave it to the bot. An app or an agent that only
 * assigns the owner's task to a bot has not had the owner's say either.
 */
export const ownersOwn = (t: Pick<Task, "writtenBy" | "assignedVia">): boolean => ownerWrote(t) && t.assignedVia === OWNER_WRITER;
// never trimmed: dropping a writer would make someone else's words the owner's
const addWriter = (list: string[] | undefined, w: string): string[] => (list?.includes(w) ? list : [...(list ?? []), w]);

/** The work a new assignee starts on a personal board: one of my bots' tasks is queued, anything else has none. */
const workFor = (t: Pick<Task, "assignee">): TaskWork | null => (t.assignee && addressParts(t.assignee)?.kind === "bot" ? { state: "queued" } : null);

/** A personal board's bot work, moved like the portal's: compare-and-set along the same transitions, in the board's queue. */
export interface PersonalWork {
  /**
   * Moves the task's work from `from` to `to`; false when it was no longer `from` (or the move is not allowed). With `host`, a
   * claim names that driver from `claimed` on, and leaving `claimed` or `running` is that driver's alone.
   */
  move(id: string, from: WorkState, to: WorkState, extra?: { wait?: TaskWork["wait"]; error?: string; host?: string; expectedWait?: TaskWork["wait"] }): Promise<boolean>;
  /** `host`'s claim goes on (its run is going); false once another driver holds the task, which stops the run. */
  renew(id: string, host: string): Promise<boolean>;
  /** A claim no driver renewed for {@link PERSONAL_RECLAIM_MS} (its device slept or quit): `host` takes it. */
  reclaim(id: string, host: string): Promise<boolean>;
  /** The bot's report, as a comment from its address. */
  report(id: string, body: string, from: BotAddress, via: string): Promise<void>;
  /**
   * The report waiting for the owner's yes, kept apart from the board (`personal:held:<workspace>:<task>`), so no app reading
   * the board's tasks sees it before the owner lets it go; it survives a restart.
   */
  held(id: string): Promise<PersonalHeld | undefined>;
  /** Decide only the exact report the owner reviewed, with any comment in the same board write. */
  decideHeld(id: string, reviewed: PersonalHeld, decision: "decline" | { body: string }): Promise<boolean>;
  /**
   * Keep a run's report under its claim (`h.host`): only while that claim still runs the task, so a driver whose claim another
   * took never replaces the winner's report. False when the claim is gone.
   */
  hold(id: string, h: PersonalHeld): Promise<boolean>;
  /** Drop the report: with `host`, only that claim's (a driver tidying up after a lost move); without, whatever waits (the owner). */
  dropHeld(id: string, host?: string): Promise<void>;
}

/** A personal task's report that waits for its owner: what the bot wrote, as whom it goes on the task, and the claim that ran it. */
export interface PersonalHeld { text: string; botTitle: string; at: number; host?: string }
const sameHeld = (a: PersonalHeld | null | undefined, b: PersonalHeld): boolean =>
  !!a && a.host === b.host && a.at === b.at && a.botTitle === b.botTitle && a.text === b.text;
/** The longest report (a comment's length). */
export const MAX_PERSONAL_REPORT = 4000;
export const personalHeldKey = (workspace: string, id: string): string => `personal:held:${bare(workspace) || "default"}:${id}`;

/**
 * As the portal does: a change sent with what the task was (`base`) is turned down when that part has changed since, so an agent
 * or another window that got there first keeps what it did. A change without a base is made as before.
 */
function unlessChanged(cur: Task, p: TaskPatch): void {
  const { base } = p;
  if (!base) return;
  for (const field of ["title", "notes", "column", "due", "assignee"] as const) {
    if (p[field] === undefined || !(field in base) || isStill({ [field]: base[field] }, cur) || p[field] === cur[field]) continue;
    throw Object.assign(new Error("This task was changed since you read it. Nothing was saved."), { code: "conflict", detail: { reason: "field_conflict", field, current: cur[field] } });
  }
}

/**
 * A `BoardApi` over `storage.kv`. Writes are serialized through one queue per api, so quick changes in a row never
 * overwrite each other; each one reads the latest board, changes it and saves it. `writer`: who writes through it, the owner
 * (`me`, the board view) or the app or agent whose action does (Team board's worker).
 */
export function personalApi(store: KvStore, ctx: Pick<Ctx, "workspace">, clock: () => number = Date.now, writer: string = OWNER_WRITER): BoardApi {
  return personalBoard(store, ctx, clock, writer).api;
}

/** One change of the whole board, made on what is there at that moment and written in one go, or not at all. */
export type ChangeBoard = <T>(fn: (s: PersonalState, now: number) => T | Promise<T>) => Promise<T>;

/** The personal board's api and its work queue, sharing one write queue. */
export function personalBoard(store: KvStore, ctx: Pick<Ctx, "workspace">, clock: () => number = Date.now, writer: string = OWNER_WRITER): { api: BoardApi; work: PersonalWork; change: ChangeBoard } {
  const ws = ctx.workspace;
  const key = personalKey(ws);
  let queue: Promise<unknown> = Promise.resolve();
  // a host (or a test's store) without the atomic swap: one write at a time from here, as before
  let atomic = !!store.compareExchange;
  const swap = async (expected: unknown, next: unknown): Promise<boolean> => {
    try {
      return await store.compareExchange!(key, expected, next);
    } catch (e) {
      if ((e as { code?: unknown })?.code !== "unsupported") throw e;
      atomic = false;
      await store.set(key, next);
      return true;
    }
  };
  /** Writes the board while it is still what was read: as one value, or in parts once it is long. */
  const save = async (was: Kept, next: PersonalState): Promise<boolean> => {
    const split = !!(was.raw as { more?: unknown[] } | null)?.more?.length;
    try {
      if (atomic && store.swapMany) {
        const l = layOut(next, was, LAST_COLUMN, () => newDriver().slice(4));
        if (l) return await store.swapMany(key, was.raw, { [key]: withOdd(l.main, was, l.drop), ...Object.fromEntries([...l.add].map(([id, part]) => [partKey(key, id), part])) }, l.drop.map((id) => partKey(key, id)));
      }
      if (split) throw boardIsFull();
      const whole = withOdd(next, was, []);
      if (atomic) return await swap(was.raw ?? undefined, whole);
      await store.set(key, whole);
      return true;
    } catch (e) { throw /larger than 1 MB|at most 4 MiB/i.test(e instanceof Error ? e.message : String(e)) ? boardIsFull() : e; }
  };
  // The first read of an empty key seeds it; one that holds something that is not a board is left alone (`boardOrNothing`). Reads that overlap there (the view loads the board and its milestones
  // at once) share one seed: two seeds a millisecond apart get different task ids, and on a host without the atomic swap the
  // later one replaced the board the view already showed, so its first edit failed with "no longer on your personal board".
  let seeding: Promise<PersonalState> | undefined;
  const seed = () => (seeding ??= readKept(store, personalKey(ws)).then((was) => { boardOrNothing(was); return loadPersonal(store, ws, clock()); }).finally(() => { seeding = undefined; }));
  const cloneJson = <V>(v: V): V => {
    if (v === null || typeof v !== "object") return v;
    if (Array.isArray(v)) {
      const a = new Array(v.length);
      for (let i = 0; i < v.length; i++) a[i] = cloneJson(v[i]);
      return a as unknown as V;
    }
    const src = v as Record<string, unknown>;
    const dst: Record<string, unknown> = {};
    const keys = Object.keys(src);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const val = src[k];
      if (val !== undefined) dst[k] = cloneJson(val);
    }
    return dst as V;
  };
  const sameJson = (a: unknown, b: unknown): boolean => {
    if (a === b) return true;
    if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
    if (Array.isArray(a)) {
      if (!Array.isArray(b) || a.length !== b.length) return false;
      for (let i = 0; i < a.length; i++) if (!sameJson(a[i], b[i])) return false;
      return true;
    }
    if (Array.isArray(b)) return false;
    const oa = a as Record<string, unknown>, ob = b as Record<string, unknown>;
    const ka = Object.keys(oa), kb = Object.keys(ob);
    let defA = 0;
    for (let i = 0; i < ka.length; i++) {
      const k = ka[i];
      if (oa[k] === undefined) continue;
      defA++;
      if (!sameJson(oa[k], ob[k])) return false;
    }
    let defB = 0;
    for (let i = 0; i < kb.length; i++) if (ob[kb[i]] !== undefined) defB++;
    return defA === defB;
  };
  const read = async (): Promise<PersonalState> => {
    return (await savedBoard(store, ws)) ?? cloneJson(await seed()); // each reader its own copy
  };
  // One change at a time here; and against the other side (the view, the worker the host wakes), compare-and-set on the board's
  // one key, read again on a conflict. A change that changes nothing writes nothing, so the host is not woken for it.
  const change: ChangeBoard = <T>(fn: (s: PersonalState, now: number) => T | Promise<T>): Promise<T> => {
    const run = queue.then(async () => {
      for (let attempt = 0; ; attempt++) {
        const kept = await readKept(store, key), { state } = kept;
        let base: PersonalState;
        let upgraded = false;
        if (state) {
          const up = upgradeTasks(state.tasks);
          upgraded = up.changed;
          base = up.changed ? { ...state, tasks: up.tasks } : state;
        } else {
          base = await seed();
        }
        const s = cloneJson(base); // fast plain-object clone without JSON stringify/parse round-trips
        const out = await fn(s, clock());
        if (state && !upgraded && sameJson(base, s)) return out;
        if (await save(kept, cloneJson(s))) return out;
        if (attempt >= 30) throw Object.assign(new Error("The board kept changing while this was saved: try again."), { code: "conflict" });
      }
    });
    queue = run.catch(() => {});
    return run;
  };
  const find = (s: PersonalState, id: string) => { const t = s.tasks.find((x) => x.id === id); if (!t) throw notFound(); return t; };
  const out = (s: PersonalState, id: string) => withBlockers(s, find(s, id));
  const data = (s: PersonalState, f?: ListFilter): BoardData => ({
    board: personalBoardMeta(ws), tasks: withBlockersAll(s, filterPersonal(s.tasks, f)), people: [PERSONAL_ME], can: { write: true, delete: true, columns: false },
  });
  const nextId = (s: PersonalState, now: number) => { s.seq += 1; return taskId(now, s.seq); };
  const place = (s: PersonalState, id: string, column: string, index?: number) => { s.tasks = moveLocal(s.tasks, id, column, index); };

  const api: BoardApi = {
    board: async (f: ListFilter = {}) => data(await queue.then(read), f),
    createTask: (t: NewTask) => change((s, now) => {
      const column = columnOf(t.column) ?? PERSONAL_COLUMNS[0].id;
      const task = makeTask(ws, nextId(s, now), now, {
        title: titleOk(t.title), column, order: s.tasks.filter((x) => x.column === column).reduce((m, x) => Math.max(m, x.order + 1), 0),
        notes: typeof t.notes === "string" ? cutTo(t.notes, 10_000) : "",
        ...assigneeOf(t.assignee, t.assigneeLabel), due: dueOk(t.due) ?? null, labels: t.labels ?? [],
        fields: personalFields({}, t.fields), via: t.via ?? null, writtenBy: [writer],
        ...(milestoneRef(s, t.milestoneId) ? { milestoneId: milestoneRef(s, t.milestoneId) } : {}),
        ...(riskOk(t.risk) ? { risk: riskOk(t.risk) } : {}),
      });
      const work = workFor(task);
      if (work) task.work = work;
      if (task.assignee) task.assignedVia = writer;
      s.tasks.push(task);
      return task;
    }),
    updateTask: (id: string, p: TaskPatch) => change((s, now) => {
      const cur = find(s, id);
      unlessChanged(cur, p);
      const column = columnOf(p.column);
      if (column) gateMove(s, cur, column, p.force);
      const milestoneId = milestoneRef(s, p.milestoneId);
      const risk = riskOk(p.risk);
      const next: Task = {
        ...cur,
        ...(p.title !== undefined ? { title: titleOk(p.title) } : {}),
        ...(p.notes !== undefined ? { notes: cutTo(String(p.notes), 10_000) } : {}),
        ...assigneeOf(p.assignee, p.assigneeLabel),
        ...(p.due !== undefined ? { due: dueOk(p.due) ?? null } : {}),
        ...(p.labels !== undefined ? { labels: p.labels } : {}),
        fields: personalFields(cur.fields ?? {}, p.fields),
        updatedAt: now,
        ...(typeof p.base?.was === "number" && standsAt(cur, p.base.updatedAt) ? { asOf: { at: now, was: p.base.was } } : {}),
      };
      if (next.title !== cur.title || next.notes !== cur.notes) next.writtenBy = addWriter(cur.writtenBy, writer);
      if (milestoneId !== undefined) { if (milestoneId) next.milestoneId = milestoneId; else delete next.milestoneId; }
      if (risk !== undefined) { if (risk) next.risk = risk; else delete next.risk; }
      // a new assignee starts over: one of my bots' tasks is queued again, anything earlier is dropped
      if (next.assignee !== cur.assignee) {
        const w = workFor(next);
        if (w) next.work = w; else delete next.work;
        if (next.assignee) next.assignedVia = writer; else delete next.assignedVia;
      }
      s.tasks = s.tasks.map((x) => (x.id === id ? next : x));
      if ((column && column !== cur.column) || p.index !== undefined) place(s, id, column ?? cur.column, p.index);
      return out(s, id);
    }),
    moveTask: (id: string, to: string | MoveArgs, index?: number) => change((s, now) => {
      const a: MoveArgs = typeof to === "string" ? { column: to, index } : to;
      const cur = find(s, id);
      const column = columnOf(a.column)!;
      gateMove(s, cur, column, a.force);
      place(s, id, column, a.index);
      s.tasks = s.tasks.map((x) => (x.id === id ? { ...x, updatedAt: now } : x));
      return out(s, id);
    }),
    deleteTask: (id: string) => change((s) => {
      const task = find(s, id);
      const index = groupByColumn(PERSONAL_COLUMNS, s.tasks)[task.column]?.indexOf(task) ?? 0;
      const deleted: DeletedTask = {
        task, index, comments: s.comments.filter((c) => c.taskId === id), deps: (s.deps ?? []).filter((d) => d.taskId === id || d.dependsOn === id),
      };
      s.tasks = s.tasks.filter((x) => x.id !== id);
      s.comments = s.comments.filter((c) => c.taskId !== id);
      if (s.deps) s.deps = s.deps.filter((d) => d.taskId !== id && d.dependsOn !== id);
      return { deleted: true, was: deleted };
    }),
    restoreTask: (d: DeletedTask) => change((s) => {
      const id = d.task.id;
      if (s.tasks.some((t) => t.id === id)) return out(s, id);
      const task: Task = { ...d.task };
      // what it pointed at may have gone since, or would now go round in a circle
      if (task.milestoneId && !(s.milestones ?? []).some((m) => m.id === task.milestoneId)) delete task.milestoneId;
      // deleting it stopped its bot: the bot starts again only when the owner says so
      if (task.work && (task.work.state === "queued" || task.work.state === "claimed" || task.work.state === "running")) task.work = { state: "waiting_owner", wait: "start" };
      s.tasks.push(task);
      place(s, id, columnOf(task.column) ?? FIRST_COLUMN, d.index);
      const said = new Set(s.comments.map((c) => c.id));
      s.comments.push(...d.comments.filter((c) => !said.has(c.id)));
      for (const link of d.deps) {
        if (!s.tasks.some((t) => t.id === link.taskId) || !s.tasks.some((t) => t.id === link.dependsOn) || reaches(s.deps ?? [], link.dependsOn, link.taskId)) continue;
        s.deps = [...(s.deps ?? []), link];
      }
      return out(s, id);
    }),
    setUpProject: (plan: ProjectPlan) => change((s, now): ProjectMade => {
      const linked = new Set((s.deps ?? []).flatMap((d) => [d.taskId, d.dependsOn]));
      const groups = groupByColumn(PERSONAL_COLUMNS, s.tasks);
      const removed = s.tasks.filter((t) => untouchedSample(t) && !linked.has(t.id))
        .map((task): DeletedTask => ({ task, index: groups[task.column]?.indexOf(task) ?? 0, comments: [], deps: [] }));
      const gone = new Set(removed.map((d) => d.task.id));
      s.tasks = s.tasks.filter((t) => !gone.has(t.id));
      s.seq += 1;
      const milestone: Milestone = {
        id: `ms_${now.toString(36)}${s.seq.toString(36).padStart(3, "0")}`, workspaceId: bare(ws), projectId: null, title: milestoneTitleOk(plan.name),
        description: "", dueDate: dueDayOk(plan.due), status: "open", createdAt: now, updatedAt: now,
      };
      s.milestones = [...(s.milestones ?? []), milestone];
      const added = plan.tasks.map((t) => {
        const column = columnOf(t.column) ?? FIRST_COLUMN;
        const task = makeTask(ws, nextId(s, now), now, {
          title: titleOk(t.title), column, order: s.tasks.filter((x) => x.column === column).reduce((m, x) => Math.max(m, x.order + 1), 0),
          notes: cutTo(t.notes, 10_000), due: dueOk(t.due) ?? null, fields: personalFields({}, t.fields), milestoneId: milestone.id, writtenBy: [writer],
        });
        s.tasks.push(task);
        return task.id;
      });
      return { milestoneId: milestone.id, name: milestone.title, added, removed };
    }),
    undoProject: (made: ProjectMade) => change((s) => {
      const mine = new Set(made.added), linked = new Set((s.deps ?? []).flatMap((d) => [d.taskId, d.dependsOn]));
      const asMade = (t: Task) => mine.has(t.id) && t.updatedAt === t.createdAt && t.commentCount === 0 && !linked.has(t.id);
      const kept = s.tasks.filter((t) => mine.has(t.id) && !asMade(t)).length;
      s.tasks = s.tasks.filter((t) => !asMade(t));
      if (!s.tasks.some((t) => t.milestoneId === made.milestoneId)) s.milestones = (s.milestones ?? []).filter((m) => m.id !== made.milestoneId);
      for (const d of made.removed) {
        if (s.tasks.some((t) => t.id === d.task.id)) continue;
        s.tasks.push({ ...d.task });
        place(s, d.task.id, d.task.column, d.index);
      }
      return { kept };
    }),
    task: async (id: string) => { const s = await queue.then(read); return { task: out(s, id), comments: s.comments.filter((c) => c.taskId === id) }; },
    milestones: async () => milestonesWithProgress(await queue.then(read)),
    createMilestone: (m: MilestoneIn) => change((s, now) => {
      s.seq += 1;
      const made: Milestone = {
        id: `ms_${now.toString(36)}${s.seq.toString(36).padStart(3, "0")}`, workspaceId: bare(ws), projectId: null, title: milestoneTitleOk(m.title),
        description: typeof m.description === "string" ? cutTo(m.description, 2000) : "", dueDate: dueDayOk(m.dueDate), status: "open", createdAt: now, updatedAt: now,
      };
      s.milestones = [...(s.milestones ?? []), made];
      return withProgress(s, made);
    }),
    updateMilestone: (id: string, p: MilestonePatch) => change((s, now) => {
      const cur = (s.milestones ?? []).find((m) => m.id === id);
      if (!cur) throw Object.assign(new Error("That milestone no longer exists."), { code: "not_found" });
      if (p.status !== undefined && p.status !== "open" && p.status !== "closed") throw invalid('"status" must be open or closed.');
      const next: Milestone = {
        ...cur,
        ...(p.title !== undefined ? { title: milestoneTitleOk(p.title) } : {}),
        ...(p.description !== undefined ? { description: cutTo(String(p.description), 2000) } : {}),
        ...(p.dueDate !== undefined ? { dueDate: dueDayOk(p.dueDate) } : {}),
        ...(p.status !== undefined ? { status: p.status } : {}),
        updatedAt: now,
      };
      s.milestones = (s.milestones ?? []).map((m) => (m.id === id ? next : m));
      return withProgress(s, next);
    }),
    deleteMilestone: (id: string) => change((s) => {
      if (!(s.milestones ?? []).some((m) => m.id === id)) throw Object.assign(new Error("That milestone no longer exists."), { code: "not_found" });
      s.milestones = (s.milestones ?? []).filter((m) => m.id !== id);
      s.tasks = s.tasks.map((t) => { if (t.milestoneId !== id) return t; const { milestoneId: _gone, ...rest } = t; return rest; });
      return { ok: true };
    }),
    addDependency: (id: string, dependsOnTaskId: string) => change((s, now) => {
      const t = find(s, id);
      find(s, dependsOnTaskId);
      if (id === dependsOnTaskId) throw invalid("A task cannot wait on itself.");
      const deps = s.deps ?? [];
      if (deps.some((d) => d.taskId === id && d.dependsOn === dependsOnTaskId)) return withBlockers(s, t);
      if (deps.filter((d) => d.taskId === id).length >= MAX_DEPENDENCIES) throw invalid(`A task can wait on at most ${MAX_DEPENDENCIES} others.`);
      if (reaches(deps, dependsOnTaskId, id)) throw invalid("Those tasks would wait on each other.", { reason: "dependency_cycle" });
      s.deps = [...deps, { taskId: id, dependsOn: dependsOnTaskId }];
      s.tasks = s.tasks.map((x) => (x.id === id ? { ...x, updatedAt: now } : x));
      return out(s, id);
    }),
    removeDependency: (id: string, depId: string) => change((s, now) => {
      find(s, id);
      s.deps = (s.deps ?? []).filter((d) => !(d.taskId === id && d.dependsOn === depId));
      s.tasks = s.tasks.map((x) => (x.id === id ? { ...x, updatedAt: now } : x));
      return out(s, id);
    }),
    requestApproval: async () => { throw notApprovals(); },
    approveTask: async () => { throw notApprovals(); },
    rejectTask: async () => { throw notApprovals(); },
    decision: async (): Promise<DecisionRecord> => { throw notDecisions(); },
    suggestDecision: async (): Promise<unknown> => { throw notDecisions(); },
    decideDecision: async (): Promise<unknown> => { throw notDecisions(); },
    recordDecisionReview: async (): Promise<unknown> => { throw notDecisions(); },
    taskDecisions: async (): Promise<WorkDecision[]> => [],
    comments: async (id: string) => { const s = await queue.then(read); find(s, id); return s.comments.filter((c) => c.taskId === id); },
    /** Nothing about one's own board is in an inbox. */
    readComments: async () => ({}),
    addComment: (id: string, body: string, via?: string) => change((s, now) => {
      const t = find(s, id);
      const text = typeof body === "string" ? body.trim() : "";
      if (!text) throw Object.assign(new Error('"body" is required.'), { code: "invalid_input" });
      s.seq += 1;
      const c: Comment = { id: `cmt_${now.toString(36)}${s.seq.toString(36)}`, taskId: id, author: me, via: via ?? null, body: cutTo(text, 4000), createdAt: now };
      s.comments.push(c);
      t.commentCount += 1;
      return c;
    }),
    removeComment: (id: string, comment: string) => change((s) => {
      const t = find(s, id), was = s.comments.find((c) => c.id === comment && c.taskId === id && !c.from);
      if (was) { s.comments = s.comments.filter((c) => c !== was); t.commentCount = Math.max(0, t.commentCount - 1); }
      return out(s, id);
    }),
    restoreComment: (c: Comment) => change((s) => {
      const t = find(s, c.taskId);
      if (!s.comments.some((x) => x.id === c.id)) { s.comments = [...s.comments, c].sort((a, b) => a.createdAt - b.createdAt); t.commentCount += 1; }
      return out(s, c.taskId);
    }),
    config: async () => ({ values: { columns: PERSONAL_COLUMNS, fields: PERSONAL_FIELDS, cardFields: ["priority"], onboarded: true }, sources: {}, layers: {} }),
    putConfig: async () => { throw fixedSetup(); },
    templates: async () => [],
    saveTemplate: async () => { throw fixedSetup(); },
    deleteTemplate: async () => { throw fixedSetup(); },
    applyTemplate: async () => { throw fixedSetup(); },
    createSnapshot: async () => { throw fixedSetup(); },
    // the bots on this device are the only ones a personal board knows (no portal register)
    botMembers: async () => [],
    orgTasks: async (f: ListFilter = {}) => {
      const s = await queue.then(read);
      const last = PERSONAL_COLUMNS[PERSONAL_COLUMNS.length - 1].id;
      const colNames = new Map(PERSONAL_COLUMNS.map((c) => [c.id, c.name]));
      return withBlockersAll(s, filterPersonal(s.tasks, f)).map((t): MyTask => ({
        ...t, scope: { workspace: { id: bare(ws), name: "Personal board" }, project: null },
        columnName: colNames.get(t.column) ?? t.column, done: t.column === last,
      }));
    },
  };
  const work: PersonalWork = {
    move: (id, from, to, extra = {}) => change((s, now) => {
      const t = s.tasks.find((x) => x.id === id);
      if (!t?.work || t.work.state !== from || !workMoveAllowed(from, to)) return false;
      if (extra.expectedWait !== undefined && (t.work.wait ?? null) !== extra.expectedWait) return false;
      if (extra.host && (from === "claimed" || from === "running") && t.work.host && t.work.host !== extra.host) return false;
      // a claim names its driver; so does a report waiting for its owner (the held report is that run's, `hold`)
      const claim = (to === "claimed" || to === "running") && extra.host ? { host: extra.host, claimedAt: now } : to === "waiting_owner" && extra.wait === "result" && extra.host ? { host: extra.host } : {};
      t.work = { state: to, ...claim, ...(to === "waiting_owner" ? { wait: extra.wait ?? "start" } : {}), ...(extra.error && (to === "failed" || to === "waiting_owner") ? { error: cutTo(extra.error, 500) } : {}) };
      t.updatedAt = now;
      return true;
    }),
    renew: (id, host) => change((s, now) => {
      const t = s.tasks.find((x) => x.id === id);
      if (!t?.work || !(t.work.state === "claimed" || t.work.state === "running") || t.work.host !== host) return false;
      t.work = { ...t.work, claimedAt: now };
      return true;
    }),
    reclaim: (id, host) => change((s, now) => {
      const t = s.tasks.find((x) => x.id === id);
      if (!t?.work || !(t.work.state === "claimed" || t.work.state === "running") || (t.work.claimedAt ?? 0) > now - PERSONAL_RECLAIM_MS) return false;
      t.work = { state: "claimed", host, claimedAt: now };
      t.updatedAt = now;
      return true;
    }),
    report: (id, body, from, via) => change((s, now) => {
      const t = find(s, id);
      s.seq += 1;
      s.comments.push({ id: `cmt_${now.toString(36)}${s.seq.toString(36)}`, taskId: id, author: me, via: via.slice(0, 60), from, fromName: via.slice(0, 60), body: cutTo(body.trim(), 4000) || "Done.", createdAt: now });
      t.commentCount += 1;
    }),
    held: async (id) => {
      const h = (await store.get<PersonalHeld>(personalHeldKey(ws, id))) ?? undefined;
      return h && typeof h.text === "string" ? h : undefined;
    },
    decideHeld: async (id, reviewed, decision) => {
      const k = personalHeldKey(ws, id);
      const decided = await change(async (s, now) => {
        const t = s.tasks.find(x => x.id === id);
        if (!t?.assignee || !myBot(t) || t.work?.state !== "waiting_owner" || t.work.wait !== "result" ||
          (t.work.host ?? undefined) !== reviewed.host || !sameHeld(await store.get<PersonalHeld>(k), reviewed)) return false;
        t.updatedAt = now;
        if (decision === "decline") {
          t.work = { state: "failed", error: "You turned it down." };
          return true;
        }
        t.work = { state: "done" };
        s.seq += 1;
        const title = reviewed.botTitle.slice(0, 60);
        s.comments.push({ id: `cmt_${now.toString(36)}${s.seq.toString(36)}`, taskId: id, author: me, via: title, from: t.assignee as BotAddress, fromName: title, body: decision.body, createdAt: now });
        t.commentCount += 1;
        return true;
      });
      if (decided) {
        // A new run may already be starting. Cleanup must not remove its private report.
        try {
          const cur = await store.get<PersonalHeld>(k);
          if (sameHeld(cur, reviewed)) {
            if (atomic && store.compareExchange) await store.compareExchange(k, cur, undefined);
            else if (store.delete) await store.delete(k);
            else await store.set(k, null);
          }
        } catch { /* The board already confirms the decision; cleanup is best effort. */ }
      }
      return decided;
    },
    hold: async (id, h) => {
      const k = personalHeldKey(ws, id);
      const value = { text: cutTo(h.text, MAX_PERSONAL_REPORT), botTitle: h.botTitle.slice(0, 60), at: h.at, ...(h.host ? { host: h.host } : {}) };
      for (let attempt = 0; attempt < 10; attempt++) {
        // under the claim: the task must still be running as `host` (a stale driver's report never lands over the winner's)
        if (h.host) {
          const w = (await queue.then(read)).tasks.find((x) => x.id === id)?.work;
          if (!w || w.state !== "running" || w.host !== h.host) return false;
        }
        const cur = await store.get(k);
        if (!atomic || !store.compareExchange) { await store.set(k, value); return true; }
        try {
          if (await store.compareExchange(k, cur ?? undefined, value)) return true;
        } catch (e) {
          if ((e as { code?: unknown })?.code !== "unsupported") throw e;
          atomic = false;
        }
      }
      return false;
    },
    dropHeld: async (id, host) => {
      const k = personalHeldKey(ws, id);
      // a store with no delete keeps an empty value: it is no report
      const drop = () => (store.delete ? store.delete(k) : store.set(k, null));
      if (!host) return drop();
      const cur = await store.get<PersonalHeld>(k);
      if (!cur || cur.host !== host) return; // another claim's report, or none: not this driver's to drop
      if (!atomic || !store.compareExchange) return drop();
      await store.compareExchange(k, cur, undefined).catch((e) => { if ((e as { code?: unknown })?.code === "unsupported") return drop(); throw e; });
    },
  };
  return { api, work, change };
}

/**
 * What the Agent answered for one personal task (`agent.bot.work.v1 {op: "personal"}`). `results: ask`: the bot's rules hold
 * its report for the owner's yes (whoever wrote the task, an app, reads the board).
 */
export interface PersonalRun { state: "done" | "failed" | "waiting_owner"; text?: string; error?: string; botTitle?: string; results?: "free" | "ask" }

/**
 * One personal task's run: `started` when its owner pressed Start on a task someone else wrote; `budgetMs`: how long it may
 * take; `driver`: whose run it is; `sentAt`: when that driver sent it (a stop it sends after that stops it, wherever it got to).
 */
export type RunPersonal = (botId: string, t: Task, o?: { started?: boolean; budgetMs?: number; driver?: string; sentAt?: number }) => Promise<PersonalRun>;
/**
 * Tell the Agent to stop the run `driver` started on a task (`agent.bot.work.v1 {op: "personal_stop"}`): its claim was lost to
 * another driver, or its time ran out. Only that driver's run stops; the new holder's run of the same task goes on.
 */
export type StopPersonal = (botId: string, taskId: string, driver: string) => Promise<void>;

const WAITS_FOR_START = "An app or an agent wrote it or gave it to the bot, not you: start it yourself when you have read it.";
const NOT_ACCEPTED = "Your rules for this bot say it never takes work like this (Agent, Bot Studio, Work rules).";
/** Why the Agent would not run it (`detail.reason`): `waits_for_owner`, `not_accepted`. */
const refusal = (e: unknown): string | undefined => ((e as { detail?: { reason?: unknown } })?.detail?.reason as string | undefined) ?? undefined;

/** Who drives a personal board's queue, and how often it renews its claim (tests make it quick). */
/**
 * `max`: at most this many runs, then return (the headless driver runs one per call, inside its action's time limit).
 * `deadline`: when the caller's time runs out (unix ms); each run is given what is left, less a margin, and none starts after it.
 */
/**
 * `budgetMs`: how long each run may take when the caller has no deadline of its own (the view: its run must not go on for
 * ever if the view closes). `stop`: tells the Agent to stop a driver's run, this one's when it loses a claim, and the one it
 * takes a stale claim back from (that driver may be a view that closed, or a device that slept).
 */
export interface DriveOptions { host?: string; renewEveryMs?: number; now?: () => number; max?: number; deadline?: number; budgetMs?: number; stop?: StopPersonal }
/** How long a run from the view may take: as long as a claim nobody renews is kept. */
export const VIEW_RUN_BUDGET_MS = 15 * 60_000;
/** Time kept back from a caller's deadline for the run's report and the claim's moves. */
export const DEADLINE_MARGIN_MS = 60_000;
const newDriver = () => `drv_${Math.random().toString(36).slice(2, 12)}`;

/**
 * Renews `host`'s claim on `id` while a run goes on (a timeout chain: the worker's runtime has only setTimeout). The first
 * renewal that finds another driver holding the task marks the run lost: nothing of it is posted.
 */
function keepClaim(board: { work: PersonalWork }, id: string, host: string, every: number): { stop(): void; readonly lost: boolean; readonly whenLost: Promise<void> } {
  let lost = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onLost: () => void = () => {};
  const whenLost = new Promise<void>((r) => { onLost = r; });
  const beat = async () => {
    if (stopped) return;
    if (!(await board.work.renew(id, host).catch(() => true))) { lost = true; onLost(); return; }
    if (!stopped) timer = setTimeout(() => void beat(), every);
  };
  timer = setTimeout(() => void beat(), every);
  return { stop: () => { stopped = true; if (timer !== undefined) clearTimeout(timer); }, get lost() { return lost; }, whenLost };
}

/**
 * Runs a task claimed and running here (as `host`), and reports back on it as the bot. Whether it runs is the Agent's gate,
 * under the bot's rules (Team board cannot know them): one that waits for its owner goes to `waiting_owner`, one the rules never
 * take fails. While it runs, the claim is renewed; a run whose claim another driver took is not reported.
 */
async function runClaimed(board: { api: BoardApi; work: PersonalWork }, t0: Task, bot: string, run: RunPersonal, started: boolean, host: string, renewEveryMs = PERSONAL_RENEW_MS, budgetMs?: number, stop?: StopPersonal): Promise<void> {
  // the task as it is now: an edit since it was listed counts
  const t = (await board.api.task(t0.id).catch(() => ({ task: t0 }))).task;
  const mv = (to: WorkState, extra: { wait?: TaskWork["wait"]; error?: string } = {}) => board.work.move(t.id, "running", to, { ...extra, host });
  const claim = keepClaim(board, t.id, host, renewEveryMs);
  let r: PersonalRun;
  let late: ReturnType<typeof setTimeout> | undefined;
  try {
    // the run is this driver's (`driver`, sent now), so the stop below reaches it, and no one else's, wherever it got to
    const opts = { ...(started ? { started } : {}), ...(budgetMs !== undefined ? { budgetMs } : {}), ...(stop ? { driver: host, sentAt: Date.now() } : {}) };
    const running = Object.keys(opts).length ? run(bot, t, opts) : run(bot, t);
    running.catch(() => {}); // answered after this driver stopped waiting: nothing to do with it
    // stop waiting when the claim is lost (another driver runs it now) or the run's time is up and the Agent has not stopped it
    const got = await Promise.race<PersonalRun | "lost" | "late">([
      running,
      claim.whenLost.then(() => "lost" as const),
      ...(budgetMs !== undefined ? [new Promise<"late">((res) => { late = setTimeout(() => res("late"), budgetMs + DEADLINE_MARGIN_MS / 2); })] : []),
    ]);
    // lost (another driver runs it now) or late: the Agent's run stops too, at once, instead of going on to its own time
    if (got === "lost") { claim.stop(); await stop?.(bot, t.id, host).catch(() => {}); return; }
    if (got === "late") { claim.stop(); await stop?.(bot, t.id, host).catch(() => {}); if (!claim.lost) await mv("failed", { error: "The run took longer than its time and was stopped." }); return; }
    r = got;
  } catch (e) {
    claim.stop();
    if (claim.lost) return;
    const why = refusal(e);
    if (why === "waits_for_owner" && !started) await mv("waiting_owner", { wait: "start", error: WAITS_FOR_START });
    else await mv("failed", { error: why === "not_accepted" ? NOT_ACCEPTED : e instanceof Error ? e.message : String(e) });
    return;
  } finally {
    if (late !== undefined) clearTimeout(late);
  }
  claim.stop();
  if (claim.lost) return;
  if (r.state === "waiting_owner") await mv("waiting_owner", { wait: "approval", error: "It stopped for an approval: run it with Agent to answer it." });
  else if (r.state === "failed") await mv("failed", { error: r.error ?? "The run failed." });
  else if (r.results === "ask") {
    // whoever wrote it (an app reads the board) sees the report only once the owner lets it go
    // kept under this claim: none when another driver took the task over meanwhile, and only this claim's goes if the move fails
    if (!(await board.work.hold(t.id, { text: (r.text ?? "").trim() || "Done.", botTitle: r.botTitle ?? t.assigneeLabel ?? bot, at: Date.now(), host }))) return;
    if (!(await mv("waiting_owner", { wait: "result", error: "Its report waits for you: read it, then post it or turn it down." }))) await board.work.dropHeld(t.id, host);
  } else if (await mv("done")) {
    // done only while this driver held it: the report follows the move, once
    await board.work.report(t.id, r.text ?? "Done.", t.assignee as BotAddress, r.botTitle ?? t.assigneeLabel ?? bot);
  }
}

/**
 * The owner lets a personal task's held report go: `text`, what they read (and perhaps edited), is posted as the bot and the
 * work is done. False when no report waits there.
 */
export async function postPersonalHeld(board: { work: PersonalWork }, id: string, text: string, reviewed: PersonalHeld): Promise<boolean> {
  const body = text.trim();
  if (!body || body.length > MAX_PERSONAL_REPORT) throw Object.assign(new Error(`A report is 1–${MAX_PERSONAL_REPORT} characters.`), { code: "invalid_input" });
  return board.work.decideHeld(id, reviewed, { body });
}

/** The owner turns down the waiting step they saw, or the exact report they reviewed. */
export async function declinePersonalWork(board: { work: PersonalWork }, id: string, wait: TaskWork["wait"], reviewed?: PersonalHeld): Promise<boolean> {
  if (wait === "result") return reviewed ? board.work.decideHeld(id, reviewed, "decline") : false;
  return board.work.move(id, "waiting_owner", "failed", { expectedWait: wait ?? null, error: "You turned it down." });
}

const myBot = (t: Task): string | null => {
  const p = t.assignee ? addressParts(t.assignee) : null;
  return p?.kind === "bot" && p.host === null ? p.bot : null;
};

/**
 * The personal board's queue, driven on this device: each queued task of one of my bots is claimed, handed to the Agent (whose
 * gate, under the bot's rules, runs it held to Ask, stopping at the first approval, or says it waits for its owner or is never
 * taken), and reported back on the task as the bot. A task an app or an agent wrote (through Team board's actions) waits for
 * its owner to start it (`startPersonalWork`) unless the bot's rules let that app start it. Returns how many were handed over.
 * A task another driver took meanwhile is left to it.
 */
export async function drivePersonalWork(board: { api: BoardApi; work: PersonalWork }, run: RunPersonal, o: DriveOptions = {}): Promise<number> {
  const host = o.host ?? newDriver();
  const now = o.now ?? Date.now;
  const { tasks } = await board.api.board();
  let ran = 0;
  for (const t of tasks) {
    if (o.max !== undefined && ran >= o.max) break;
    // no run starts that could not finish inside the caller's time; one with no deadline has a time of its own
    const left = o.deadline !== undefined ? o.deadline - Date.now() - DEADLINE_MARGIN_MS : undefined;
    if (left !== undefined && left <= 0) break;
    const budget = left !== undefined && o.budgetMs !== undefined ? Math.min(left, o.budgetMs) : left ?? o.budgetMs;
    const bot = myBot(t);
    if (!bot || !t.work) continue;
    // queued work, and a claim nobody renewed for a while (the device that took it slept or quit)
    const stale = (t.work.state === "claimed" || t.work.state === "running") && (t.work.claimedAt ?? 0) <= now() - PERSONAL_RECLAIM_MS;
    if (t.work.state === "queued") { if (!(await board.work.move(t.id, "queued", "claimed", { host }))) continue; }
    else if (stale) {
      const was = t.work.host;
      if (!(await board.work.reclaim(t.id, host))) continue;
      // the driver it was taken from may still be running it (a closed view does not stop its run): its run stops now
      if (was && was !== host) await o.stop?.(bot, t.id, was).catch(() => {});
    }
    else continue;
    if (!(await board.work.move(t.id, "claimed", "running", { host }))) continue;
    ran++;
    await runClaimed(board, t, bot, run, false, host, o.renewEveryMs, budget, o.stop);
  }
  return ran;
}

/** The owner starts a personal task that waits for them (someone else wrote it): run now, held to Ask. False when it no longer waits. */
export async function startPersonalWork(board: { api: BoardApi; work: PersonalWork }, id: string, run: RunPersonal, stop?: StopPersonal, budgetMs?: number): Promise<boolean> {
  const { task: t } = await board.api.task(id);
  const bot = myBot(t);
  if (!bot || t.work?.state !== "waiting_owner" || t.work.wait !== "start") return false;
  const host = newDriver();
  if (!(await board.work.move(id, "waiting_owner", "claimed", { host })) || !(await board.work.move(id, "claimed", "running", { host }))) return false;
  await runClaimed(board, t, bot, run, true, host, PERSONAL_RENEW_MS, budgetMs, stop);
  return true;
}
