// A team board without a connection (docs/design/collaboration-framework.md, "A team board without a connection"). The board as it
// was last read is kept on this device, and so is what somebody adds, moves or changes while the Portal cannot be reached: the board
// shows it as if it were saved, marked, and it goes out the next time the board is read. Every change goes with what the task was
// before it, so it never takes the place of a newer one a teammate made: that part is not sent, and the person is told and picks.
//
// A comment waits the same way, behind the ones of its task that wait already. The comments of a task that were read before are in
// keptTalk.ts. So does a line that Board writes for the person, like a hand-over's note or "How is this going?": it goes after the
// change it belongs to, and is not sent when somebody else has the task by then.
//
// Only what is safe to say later is kept. Moving to Done where a review is asked for, deleting, approving and the board's own
// settings need the Portal's answer at that moment, so they fail as they always did.
import { trueWhileHeldBy } from "@mini/briefs/handover";
import { addressParts, type TaskAssignee, userAddress } from "@mini/types";
import { assignedUserId, moveLocal, type AssigneeIn, type BoardData, type Comment, type Milestone, type Person, type Task } from "./core";
import { keptTalk, type ReadTalk } from "./keptTalk";
import { EMPTY, type Draft } from "./mentionPick";
import type { KvStore } from "./personal";
import type { BoardApi, MoveArgs, NewTask, TaskPatch } from "./portal";

/** A task that is only on this device so far. */
const WAITING = "waiting-";
export const onlyHere = (id: string): boolean => id.startsWith(WAITING);

/** How long a save may hang before the change is kept here and the person goes on. */
const SLOW_MS = 8_000;
/** The board is written down at most this often, and a value may hold 1 MB. */
const SAVE_MS = 15_000, SAVE_MAX = 900_000, SAME_MS = 5 * 60_000;
/** A larger board lies in several values, up to about this many (some 6,000 tasks). */
const PARTS = 5, MOST_PARTS = 8;
/** One view sends at a time; a view that closed while it sent holds the others up no longer than this. */
const LEASE_MS = 45_000;
/** A change the Portal fails on this often, while it answers everything else, is one it cannot take. */
const TRIES = 5;
/** Rows of what was not taken. Each holds words of the person, so this is more than anybody changes in a long time offline. */
const MOST_REFUSED = 1_000;
/** Clocks of two machines differ a little: a comment this much older than the first try can still be that one. */
const SKEW_MS = 60_000;

export interface AddOp { kind: "add"; id: string; at: number; input: NewTask; /** It went out and no answer came: one like it, made after the newest task the board had then, is this one. */ after?: number; tries?: number; /** The board has no place for some part of it (a column that is gone): its words go first, and the rest as a change of it. */ words?: true }
export interface ChangeOp { kind: "change"; id: string; at: number; title: string; patch: TaskPatch; base: Partial<Task>; /** With a place in a column (`patch.index`): the task it was put under, null at the top. Its number says nothing once others moved. */ above?: string | null; tries?: number }
export type Op = AddOp | ChangeOp;
/** A comment that waits. `words` is what stood in the box, to go back there. `tried`: when it first went out, so it may be there already. */
export interface SayOp { id: string; at: number; task: string; title: string; body: string; words: Draft; parent?: string; tried?: number; tries?: number; /** Board wrote it for the person, in a form that it reads back: it is not theirs to edit. */ note?: true }
/** A comment that waits, as the parts of Board read one that is there: what was asked or handed over here is not asked again. */
export const waitingComment = (s: SayOp, me: Me): Comment => ({ id: `${WAITING}${s.id}`, taskId: s.task, author: { id: me.id, name: me.name }, via: null, body: s.body, createdAt: s.at, thread: { parentId: s.parent ?? null, reactions: [] } });
/** What was not taken. `field` is set where a teammate changed the same thing first: `theirs` is what it is now. */
export interface Refusal { id: string; at: number; title: string; why: string; task?: string; field?: string; mine?: unknown; theirs?: unknown; mineLabel?: string; add?: NewTask; patch?: TaskPatch; /** What the task was before `patch`. */ base?: Partial<Task>; say?: SayOp; /** Not sent because the person was taken off this board: what waited, to go out by itself if they are let in again. */ out?: Op | SayOp }
interface Kept { v: 1; ops: Op[]; refused: Refusal[]; says?: SayOp[]; lease?: { by: string; until: number } }
interface Snapshot { v: 1; at: number; data: BoardData; milestones?: Milestone[]; me?: Me; /** Tasks left out, so that it fits. */ cut?: number; /** The other values with the rest of its tasks; `cut` counts those too, for a Mini that does not know of them. */ more?: More }
interface More { slot: "a" | "b"; count: number; stamp: string }
interface Part { stamp: string; tasks: Task[] }
export type Me = { id: string; name: string };

export interface LastBoard { at: number; data: BoardData; milestones?: Milestone[]; me?: Me; cut: number }
export interface OfflineBoard {
  api: BoardApi;
  /** A read of the board: sends what waits, then answers with the board and whatever still does. */
  read(fetch?: () => Promise<BoardData>): Promise<BoardData>;
  /** The connection is gone, and the board shown is the one a change is kept against. */
  keeping(): boolean;
  /** The last board that was read, on this device, with what waits drawn in. */
  last(): Promise<LastBoard | null>;
  /** A task as the Portal last had it, without what waits. */
  known(id: string): Task | undefined;
  /** Something else found the connection gone: what is changed now is kept without trying first. */
  cut(): void;
  now(): OfflineNow;
  subscribe(fn: () => void): () => void;
  remember(me: Me): void;
  /** The Portal's id of a task that was made here, once it is sent. */
  sentAs(id: string): string | undefined;
  /** The comments of a task: the Portal's, or without a connection the ones read last here, with when that was. */
  comments(id: string): Promise<ReadTalk>;
  /** Says something on a task. Null when it waits here. */
  say(task: Pick<Task, "id" | "title">, words: Draft, body: string, parent?: string): Promise<Comment | null>;
  /** Takes a comment that waits back, to write on. Null when it is on its way or gone. */
  unsay(id: string): Promise<Draft | null>;
  /** Send my words after all, over a teammate's. */
  useMine(id: string): Promise<void>;
  dismiss(id: string): Promise<void>;
  close(): void;
}
export interface OfflineNow {
  offline: boolean;
  /** Tasks with a change that waits. */
  waiting: ReadonlySet<string>;
  refused: readonly Refusal[];
  says: readonly SayOp[];
  /** Tasks with anything that waits, comments too, and how many things that is. */
  marked: ReadonlySet<string>; count: number;
}
export const NOTHING_WAITS: OfflineNow = { offline: false, waiting: new Set(), refused: [], says: [], marked: new Set(), count: 0 };

const codeOf = (e: unknown) => (e as { code?: unknown } | null)?.code;
/** The Portal was not reached, or its answer was lost. Anything else is an answer. */
export const notReached = (e: unknown): boolean => { const c = codeOf(e); return c === "upstream_error" || c === "network_error" || c === "timeout"; };
/** The board is there no more, or not for this person. */
export const outOfIt = (e: unknown): boolean => { const c = codeOf(e); return c === "forbidden" || c === "not_found"; };
/** Nothing is wrong with the change itself: signed out, or asked to wait. */
const notNow = (e: unknown): boolean => { const c = codeOf(e); return notReached(e) || c === "unauthenticated" || c === "rate_limited" || c === "capability_not_granted"; };
const trimmed = (s: string) => s.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");

const META = ["base", "workflowRevision", "reviewedRevision", "index", "above", "force", "via", "viaApp", "assigneeLabel"];
const parts = (p: TaskPatch): string[] => Object.keys(p).filter((k) => !META.includes(k) && (p as Record<string, unknown>)[k] !== undefined);
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

function assigned(a: AssigneeIn | null, label: string | undefined, people: readonly Person[]): TaskAssignee {
  if (!a) return { assignee: null, assigneeLabel: null };
  if (typeof a !== "string") return { assignee: null, assigneeLabel: a.name ?? null };
  const p = addressParts(a);
  return { assignee: a, assigneeLabel: p?.kind === "user" ? people.find((x) => x.id === p.id)?.name ?? label ?? null : label ?? p?.bot ?? null };
}

function withFields(was: Task["fields"] | undefined, change: Record<string, unknown>): Task["fields"] {
  const out: Record<string, unknown> = { ...was };
  for (const [k, v] of Object.entries(change)) { if (v === null || v === undefined) delete out[k]; else out[k] = v; }
  return out as Task["fields"];
}

/** A new task as its words alone, which every board has a place for. */
const wordsOnly = ({ title, notes, via, viaApp }: NewTask): NewTask => ({ title, ...(notes ? { notes } : {}), ...(via ? { via } : {}), ...(viaApp ? { viaApp } : {}) });

/** The task as the change leaves it. Its `updatedAt` stays: that is the Portal's to say. */
export function patched(t: Task, p: TaskPatch, people: readonly Person[]): Task {
  return {
    ...t,
    ...(p.title !== undefined ? { title: trimmed(p.title) } : {}),
    ...(p.notes !== undefined ? { notes: p.notes.replace(/\p{White_Space}+$/u, "") } : {}),
    ...(p.assignee !== undefined ? assigned(p.assignee, p.assigneeLabel, people) : {}),
    ...(p.due !== undefined ? { due: p.due } : {}),
    ...(p.milestoneId !== undefined ? { milestoneId: p.milestoneId } : {}),
    ...(p.risk !== undefined ? { risk: p.risk } : {}),
    ...(p.labels !== undefined ? { labels: p.labels } : {}),
    ...(p.fields !== undefined ? { fields: withFields(t.fields, p.fields) } : {}),
  };
}

function made(op: AddOp, b: BoardData, tasks: readonly Task[], me: Me | undefined): Task {
  const i = op.input, column = i.column ?? b.board.columns[0]?.id ?? "";
  const bare: Task = {
    id: op.id, boardId: b.board.id, workspaceId: b.board.workspaceId ?? "", projectId: b.board.projectId ?? null, title: "", notes: "", column,
    order: tasks.reduce((m, t) => (t.column === column ? Math.max(m, t.order + 1) : m), 0),
    assignee: null, assigneeLabel: null, due: null, labels: [], fields: {}, createdBy: me ?? { id: "", name: "You" }, via: i.via ?? null,
    createdAt: op.at, updatedAt: op.at, commentCount: 0,
  };
  return patched(bare, i as TaskPatch, b.people);
}

/** The board with what waits drawn in. */
export function overlay(b: BoardData, ops: readonly Op[], me?: Me): BoardData {
  if (!ops.length) return b;
  let tasks = b.tasks;
  for (const op of ops) {
    if (op.kind === "add") { if (!tasks.some((t) => t.id === op.id)) tasks = [...tasks, made(op, b, tasks, me)]; continue; }
    const was = tasks.find((t) => t.id === op.id);
    if (!was) continue;
    const given = me && op.patch.assignee ? userAddress(me.id) : null;
    const next = { ...patched(was, op.patch, b.people), ...(given ? { assignedBy: given } : {}) };
    tasks = tasks.map((t) => (t === was ? next : t));
    const to = op.patch.column;
    if ((to !== undefined && to !== was.column) || op.patch.index !== undefined) tasks = moveLocal(tasks, op.id, to ?? was.column, op.patch.index);
  }
  return { ...b, tasks };
}

/** One change on top of another of the same task: the newest words, and what the task was before the first of them. Null once nothing is left. */
export function folded(op: ChangeOp | undefined, id: string, at: number, title: string, patch: TaskPatch, was: Partial<Task>): ChangeOp | null {
  const { base: given, workflowRevision: _w, reviewedRevision: _r, above: _a, ...p } = patch;
  const base: Record<string, unknown> = { ...op?.base };
  const next = { ...op?.patch, ...p } as Record<string, unknown>;
  if (p.fields) next.fields = { ...(op?.patch.fields ?? {}), ...p.fields };
  const from = { ...was, ...given } as Record<string, unknown>;
  // The number was a place in the column it was moved to then.
  if (p.column !== undefined && p.index === undefined) delete next.index;
  for (const k of parts(p)) {
    if (k === "fields") {
      const had = { ...(base.fields as object | undefined) } as Record<string, unknown>, now = (from.fields ?? {}) as Record<string, unknown>;
      for (const f of Object.keys(p.fields ?? {})) if (!(f in had)) had[f] = now[f] ?? null;
      base.fields = had;
    } else if (!(k in base)) {
      base[k] = from[k] ?? null;
      if (k === "assignee") base.assigneeLabel = from.assigneeLabel ?? null;
    }
  }
  // Put back to what it was, it is no change.
  for (const k of parts(next as TaskPatch)) {
    if (k === "fields") {
      const f = next.fields as Record<string, unknown>, had = base.fields as Record<string, unknown>;
      for (const key of Object.keys(f)) if (same(f[key], had[key])) { delete f[key]; delete had[key]; }
      if (!Object.keys(f).length) { delete next.fields; delete base.fields; }
    } else if (same(next[k], base[k]) && (k !== "assignee" || same(next.assigneeLabel, base.assigneeLabel) || next.assignee !== null) && !(k === "column" && next.index !== undefined)) dropPart(next, base, k);
  }
  return parts(next as TaskPatch).length || next.index !== undefined ? { kind: "change", id, at: op?.at ?? at, title, patch: next as TaskPatch, base: base as Partial<Task> } : null;
}
function dropPart(patch: Record<string, unknown>, base: Record<string, unknown>, k: string): void {
  delete patch[k]; delete base[k];
  if (k === "assignee") { delete patch.assigneeLabel; delete base.assigneeLabel; }
  if (k === "column") { delete patch.index; delete patch.force; }
}

/** What a teammate changed first, where that is why a change was turned down. */
function clashIn(e: unknown, op: Pick<ChangeOp, "patch">): Pick<Refusal, "why" | "field" | "mine" | "theirs" | "mineLabel"> | undefined {
  const detail = (e as { detail?: { reason?: unknown; field?: unknown; current?: unknown } } | null)?.detail, label = op.patch.assigneeLabel;
  const field = detail?.reason === "field_conflict" && typeof detail.field === "string" ? detail.field : undefined;
  if (!field || !(field in op.patch)) return undefined;
  const mine = (op.patch as Record<string, unknown>)[field];
  // All custom fields answer as one: only the ones that were changed here are the matter.
  const theirs = field === "fields" && isObj(mine) ? Object.fromEntries(Object.keys(mine).map((f) => [f, (detail?.current as Record<string, unknown> | null)?.[f] ?? null])) : detail?.current ?? null;
  return { why: "A teammate changed it first.", field, mine, theirs, ...(field === "assignee" && label ? { mineLabel: label } : {}) };
}
/** Why the Portal did not take it, for a person: its own words name a column or a field that is gone by an id. */
function whyNot(e: unknown, patch: TaskPatch, b: BoardData): string {
  if (patch.column !== undefined && !b.board.columns.some((c) => c.id === patch.column)) return "The column it was put in is no longer on this board.";
  if (codeOf(e) === "invalid_input" && Object.keys(patch.fields ?? {}).some((f) => !b.board.fields?.some((d) => d.id === f || d.name.toLowerCase() === f.toLowerCase()))) return "A detail that was filled in is no longer on this board.";
  return trimmed(String((e as { message?: unknown } | null)?.message ?? "")) || "The portal did not take it.";
}
/** Each part of a change on its own, custom fields one by one. */
function apart(op: ChangeOp): ChangeOp[] {
  const had = (op.base.fields ?? {}) as Record<string, unknown>;
  return parts(op.patch).flatMap((k): ChangeOp[] => {
    if (k === "fields") return Object.entries(op.patch.fields ?? {}).map(([f, v]) => ({ ...op, patch: { fields: { [f]: v } }, base: { fields: { [f]: had[f] ?? null } } as Partial<Task> }));
    const patch = { ...op.patch } as Record<string, unknown>, base = { ...op.base } as Record<string, unknown>;
    for (const other of parts(op.patch)) if (other !== k) dropPart(patch, base, other);
    return [{ ...op, patch: patch as TaskPatch, base: base as Partial<Task> }];
  });
}
/** The change without that part of it. Null once nothing is left. */
function without(op: ChangeOp, piece: ChangeOp): ChangeOp | null {
  const patch = { ...op.patch } as Record<string, unknown>, base = { ...op.base } as Record<string, unknown>;
  for (const k of parts(piece.patch)) {
    if (k !== "fields") { dropPart(patch, base, k); continue; }
    const left = { ...op.patch.fields }, had = { ...op.base.fields } as Record<string, unknown>;
    for (const f of Object.keys(piece.patch.fields ?? {})) { delete left[f]; delete had[f]; }
    if (Object.keys(left).length) { patch.fields = left; base.fields = had; } else dropPart(patch, base, "fields");
  }
  return parts(patch as TaskPatch).length ? { ...op, patch: patch as TaskPatch, base: base as Partial<Task> } : null;
}
const inColumn = (tasks: readonly Task[], column: string | undefined): Task[] => tasks.filter((t) => t.column === column).sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
/** The task right above this one in its column, null at the top. */
function aboveIn(tasks: readonly Task[], id: string): string | null {
  const list = inColumn(tasks, tasks.find((x) => x.id === id)?.column);
  return list[list.findIndex((x) => x.id === id) - 1]?.id ?? null;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
function keptOf(raw: unknown): Kept {
  if (!isObj(raw) || raw.v !== 1 || !Array.isArray(raw.ops) || !Array.isArray(raw.refused)) return { v: 1, ops: [], refused: [] };
  const ops = raw.ops.filter((o): o is Op => isObj(o) && typeof o.id === "string" && typeof o.at === "number" && (o.kind === "add" ? isObj(o.input) && typeof o.input.title === "string" : o.kind === "change" && isObj(o.patch) && isObj(o.base)));
  const refused = raw.refused.filter((r): r is Refusal => isObj(r) && typeof r.id === "string" && typeof r.title === "string" && typeof r.why === "string");
  const says = Array.isArray(raw.says) ? raw.says.flatMap((s): SayOp[] => (isObj(s) && typeof s.id === "string" && typeof s.task === "string" && typeof s.title === "string" && typeof s.body === "string"
    ? [{ ...(s as unknown as SayOp), words: isObj(s.words) && typeof s.words.text === "string" && Array.isArray(s.words.marks) ? s.words as unknown as Draft : { ...EMPTY, text: s.body } }] : [])) : [];
  const l = raw.lease;
  return { v: 1, ops, refused, ...(says.length ? { says } : {}), ...(isObj(l) && typeof l.by === "string" && typeof l.until === "number" ? { lease: { by: l.by, until: l.until } } : {}) };
}
function snapshotOf(raw: unknown): Snapshot | null {
  if (!isObj(raw) || raw.v !== 1 || typeof raw.at !== "number" || !isObj(raw.data)) return null;
  const d = raw.data;
  return isObj(d.board) && typeof d.board.id === "string" && Array.isArray(d.board.columns) && Array.isArray(d.tasks) && Array.isArray(d.people) && isObj(d.can) ? raw as unknown as Snapshot : null;
}

/** What fits in one stored value: the oldest finished tasks go first. Null when even the open ones do not fit. */
export function fitting(s: Snapshot, max = SAVE_MAX): Snapshot | null {
  const size = (x: unknown) => new TextEncoder().encode(JSON.stringify(x)).length;
  let over = size(s) - max;
  if (over <= 0) return s;
  const done = s.data.board.columns.at(-1)?.id, out = new Set<string>();
  for (const t of s.data.tasks.filter((x) => x.column === done).sort((a, b) => a.updatedAt - b.updatedAt)) {
    if (over <= 0) break;
    out.add(t.id); over -= size(t) + 1;
  }
  return over > 0 ? null : { ...s, data: { ...s.data, tasks: s.data.tasks.filter((t) => !out.has(t.id)) }, cut: out.size };
}

/** A copy that fits, as the values it is kept in: the first says what the others are, and has what is still open before what is done. */
export function inParts(s: Snapshot, stamp: string, max = SAVE_MAX): [Snapshot, ...Part[]] {
  const size = (x: unknown) => new TextEncoder().encode(JSON.stringify(x)).length, done = s.data.board.columns.at(-1)?.id;
  const first: Task[] = [], parts: Part[] = [];
  let room = max - size({ ...s, data: { ...s.data, tasks: [] }, cut: s.data.tasks.length, more: { slot: "a", count: PARTS, stamp } }), into = first;
  for (const t of [...s.data.tasks].sort((a, b) => Number(a.column === done) - Number(b.column === done) || (a.column === done ? b.updatedAt - a.updatedAt : 0))) {
    const n = size(t) + 1;
    if (n > room) { into = []; parts.push({ stamp, tasks: into }); room = max - size({ stamp, tasks: [] }); }
    into.push(t); room -= n;
  }
  if (!parts.length) return [s];
  return [{ ...s, data: { ...s.data, tasks: first }, cut: (s.cut ?? 0) + s.data.tasks.length - first.length, more: { slot: "a", count: parts.length, stamp } }, ...parts];
}
const partKey = (board: string, slot: More["slot"], n: number) => `${board}/${slot}${n}`;
/** The kept copy with the tasks of all its values. What was not written to its end is still left out, and counted. */
async function keptCopy(store: KvStore, board: string): Promise<Snapshot | null> {
  for (let tries = 0; ; tries++) {
    const s = snapshotOf(await store.get(board)), m = s?.more;
    if (!s || !isObj(m) || typeof m.count !== "number") return s;
    const { more: _m, ...first } = s;
    const rest = (await Promise.all(Array.from({ length: Math.min(m.count, MOST_PARTS) }, (_, i) => store.get(partKey(board, m.slot, i + 1)).catch(() => null))))
      .map((p) => (isObj(p) && p.stamp === m.stamp && Array.isArray(p.tasks) ? p.tasks as Task[] : null));
    // Another window wrote a newer copy while this one was read.
    if (rest.includes(null) && tries < 2) continue;
    const tasks = rest.flatMap((p) => p ?? []);
    return { ...first, data: { ...s.data, tasks: [...s.data.tasks, ...tasks] }, cut: Math.max(0, (s.cut ?? 0) - tasks.length) };
  }
}

export interface OfflineOptions {
  store: KvStore; key: string;
  /** Who is signed in: their own tasks are what a lost answer is looked up among. */
  me: () => Promise<Me>;
  /** Changes that waited are sent. */
  onSent?: (n: number) => void;
  /** A change waits though the Portal may be there: read the board again. */
  wake?: () => void;
  /** The task whose words are being written right now: what waits of it is not sent under them. */
  hold?: () => string | undefined;
  clock?: () => number; newId?: () => string; slowMs?: number;
}

export function offlineBoard(inner: BoardApi, o: OfflineOptions): OfflineBoard {
  const clock = o.clock ?? Date.now, newId = o.newId ?? (() => crypto.randomUUID());
  const view = newId(), boardKey = `${o.key}/board`;
  let kept: Kept = { v: 1, ops: [], refused: [] }, known = false, offline = false, last: Snapshot | null = null, stored: Promise<Snapshot | null> | undefined;
  let me: Me | undefined;
  const sent = new Map<string, string>();
  /** A save that hangs: its change is kept, and is not sent a second time before this one ended. */
  const hanging = new Map<string, { op: string; saved: Promise<Task | null> }>();
  /** The same for a comment, and the one that is being sent. */
  const saying = new Map<string, Promise<Comment | null>>();
  let onItsWay: string | undefined;
  const talk = keptTalk(o.store, `${o.key}/comments`, clock);
  const listeners = new Set<() => void>();
  const NO_SAYS: SayOp[] = [];
  let state: OfflineNow = NOTHING_WAITS;
  const tell = () => {
    const ids = kept.ops.map((op) => op.id), says = kept.says ?? NO_SAYS;
    if (state.offline === offline && state.refused === kept.refused && (state.says === says || (!says.length && !state.says.length)) && ids.length === state.waiting.size && ids.every((id) => state.waiting.has(id))) return;
    state = { offline, waiting: new Set(ids), refused: kept.refused, says, marked: new Set([...ids, ...says.map((s) => s.task)]), count: ids.length + says.length };
    for (const fn of listeners) fn();
  };

  const newest = (d: BoardData) => d.tasks.reduce((m, t) => Math.max(m, t.createdAt), 0);

  // ---- the two stored values
  /** Nothing can be written down here (a full or broken store): a change that does not get through fails, as it did without all this. */
  let broken = false;
  let swaps = !!o.store.compareExchange; // an older host has no such call
  let queue: Promise<unknown> = Promise.resolve(), keptAs: string | undefined;
  /** One change of the kept list at a time, here and against another view of this board. */
  const change = (fn: (k: Kept) => Kept): Promise<void> => {
    const run = queue.then(async () => {
      for (let i = 0; ; i++) {
        const raw = await o.store.get(o.key), words = JSON.stringify(raw ?? null), was = words === keptAs ? kept : keptOf(raw), next = fn(was);
        if (next !== was) {
          const value = next.ops.length || next.refused.length || next.lease || next.says?.length ? next : { v: 1 as const, ops: [], refused: [] };
          const swapped = swaps ? await o.store.compareExchange!(o.key, raw ?? undefined, value).catch((e: unknown) => { if (codeOf(e) !== "unsupported") throw e; swaps = false; }) : undefined;
          if (!swaps) await o.store.set(o.key, value);
          else if (!swapped) { if (i < 30) continue; throw new Error("The board's waiting changes kept changing: try again."); }
          keptAs = JSON.stringify(value);
        } else keptAs = words;
        kept = next; known = true; tell();
        return;
      }
    });
    queue = run.catch(() => {});
    return run;
  };
  const reload = () => change((k) => k).catch(() => {});
  let savedAs = "", savedAt = 0, timer: ReturnType<typeof setTimeout> | undefined, values = 1, writing: Promise<unknown> = Promise.resolve();
  let forgotten = false;
  const partKeys = (slot: More["slot"], count = MOST_PARTS) => Array.from({ length: count }, (_, i) => partKey(boardKey, slot, i + 1));
  const discard = async (keys: string[]) => { for (const key of keys) await o.store.delete?.(key).catch(() => {}); };
  /** The parts of a large board go to the slot that the kept copy does not use, and the value that names them last: whatever stops it halfway, one copy is whole. */
  const write = async (s: Snapshot) => {
    const [first, ...rest] = inParts(s, newId()), was = first.more || values > 1 ? snapshotOf(await o.store.get(boardKey))?.more : undefined;
    if (first.more) first.more.slot = was?.slot === "a" ? "b" : "a";
    values = rest.length + 1;
    for (const [i, p] of rest.entries()) await o.store.set(partKey(boardKey, first.more?.slot ?? "a", i + 1), p);
    await o.store.set(boardKey, first);
    if (was) await discard(partKeys(was.slot, was.count));
  };
  const save = () => {
    timer = undefined;
    if (!last) return;
    let fits: Snapshot | null, words: string;
    try { const { at: _at, ...rest } = last; words = JSON.stringify([rest, me?.id]); if (words === savedAs && last.at - savedAt < SAME_MS) return; fits = fitting({ ...last, ...(me ? { me } : {}) }, SAVE_MAX * PARTS); }
    catch { return; } // nothing that can be written down
    if (!fits) return;
    savedAs = words; savedAt = last.at;
    const copy = fits;
    writing = writing.then(() => write(copy)).catch(() => { savedAs = ""; });
  };
  let wrote = -Infinity;
  const saveSoon = () => {
    if (timer !== undefined) return;
    const wait = wrote + SAVE_MS * values - clock();
    if (wait <= 0) { wrote = clock(); save(); } else timer = setTimeout(() => { wrote = clock(); save(); }, wait);
  };
  const forget = () => { last = null; stored = Promise.resolve(null); savedAs = ""; clearTimeout(timer); timer = undefined; talk.forget();
    if (!forgotten) { forgotten = true; writing = writing.then(() => discard([boardKey, ...partKeys("a"), ...partKeys("b")])); } };
  const lastRead = async (): Promise<Snapshot | null> => {
    if (!last) {
      stored ??= keptCopy(o.store, boardKey).catch(() => null);
      const s = await stored;
      last ??= s;
    }
    return last;
  };

  /** What the board shows of this task now. */
  const shown = async (id: string): Promise<Task | undefined> => { const s = await lastRead(); return s ? overlay(s.data, kept.ops, me ?? s.me).tasks.find((t) => t.id === id) : undefined; };
  const put = (t: Task | undefined) => { if (last && t) last = { ...last, data: { ...last.data, tasks: last.data.tasks.some((x) => x.id === t.id) ? last.data.tasks.map((x) => (x.id === t.id ? { ...x, ...t } : x)) : [...last.data.tasks, t] } }; };
  const leave = <T,>(id: string, answer: T): T => { if (last) last = { ...last, data: { ...last.data, tasks: last.data.tasks.filter((t) => t.id !== id) } }; return answer; };

  // ---- sending what waits
  /** One op against the board as it is now. True when it is settled; throws what `notNow` says, to stop. */
  async function send(op: Op, there: { board: BoardData }, claimed: Set<string>): Promise<boolean> {
    const stamp = JSON.stringify(op), fresh = there.board;
    /** The next one is placed among what this one left. */
    const seen = (t: Task, index?: number) => {
      const old = fresh.tasks.find((x) => x.id === t.id), tasks = old ? fresh.tasks.map((x) => (x === old ? { ...t, column: old.column, order: old.order } : x)) : [...fresh.tasks, t];
      there.board = { ...fresh, tasks: old && (old.column !== t.column || index !== undefined) ? moveLocal(tasks, t.id, t.column, index) : tasks };
    };
    const done = (t: Task, went: Op = op, index?: number) => { if (op.kind === "add") sent.set(op.id, t.id); put(t); seen(t, index); return change((k) => {
      const now = k.ops.find((x) => x.id === op.id);
      if (!now) return k;
      const others = k.ops.filter((x) => x !== now);
      // What was said on a task that was only here is said on the Portal's from now on.
      if (now.kind === "add" && k.says?.some((s) => s.task === op.id)) k = { ...k, says: k.says.map((s) => (s.task === op.id ? { ...s, task: t.id } : s)) };
      if (JSON.stringify(now) === JSON.stringify(went)) return { ...k, ops: others };
      // It was changed again while it was on its way: what differs from what was sent goes next, from there.
      const was = went.kind === "add" ? went.input as unknown as Partial<Task>
        : { ...(now.kind === "change" ? now.base : {}), ...went.patch, fields: { ...(now.kind === "change" ? now.base.fields : {}), ...went.patch.fields } } as unknown as Partial<Task>;
      const next = (now.kind === "add" ? now.input : now.patch) as TaskPatch, { index: placed, ...unplaced } = next;
      const rest = folded(undefined, t.id, now.at, now.kind === "add" ? now.input.title : now.title, went.kind === "change" && placed === went.patch.index && next.column === went.patch.column ? unplaced : next, was);
      return { ...k, ops: [...others, ...(rest ? [now.kind === "change" && now.above !== undefined && rest.patch.index !== undefined ? { ...rest, above: now.above } : rest] : [])] };
    }); };
    const refuse = (r: Omit<Refusal, "id" | "at" | "title">, left?: ChangeOp) => change((k) => ({ ...k,
      ops: k.ops.flatMap((x) => (x.id !== op.id || JSON.stringify(x) !== stamp ? [x] : left ? [left] : [])),
      refused: [...k.refused, { id: newId(), at: clock(), title: op.kind === "add" ? op.input.title : op.title, ...r }].slice(-MOST_REFUSED) }));
    const hung = hanging.get(op.id);
    if (hung) {
      const saved = await hung.saved;
      hanging.delete(op.id);
      if (saved) { claimed.add(saved.id); await done(saved, JSON.parse(hung.op) as Op); return true; }
    }
    try {
      if (op.kind === "add") {
        const title = trimmed(op.input.title), mine = me;
        const since = op.after;
        const made = !mine || since === undefined ? undefined : fresh.tasks.find((t) => t.createdBy.id === mine.id && t.createdAt > since && t.title === title && !claimed.has(t.id));
        const t = made ?? await inner.createTask(op.words ? wordsOnly(op.input) : op.input);
        claimed.add(t.id);
        if (!op.words) { await done(t); return true; }
        sent.set(op.id, t.id); put(t); seen(t);
        let rest: ChangeOp | null = null;
        await change((k) => {
          const now = k.ops.find((x) => x.id === op.id);
          if (now?.kind !== "add") return k;
          rest = folded(undefined, t.id, now.at, t.title, now.input as TaskPatch, t); // `via` too: what an app may not do, it may not do in two steps
          return { ...k, ops: k.ops.flatMap((x) => (x === now ? (rest ? [rest] : []) : [x])), ...(k.says ? { says: k.says.map((s) => (s.task === op.id ? { ...s, task: t.id } : s)) } : {}) };
        });
        return rest ? send(rest, there, claimed) : true;
      }
      if (!fresh.tasks.some((t) => t.id === op.id)) { await refuse({ why: "The task is no longer on this board.", patch: op.patch }); return true; }
      const out = asSent(op, fresh);
      await done(await inner.updateTask(op.id, out), op, out.index);
      return true;
    } catch (e) {
      if (notNow(e)) {
        if (notReached(e) && (op.tries ?? 0) + 1 >= TRIES) { await refuse({ why: "The portal failed on this change several times.", ...(op.kind === "add" ? { add: op.input } : { task: op.id, patch: op.patch, base: op.base }) }); return true; }
        await change((k) => ({ ...k, ops: k.ops.map((x) => (x.id === op.id && JSON.stringify(x) === stamp ? { ...x, tries: (x.tries ?? 0) + 1, ...(x.kind === "add" ? { after: x.after ?? newest(fresh) } : {}) } : x)) }));
        throw e;
      }
      if (op.kind === "add" && !op.words && fresh.can.write && Object.keys(op.input).some((k) => !(k in wordsOnly(op.input)))) {
        const words: AddOp = { ...op, words: true, after: newest(fresh) };
        let same = false;
        await change((k) => { same = k.ops.some((x) => JSON.stringify(x) === stamp); return { ...k, ops: k.ops.map((x) => (JSON.stringify(x) === stamp ? words : x)) }; });
        return same ? send(words, there, claimed) : false;
      }
      const clash = op.kind === "change" ? clashIn(e, op) : undefined;
      if (op.kind === "change" && clash?.field) {
        const patch = { ...op.patch } as Record<string, unknown>, base = { ...op.base } as Record<string, unknown>;
        dropPart(patch, base, clash.field);
        const left = parts(patch as TaskPatch).length ? { ...op, patch: patch as TaskPatch, base: base as Partial<Task> } : undefined;
        await refuse({ task: op.id, ...clash }, left);
        return left ? send(left, there, claimed) : true;
      }
      // One part that it does not take (a column or a field that is gone, a task that is held up) does not hold the others back.
      if (op.kind === "change" && codeOf(e) !== "not_found" && fresh.can.write) {
        const pieces = apart(op);
        if (pieces.length > 1) return sendApart(op, pieces, there);
      }
      const why = whyNot(e, op.kind === "add" ? op.input as TaskPatch : op.patch, fresh);
      await refuse({ why, ...(op.kind === "add" ? { add: op.input } : { task: op.id, patch: op.patch, base: op.base }) });
      return true;
    }
  }
  /** A change as it goes to the Portal, placed under the task it was put under here, wherever that is by now. */
  function asSent(op: ChangeOp, b: BoardData): TaskPatch {
    const revision = op.patch.column !== undefined ? b.board.reviewWorkflow?.revision : undefined, { above } = op;
    let { index } = op.patch, under: string | undefined;
    if (index !== undefined && above !== undefined) {
      const list = inColumn(b.tasks, op.patch.column ?? b.tasks.find((t) => t.id === op.id)?.column).filter((t) => t.id !== op.id);
      const real = above === null ? undefined : sent.get(above) ?? above, at = list.findIndex((t) => t.id === real) + 1;
      if (above === null || at > 0) { index = at; under = real; }
    }
    return { ...op.patch, ...(index === undefined ? {} : { index }), ...(under ? { above: under } : {}), base: op.base, ...(revision ? { workflowRevision: revision } : {}) };
  }
  /** The parts of a change that was turned down, one after another: what the Portal takes is saved, and the rest is said. */
  async function sendApart(op: ChangeOp, pieces: readonly ChangeOp[], there: { board: BoardData }): Promise<boolean> {
    let left: ChangeOp | null = op;
    for (const piece of pieces) {
      if (!left) break;
      const stamp = JSON.stringify(left), next = without(left, piece);
      let no: Omit<Refusal, "id" | "at" | "title"> | undefined;
      try {
        const t = await inner.updateTask(op.id, asSent(piece, there.board));
        put(t);
        there.board = { ...there.board, tasks: there.board.tasks.map((x) => (x.id === t.id ? t : x)) };
      } catch (e) {
        if (notNow(e)) throw e;
        no = { task: op.id, ...(clashIn(e, piece) ?? { why: whyNot(e, piece.patch, there.board), patch: piece.patch, base: piece.base }) };
      }
      let same = false;
      await change((k) => {
        same = k.ops.some((x) => JSON.stringify(x) === stamp);
        return { ...k, ops: k.ops.flatMap((x) => (JSON.stringify(x) === stamp ? (next ? [next] : []) : [x])), ...(no && same ? { refused: [...k.refused, { id: newId(), at: clock(), title: op.title, ...no }].slice(-MOST_REFUSED) } : {}) };
      });
      if (!same) return false; // changed again meanwhile: all of it goes with that, next time
      left = next;
    }
    return true;
  }
  /** One comment that waited. True when it is settled; throws what `notNow` says, to stop. */
  async function sendSay(s: SayOp, claimed: Set<string>): Promise<boolean> {
    const settled = (refusal?: string) => change((k) => {
      const { says, ...rest } = k, left = (says ?? []).filter((x) => x.id !== s.id);
      return { ...rest, ...(left.length ? { says: left } : {}), ...(refusal ? { refused: [...k.refused, { id: newId(), at: clock(), title: s.title, why: refusal, task: s.task, say: s }].slice(-MOST_REFUSED) } : {}) };
    });
    if (onlyHere(s.task)) {
      if (kept.ops.some((op) => op.id === s.task)) return false;
      await settled("The task it was written on was not sent.");
      return true;
    }
    const holder = s.note && me ? trueWhileHeldBy(s.body, me.id) : undefined;
    // The change it tells about goes first.
    if (holder && kept.ops.some((op) => op.kind === "change" && op.id === s.task && op.patch.assignee !== undefined)) return false;
    const hung = saying.get(s.id), said = await hung;
    saying.delete(s.id);
    if (said) { claimed.add(said.id); await settled(); return true; }
    onItsWay = s.id;
    try {
      if (!kept.says?.some((x) => x.id === s.id)) return true; // taken back meanwhile
      if (s.tried !== undefined) {
        const since = s.tried - SKEW_MS, there = (await inner.comments(s.task)).find((c) => !c.from && c.author.id === me?.id && c.body === s.body && (c.thread?.parentId ?? undefined) === s.parent && c.createdAt >= since && !claimed.has(c.id));
        if (there) { claimed.add(there.id); await settled(); return true; }
      }
      const task = holder ? last?.data.tasks.find((t) => t.id === s.task) : undefined;
      if (task && assignedUserId(task) !== holder) { await settled(assignedUserId(task) || task.assignee || task.assigneeLabel ? "Somebody else has this task now." : "Nobody has this task now."); return true; }
      if (s.tried === undefined) {
        // Written down before it goes: Mini may close before the answer is here.
        const tried = clock();
        await change((k) => ({ ...k, says: k.says?.map((x) => (x.id === s.id ? { ...x, tried } : x)) }));
      }
      claimed.add((await inner.addComment(s.task, s.body, undefined, s.parent)).id);
      await settled();
      return true;
    } catch (e) {
      if (notNow(e)) {
        if (notReached(e) && (s.tries ?? 0) + 1 >= TRIES) { await settled("The portal failed on this comment several times."); return true; }
        await change((k) => ({ ...k, says: k.says?.map((x) => (x.id === s.id ? { ...x, tries: (x.tries ?? 0) + 1 } : x)) }));
        throw e;
      }
      await settled(codeOf(e) === "not_found" ? "The task is no longer on this board, or the comment it answers is gone." : trimmed(String((e as { message?: unknown } | null)?.message ?? "")) || "The portal did not take it.");
      return true;
    } finally { onItsWay = undefined; }
  }
  let sending = false;
  /** How many were settled. Only one view sends at a time, and only once it knows who is asking. */
  async function sendAll(fresh: BoardData, hold: string | undefined): Promise<number> {
    if (sending || (!kept.says && !kept.ops.some((op) => op.id !== hold))) return 0;
    sending = true;
    let n = 0;
    const before = kept.refused.length;
    try {
      me ??= await o.me();
      let mine = false;
      await change((k) => { mine = !k.lease || k.lease.by === view || k.lease.until <= clock() || k.lease.until > clock() + LEASE_MS; return mine ? { ...k, lease: { by: view, until: clock() + LEASE_MS } } : k; });
      if (!mine) return 0;
      const claimed = new Set<string>(), there = { board: fresh };
      for (const op of [...kept.ops]) if (op.id !== hold && await send(op, there, claimed)) n++;
      for (const s of [...kept.says ?? []]) if (await sendSay(s, claimed)) n++;
    } catch { /* the rest waits for the next read */ }
    finally {
      sending = false;
      await change((k) => { if (k.lease?.by !== view) return k; const { lease: _l, ...rest } = k; return rest; }).catch(() => {});
    }
    const good = n - (kept.refused.length - before);
    if (good > 0) o.onSent?.(good);
    return n;
  }

  // ---- keeping a change
  const review = (column: string | undefined, d: BoardData | undefined) => column !== undefined && column === d?.board.reviewWorkflow?.doneColumn;
  const canKeep = async (p: TaskPatch) => { const s = await lastRead(); return !!s && !broken && !p.reviewedRevision && !review(p.column, s.data); };
  const slow = <T,>(p: Promise<T>): Promise<T> => {
    let t: ReturnType<typeof setTimeout>;
    return Promise.race([p, new Promise<never>((_, no) => { t = setTimeout(() => no(Object.assign(new Error("The portal has not answered yet."), { code: "timeout", hanging: true })), o.slowMs ?? SLOW_MS); })]).finally(() => clearTimeout(t));
  };
  const went = () => { offline = true; tell(); };
  /** Keep it, say what the board shows of it, and remember a save that may still get there. */
  const keep = async (id: string, fn: (k: Kept) => Kept, e: unknown, was?: Promise<Task>): Promise<Task> => {
    await change(fn).catch(() => { broken = true; throw e; });
    if (was && (e as { hanging?: unknown } | null)?.hanging) {
      const op = kept.ops.find((x) => x.id === id);
      if (op) { hanging.set(id, { op: JSON.stringify(op), saved: was.catch(() => null) }); void was.then(() => o.wake?.(), () => {}); }
    }
    if (!offline) o.wake?.();
    const t = await shown(id);
    if (!t) throw e;
    return t;
  };
  const gone = () => Object.assign(new Error("That no longer exists. It may have been deleted, or you may not have access to it any more."), { code: "not_found" });
  const later = () => Object.assign(new Error("This task is not sent yet. You can do that once you are online."), { code: "waiting_here" });

  const add = (input: NewTask, s: Snapshot, e: unknown, was?: Promise<Task>) => {
    const id = `${WAITING}${newId()}`, after = was ? { after: newest(s.data) } : {};
    return keep(id, (k) => ({ ...k, ops: [...k.ops, { kind: "add", id, at: clock(), input, ...after }] }), e, was);
  };
  const edit = async (id: string, patch: TaskPatch, e: unknown, was?: Promise<Task>): Promise<Task> => {
    const now = await shown(id);
    if (!now) throw e;
    return keep(id, (k) => {
      const op = k.ops.find((x) => x.id === id);
      if (op?.kind === "add") {
        const { base: _b, workflowRevision: _w, index: _i, above: _a, force: _f, ...p } = patch;
        return { ...k, ops: k.ops.map((x) => (x === op ? { ...op, input: { ...op.input, ...p, ...(p.fields ? { fields: withFields(op.input.fields as Task["fields"], p.fields) } : {}) } as NewTask } : x)) };
      }
      const next = folded(op, id, clock(), now.title, patch, now), put = (as: ChangeOp | null) => (op ? k.ops.flatMap((x) => (x === op ? (as ? [as] : []) : [x])) : as ? [...k.ops, as] : k.ops);
      if (next?.patch.index === undefined || !last) return { ...k, ops: put(next) };
      const above = patch.index === undefined ? op?.above : aboveIn(overlay(last.data, put(next)).tasks, id);
      return { ...k, ops: put(above === undefined ? next : { ...next, above }) };
    }, e, was);
  };
  const drop = (id: string) => change(({ says, ...k }) => {
    const left = says?.filter((s) => s.task !== id);
    return { ...k, ops: k.ops.filter((x) => x.id !== id), ...(left?.length ? { says: left } : {}) };
  });

  /** Through to the Portal when it is there and nothing of this task waits; else kept here. */
  const save1 = async (id: string, patch: TaskPatch, through: () => Promise<Task>): Promise<Task> => {
    if (!known) await reload();
    if (onlyHere(id)) {
      if (kept.ops.some((op) => op.id === id)) return edit(id, patch, later());
      const real = sent.get(id);
      if (real) return api.updateTask(real, patch);
      throw gone();
    }
    const waits = kept.ops.some((op) => op.id === id);
    if ((offline || waits) && await canKeep(patch)) return edit(id, patch, later());
    const p = through();
    try { const t = await slow(p); put(t); return t; }
    catch (e) {
      if (!notReached(e)) throw e;
      if (!(await canKeep(patch))) { if ((e as { hanging?: unknown }).hanging) return p; throw e; }
      went();
      return edit(id, patch, e, p);
    }
  };

  const changed = {
    /** What a change is checked against: without a connection the board that is kept, as it is with what waits. */
    board: async (...a: Parameters<BoardApi["board"]>) => {
      if (a[0] && Object.keys(a[0]).length) return inner.board(...a);
      try { return await read(); }
      catch (e) { const s = notReached(e) && !broken ? await lastBoard() : null; if (!s) throw e; return s.data; }
    },
    milestones: async () => {
      try { const m = await inner.milestones(); if (last) { last = { ...last, milestones: m }; saveSoon(); } return m; }
      catch (e) { const m = notReached(e) ? (await lastRead())?.milestones : undefined; if (m) return m; throw e; }
    },
    createTask: async (input: NewTask) => {
      if (!known) await reload();
      const s = await lastRead(), can = !!s && !broken && !review(input.column, s.data);
      if (offline && can) return add(input, s, later());
      const p = inner.createTask(input);
      try { const t = await slow(p); put(t); return t; }
      catch (e) {
        if (!notReached(e)) throw e;
        if (!can) { if ((e as { hanging?: unknown }).hanging) return p; throw e; }
        went();
        return add(input, s, e, p);
      }
    },
    updateTask: (id: string, patch: TaskPatch) => save1(id, patch, () => inner.updateTask(id, patch)),
    moveTask: (id: string, to: string | MoveArgs, index?: number) => {
      const a: MoveArgs = typeof to === "string" ? { column: to, index } : to;
      return save1(id, { column: a.column, ...(a.index === undefined ? {} : { index: a.index }), ...(a.force ? { force: true } : {}) }, () => inner.moveTask(id, to, index));
    },
    deleteTask: async (id: string) => {
      if (!onlyHere(id)) return leave(id, await inner.deleteTask(id));
      const real = sent.get(id);
      return real ? inner.deleteTask(real) : drop(id);
    },
    ...(inner.previewDeletion ? { previewDeletion: async (id: string) => {
      if (!onlyHere(id)) return inner.previewDeletion!(id);
      const t = await shown(id);
      if (!t) throw gone();
      return { taskId: id, title: t.title, commentCount: 0, reviewedDeletion: WAITING };
    } } : {}),
    ...(inner.deleteReviewedTask ? { deleteReviewedTask: async (...a: Parameters<NonNullable<BoardApi["deleteReviewedTask"]>>) => {
      if (onlyHere(a[0])) return drop(a[0]);
      leave(a[0], await inner.deleteReviewedTask!(...a));
    } } : {}),
    comments: async (task: string) => {
      const id = sent.get(task) ?? task, who = me ?? last?.me, waits = who ? (kept.says ?? NO_SAYS).filter((s) => s.task === id).map((s) => waitingComment(s, who)) : [];
      if (onlyHere(id)) return waits;
      const there = await (offline ? slow(inner.comments(id)) : inner.comments(id)).catch(async (e: unknown) => {
        const was = notReached(e) ? await talk.read(id) : null;
        if (!was) throw e;
        return was.rows;
      });
      return waits.length ? [...there, ...waits] : there;
    },
    /** A person's own line waits like what they type in the box. A bot's goes now or not at all. */
    addComment: async (id: string, body: string, ...a: [via?: string, parent?: string]) => {
      if (!known) await reload();
      const [via, parent] = a, task = via ? undefined : await shown(sent.get(id) ?? id), who = me ?? last?.me;
      if (!task || !who) { if (onlyHere(id)) throw later(); return inner.addComment(id, body, ...a); }
      const text = body.replace(/@\{(?:user:)?([^{}\s]+)\}/g, (all, p: string) => { const name = last?.data.people.find((x) => x.id === p)?.name; return name ? `@${name}` : all; });
      const said = await post(task, { text, marks: [] }, body, parent, { note: true });
      return "waits" in said ? { ...waitingComment(said.waits, who), taskId: id } : said;
    },
  };
  // Whatever else is asked of a task that is only here, the Portal has never heard of it.
  const rest = Object.fromEntries(Object.entries(inner).map(([k, fn]) => [k, typeof fn === "function"
    ? (...a: unknown[]) => (typeof a[0] === "string" && onlyHere(a[0]) ? Promise.reject(later()) : (fn as (...x: unknown[]) => unknown)(...a)) : fn]));
  const api = { ...rest, ...changed } as unknown as BoardApi;

  /** What waits can't be sent by somebody who was taken off the board. It stops waiting and is said, with its words. */
  const turnedOut = (k: Kept): Kept => {
    const { says = [], ops, ...rest } = k, why = "It is sent if you are added to this board again.";
    if (!ops.length && !says.length) return k;
    const row = (title: string, more: Partial<Refusal>): Refusal => ({ id: newId(), at: clock(), title, why, ...more });
    return { ...rest, ops: [], refused: [...k.refused,
      ...ops.map((op) => (op.kind === "add" ? row(op.input.title, { add: op.input, out: op }) : row(op.title, { task: op.id, patch: op.patch, base: op.base, out: op }))),
      ...says.map((s) => row(s.title, { task: s.task, say: s, out: s }))].slice(-MOST_REFUSED) };
  };
  /** They are on the board again: that waits as it did. */
  const letIn = (k: Kept): Kept => {
    if (!k.refused.some((r) => r.out)) return k;
    const back = k.refused.flatMap((r) => (r.out ? [r.out] : [])), ops = back.filter((x): x is Op => "kind" in x && !k.ops.some((op) => op.id === x.id)), says = back.filter((x): x is SayOp => !("kind" in x));
    return { ...k, ops: [...ops, ...k.ops], ...(says.length ? { says: [...says, ...k.says ?? []] } : {}), refused: k.refused.filter((r) => !r.out) };
  };
  async function read(fetch: () => Promise<BoardData> = () => inner.board()): Promise<BoardData> {
    let d: BoardData;
    try { d = await fetch(); }
    catch (e) {
      if (notReached(e)) { await lastRead(); went(); }
      else if (outOfIt(e)) { offline = false; forget(); await change(turnedOut).catch(() => {}); tell(); } // nothing of the board stays here but the person's own words
      throw e;
    }
    offline = false;
    forgotten = false;
    const has = (x: BoardData) => { last = { v: 1, at: clock(), data: x, ...(last?.milestones ? { milestones: last.milestones } : {}) }; };
    has(d);
    await change(letIn).catch(() => {});
    if (await sendAll(d, o.hold?.())) {
      try { has(await fetch()); } catch (e) { if (notReached(e)) offline = true; }
    }
    saveSoon();
    tell();
    return overlay(last!.data, kept.ops, me);
  }

  const comments = async (id: string): Promise<ReadTalk> => {
    if (onlyHere(id)) return { rows: [] };
    try {
      if (offline) throw Object.assign(new Error("You are offline."), { code: "network_error" });
      const rows = await slow(inner.comments(id));
      void talk.keep(id, rows);
      return { rows };
    } catch (e) {
      if (!notReached(e)) { if (codeOf(e) === "forbidden" || codeOf(e) === "not_found") void talk.keep(id, null); throw e; }
      const was = await talk.read(id);
      if (!was) throw e;
      return was;
    }
  };
  const say: OfflineBoard["say"] = async (...a) => { const c = await post(...a); return "waits" in c ? null : c; };
  /** Says it, or keeps it to be sent. A function that is lifted: `changed` above uses it. */
  async function post(t: Pick<Task, "id" | "title">, words: Draft, body: string, parent?: string, as: Pick<SayOp, "note"> = {}): Promise<Comment | { waits: SayOp }> {
    if (!known) await reload();
    const task = sent.get(t.id) ?? t.id, id = newId(), at = clock();
    if (onlyHere(task) && !kept.ops.some((op) => op.id === task)) throw gone();
    const wait = async (more: Partial<SayOp>, e: unknown): Promise<{ waits: SayOp }> => {
      const op: SayOp = { id, at, task, title: t.title, body, words, ...(parent ? { parent } : {}), ...as, ...more };
      await change((k) => ({ ...k, says: [...k.says ?? [], op] })).catch(() => { broken = true; throw e; });
      return { waits: op };
    };
    if (!broken && (offline || onlyHere(task) || kept.says?.some((s) => s.task === task))) {
      const waits = await wait({}, later());
      if (!offline) o.wake?.();
      return waits;
    }
    const p = inner.addComment(task, body, undefined, parent);
    try { return await slow(p); }
    catch (e) {
      if (!notReached(e)) throw e;
      if (broken) { if ((e as { hanging?: unknown }).hanging) return p; throw e; }
      if ((e as { hanging?: unknown }).hanging) { saying.set(id, p.catch(() => null)); void p.then(() => o.wake?.(), () => {}); }
      went();
      return wait({ tried: at }, e);
    }
  }

  let shownLast: { s: Snapshot; ops: readonly Op[]; me: Me | undefined; is: LastBoard } | undefined;
  const lastBoard = async (): Promise<LastBoard | null> => {
    if (!known) await reload();
    const s = await lastRead();
    if (!s) return null;
    // The same answer while nothing changed, so that a board that cannot be read is not drawn over and over.
    if (shownLast?.s === s && shownLast.ops === kept.ops && shownLast.me === me) return shownLast.is;
    const is: LastBoard = { at: s.at, data: overlay(s.data, kept.ops, me ?? s.me), milestones: s.milestones, me: me ?? s.me, cut: s.cut ?? 0 };
    shownLast = { s, ops: kept.ops, me, is };
    return is;
  };
  return {
    api, read,
    last: lastBoard,
    keeping: () => offline && !broken && last !== null,
    known: (id) => last?.data.tasks.find((t) => t.id === id),
    cut: () => { if (last || stored) went(); },
    now: () => state,
    subscribe: (fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    remember: (who) => { me = who; saveSoon(); },
    sentAs: (id) => sent.get(id),
    comments, say,
    unsay: async (id) => {
      const s = kept.says?.find((x) => x.id === id);
      if (!s || onItsWay === id || saying.has(id)) return null;
      await change(({ says, ...k }) => { const left = says?.filter((x) => x.id !== id); return { ...k, ...(left?.length ? { says: left } : {}) }; });
      return s.words;
    },
    useMine: async (id) => {
      const r = kept.refused.find((x) => x.id === id);
      if (!r) return;
      if (r.say) {
        const { tries: _t, ...again } = r.say;
        await change((k) => ({ ...k, says: [...k.says ?? [], again], refused: k.refused.filter((x) => x.id !== id) }));
        return;
      }
      if (r.add) await api.createTask(r.add);
      else if (r.task && r.field) await api.updateTask(r.task, { [r.field]: r.mine, ...(r.mineLabel ? { assigneeLabel: r.mineLabel } : {}), base: { [r.field]: r.theirs } } as TaskPatch);
      else if (r.task && r.patch) {
        const { task, title, patch, base } = r;
        try { await api.updateTask(task, { ...patch, ...(base ? { base } : {}) }); }
        catch (e) {
          if (!base || !clashIn(e, { patch }) || kept.ops.some((x) => x.id === task)) throw e;
          // A teammate was ahead in the meantime: it waits again, and the next read of the board says so part by part.
          await change((k) => ({ ...k, ops: [...k.ops, { kind: "change", id: task, at: clock(), title, patch, base }] }));
        }
      } else return;
      await change((k) => ({ ...k, refused: k.refused.filter((x) => x.id !== id) }));
    },
    dismiss: (id) => change((k) => ({ ...k, refused: k.refused.filter((x) => x.id !== id) })),
    close: () => { if (timer !== undefined) { clearTimeout(timer); save(); } listeners.clear(); },
  };
}
