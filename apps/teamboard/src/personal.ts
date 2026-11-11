// The personal board: what Team board is in a local workspace, where there is no organisation portal to reach.
// One `storage.kv` key per local workspace holds its columns' tasks and comments. It speaks the same `BoardApi` as the
// portal client, so the board view, the task sheet and the worker's actions work on it unchanged.
// No DOM and no host calls here: the view and the worker each pass their own `KvStore`.
import { bare, moveLocal } from "./core";
import type { Assignee, AssigneeIn, Board, BoardData, Column, Comment, Ctx, FieldDef, FieldValues, MyTask, Person, Task } from "./core";
import type { BoardApi, ListFilter, NewTask, TaskPatch } from "./portal";

/** The little of `storage.kv` the personal board needs. */
export interface KvStore {
  get<T = unknown>(key: string): Promise<T | null | undefined>;
  set(key: string, value: unknown): Promise<void>;
}

export const PERSONAL_PREFIX = "personal:board:";
/** Scoped by the local workspace id, so each local workspace keeps its own board. */
export const personalKey = (workspace: string): string => `${PERSONAL_PREFIX}${bare(workspace) || "default"}`;

/** The only person on a personal board. */
export const PERSONAL_ME: Person = { id: "me", name: "You", email: "", role: "owner" };
export const PERSONAL_COLUMNS: Column[] = [{ id: "todo", name: "To Do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }];
export const PERSONAL_FIELDS: FieldDef[] = [{
  id: "priority", name: "Priority", type: "select",
  options: [{ id: "low", label: "Low", color: "gray" }, { id: "medium", label: "Medium", color: "blue" }, { id: "high", label: "High", color: "orange" }, { id: "urgent", label: "Urgent", color: "red" }],
}];

export interface PersonalState { v: 1; seq: number; createdAt: number; tasks: Task[]; comments: Comment[] }

const me = { id: PERSONAL_ME.id, name: PERSONAL_ME.name };
const notFound = () => Object.assign(new Error("That task is no longer on your personal board."), { code: "not_found" });
const fixedSetup = () => new Error("A personal board keeps a simple To Do, Doing, Done setup. Board settings and templates belong to organisation boards.");

function makeTask(workspace: string, id: string, now: number, t: Partial<Task> & Pick<Task, "title" | "column" | "order">): Task {
  return {
    id, boardId: personalKey(workspace), workspaceId: bare(workspace), projectId: null,
    notes: "", assignee: null, due: null, labels: [], fields: {}, createdBy: me, via: null, createdAt: now, updatedAt: now, commentCount: 0,
    ...t,
  };
}

const taskId = (now: number, seq: number) => `tsk_${now.toString(36)}${seq.toString(36).padStart(3, "0")}`;

/** A first board that shows what it is for: three real starting points, never an empty page. */
export function seedState(workspace: string, now = Date.now()): PersonalState {
  const tasks = [
    makeTask(workspace, taskId(now, 1), now, {
      title: "Explore the files in this workspace", column: "todo", order: 0, labels: ["Getting started"], fields: { priority: "medium" },
      notes: "Open Files and skim the main folders. Jot down anything that needs attention (a stale README, a TODO, a config to tidy) and add each one here as its own card.",
    }),
    makeTask(workspace, taskId(now, 2), now, {
      title: "Hand a task to the Agent", column: "todo", order: 1, labels: ["Agent"], fields: { priority: "high" },
      notes: "Pick a card and press Run with Agent. The Agent gets the title, status, priority and these notes as a ready-to-send prompt; you review it before anything runs.",
    }),
    makeTask(workspace, taskId(now, 3), now, {
      title: "Draft a note or blueprint for your next idea", column: "doing", order: 0, labels: ["Planning"], fields: { priority: "medium" },
      notes: "Write a short plan in Notes, or start a blueprint in Builder: the goal, the first three steps and what done looks like. Move this card to Done when the draft exists.",
    }),
  ];
  return { v: 1, seq: tasks.length, createdAt: now, tasks, comments: [] };
}

const validState = (v: unknown): v is PersonalState =>
  !!v && typeof v === "object" && (v as PersonalState).v === 1 && Array.isArray((v as PersonalState).tasks) && Array.isArray((v as PersonalState).comments);

/** The workspace's board, seeded (and saved) the first time it is opened. */
export async function loadPersonal(store: KvStore, workspace: string, now = Date.now()): Promise<PersonalState> {
  const key = personalKey(workspace);
  const got = await store.get<PersonalState>(key);
  if (validState(got)) return got;
  const seeded = seedState(workspace, now);
  await store.set(key, seeded);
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
  return tasks.filter((t) => {
    if (a) {
      if (al === "me" && !(t.assignee?.kind === "user" && t.assignee.id === PERSONAL_ME.id)) return false;
      if (al === "unassigned" && t.assignee) return false;
      if (al === "agents" && t.assignee?.kind !== "agent") return false;
      if (al.startsWith("agent:") && !(t.assignee?.kind === "agent" && t.assignee.name.toLowerCase() === al.slice(6).trim())) return false;
      if (al.startsWith("user:") && !(t.assignee?.kind === "user" && t.assignee.id === a.slice(5).trim())) return false;
    }
    if (label && !t.labels.some((l) => l.toLowerCase() === label)) return false;
    if (ws.length) { const hay = `${t.title}\n${t.notes}`.toLowerCase(); if (!ws.every((w) => hay.includes(w))) return false; }
    return true;
  });
}

function assigneeOf(a: AssigneeIn | null | undefined): Assignee | undefined {
  if (a === undefined) return undefined;
  if (a === null) return null;
  if (a.kind === "agent") return { kind: "agent", name: a.name };
  if (a.id === PERSONAL_ME.id) return { kind: "user", id: PERSONAL_ME.id, name: PERSONAL_ME.name };
  throw Object.assign(new Error("On your personal board a task can be assigned to you or to an agent."), { code: "invalid_input" });
}

function columnOf(id: string | undefined): string | undefined {
  if (id === undefined) return undefined;
  if (!PERSONAL_COLUMNS.some((c) => c.id === id)) throw Object.assign(new Error(`This board has no column "${id}". Columns: ${PERSONAL_COLUMNS.map((c) => c.name).join(", ")}.`), { code: "invalid_input" });
  return id;
}

function dueOk(due: string | null | undefined): string | null | undefined {
  if (due === undefined || due === null || due === "") return due === "" ? null : due;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) throw Object.assign(new Error('"due" must be a date like 2026-12-01.'), { code: "invalid_input" });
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

const titleOk = (t: unknown): string => {
  if (typeof t !== "string" || !t.trim()) throw Object.assign(new Error('"title" is required.'), { code: "invalid_input" });
  return t.trim().slice(0, 200);
};

/**
 * A `BoardApi` over `storage.kv`. Writes are serialized through one queue per api, so quick changes in a row never
 * overwrite each other; each one reads the latest board, changes it and saves it.
 */
export function personalApi(store: KvStore, ctx: Pick<Ctx, "workspace">, clock: () => number = Date.now): BoardApi {
  const ws = ctx.workspace;
  const key = personalKey(ws);
  let queue: Promise<unknown> = Promise.resolve();
  const read = () => loadPersonal(store, ws, clock());
  const change = <T>(fn: (s: PersonalState, now: number) => T): Promise<T> => {
    const run = queue.then(async () => {
      const s = JSON.parse(JSON.stringify(await read())) as PersonalState; // the worker's runtime has no structuredClone
      const out = fn(s, clock());
      await store.set(key, s);
      return out;
    });
    queue = run.catch(() => {});
    return run;
  };
  const find = (s: PersonalState, id: string) => { const t = s.tasks.find((x) => x.id === id); if (!t) throw notFound(); return t; };
  const data = (s: PersonalState, f?: ListFilter): BoardData => ({
    board: personalBoardMeta(ws), tasks: filterPersonal(s.tasks, f), people: [PERSONAL_ME], can: { write: true, delete: true, columns: false },
  });
  const nextId = (s: PersonalState, now: number) => { s.seq += 1; return taskId(now, s.seq); };
  const place = (s: PersonalState, id: string, column: string, index?: number) => { s.tasks = moveLocal(s.tasks, id, column, index); };

  return {
    board: async (f: ListFilter = {}) => data(await queue.then(read), f),
    createTask: (t: NewTask) => change((s, now) => {
      const column = columnOf(t.column) ?? PERSONAL_COLUMNS[0]!.id;
      const task = makeTask(ws, nextId(s, now), now, {
        title: titleOk(t.title), column, order: s.tasks.filter((x) => x.column === column).reduce((m, x) => Math.max(m, x.order + 1), 0),
        notes: typeof t.notes === "string" ? t.notes.slice(0, 10_000) : "",
        assignee: assigneeOf(t.assignee) ?? null, due: dueOk(t.due) ?? null, labels: t.labels ?? [],
        fields: personalFields({}, t.fields), via: t.via ?? null,
      });
      s.tasks.push(task);
      return task;
    }),
    updateTask: (id: string, p: TaskPatch) => change((s, now) => {
      const cur = find(s, id);
      const column = columnOf(p.column);
      const next: Task = {
        ...cur,
        ...(p.title !== undefined ? { title: titleOk(p.title) } : {}),
        ...(p.notes !== undefined ? { notes: String(p.notes).slice(0, 10_000) } : {}),
        ...(p.assignee !== undefined ? { assignee: assigneeOf(p.assignee) ?? null } : {}),
        ...(p.due !== undefined ? { due: dueOk(p.due) ?? null } : {}),
        ...(p.labels !== undefined ? { labels: p.labels } : {}),
        fields: personalFields(cur.fields ?? {}, p.fields),
        updatedAt: now,
      };
      s.tasks = s.tasks.map((x) => (x.id === id ? next : x));
      if ((column && column !== cur.column) || p.index !== undefined) place(s, id, column ?? cur.column, p.index);
      return find(s, id);
    }),
    moveTask: (id: string, column: string, index?: number) => change((s, now) => {
      find(s, id);
      place(s, id, columnOf(column)!, index);
      s.tasks = s.tasks.map((x) => (x.id === id ? { ...x, updatedAt: now } : x));
      return find(s, id);
    }),
    deleteTask: (id: string) => change((s) => {
      find(s, id);
      s.tasks = s.tasks.filter((x) => x.id !== id);
      s.comments = s.comments.filter((c) => c.taskId !== id);
      return { deleted: true };
    }),
    task: async (id: string) => { const s = await queue.then(read); return { task: find(s, id), comments: s.comments.filter((c) => c.taskId === id) }; },
    comments: async (id: string) => { const s = await queue.then(read); find(s, id); return s.comments.filter((c) => c.taskId === id); },
    addComment: (id: string, body: string, via?: string) => change((s, now) => {
      const t = find(s, id);
      const text = typeof body === "string" ? body.trim() : "";
      if (!text) throw Object.assign(new Error('"body" is required.'), { code: "invalid_input" });
      s.seq += 1;
      const c: Comment = { id: `cmt_${now.toString(36)}${s.seq.toString(36)}`, taskId: id, author: me, via: via ?? null, body: text.slice(0, 4000), createdAt: now };
      s.comments.push(c);
      t.commentCount += 1;
      return c;
    }),
    config: async () => ({ values: { columns: PERSONAL_COLUMNS, fields: PERSONAL_FIELDS, cardFields: ["priority"], onboarded: true }, sources: {}, layers: {} }),
    putConfig: async () => { throw fixedSetup(); },
    templates: async () => [],
    saveTemplate: async () => { throw fixedSetup(); },
    deleteTemplate: async () => { throw fixedSetup(); },
    applyTemplate: async () => { throw fixedSetup(); },
    createSnapshot: async () => { throw fixedSetup(); },
    orgTasks: async (f: ListFilter = {}) => {
      const s = await queue.then(read);
      const last = PERSONAL_COLUMNS[PERSONAL_COLUMNS.length - 1]!.id;
      return filterPersonal(s.tasks, f).map((t): MyTask => ({
        ...t, scope: { workspace: { id: bare(ws), name: "Personal board" }, project: null },
        columnName: PERSONAL_COLUMNS.find((c) => c.id === t.column)?.name ?? t.column, done: t.column === last,
      }));
    },
  };
}
