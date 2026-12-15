// The live board, wired to the board: the team room `canvas-liveboard` beside the canvas room, the two actions the
// Agent calls (`canvas.liveboard.apply.v1`, `canvas.liveboard.read.v1`), the watch for people's edits to a task's
// frame and their delivery to `agent.run.board.v1`, and the Agent's cursor. The rules are in liveboard.ts; this file
// is the timing: one thing at a time per board, a write's sequence numbers read once the room has numbered it, a burst
// of typing read once it has gone quiet.
import { useEffect, useRef, useState } from "preact/hooks";
import { MiniApiError, type CollabRoom, type MiniCollab } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import { CANVAS_ROOM, type CanvasRoom } from "./collab";
import type { EditConfirmation } from "./edits";
import {
  APPLY_ACTION, EDITS_ACTION, LIVEBOARD_ROOM, MAX_PENDING, READ_ACTION, boardIsHere, detect, editBatches, focusKey, isFocusEntry, isTaskEntry, markSent, outline,
  planApply, readFrames, readResolves, stamp, taskKey, taskOfKey, unsent, validDoc, validEntry,
  type ApplyInput, type ApplyOutput, type FocusEntry, type LiveBoardDoc, type LiveEntry, type ReadInput, type ReadOutput,
  type Stamp, type TaskEntry,
} from "./liveboard";
import { buildTree, descendants, type Doc, type DocOp, type ShapeId } from "./model";

const explain = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const outlineName = (name: unknown): string => (typeof name === "string" ? name.slice(0, 160).replace(/\s+/g, " ").trim() : "") || "Someone";
const outlineUnavailable = () => new MiniApiError("not_found", "The requested Canvas board is not open and ready.");
const sameTeamReader = (a: CollabScope, b: CollabScope) => a.kind !== "personal" && a.kind === b.kind &&
  !!a.account?.trim() && !!a.orgId?.trim() && !!a.self?.id.trim() && a.capabilities.canRead &&
  a.key === b.key && a.account === b.account && a.orgId === b.orgId && a.workspaceId === b.workspaceId &&
  a.projectId === b.projectId && a.self?.id === b.self?.id && a.role === b.role;

/** A private, disposable read of one confirmed task frame already open in Canvas. */
export interface TaskOutline {
  title: string;
  lines: { depth: number; text: string }[];
  shortened: boolean;
  current(): boolean;
  dispose(): void;
}

export type LiveboardRoom = CollabRoom<LiveEntry, never>;

/** How long a board is left quiet before it is read for edits: a person typing is one edit, not one per key. */
export const QUIET_MS = 1200;
/** A delivery that failed is tried again after this long, this many times; the next apply tries again after that. */
export const RETRY_MS = 10_000;
export const RETRIES = 3;
/** The Agent's cursor is shown while its last move is newer than this. */
export const FOCUS_FRESH_MS = 15 * 60_000;
const GONE_MAX = 500;

/** The live board's room: same scope and members as the board, opened beside it. */
export function useLiveboardRoom(collab: MiniCollab | undefined, canvas: CanvasRoom | null, on: boolean): { room: LiveboardRoom | null; error: string | null } {
  const [pair, setPair] = useState<{ canvas: CanvasRoom; room: LiveboardRoom } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setPair(null); setError(null);
    if (!on || !collab || !canvas) return;
    let live = true, opened: LiveboardRoom | null = null;
    collab.room<LiveEntry, never>(LIVEBOARD_ROOM, { validate: validEntry, presenceMs: 0, notifySetConfirmation: true }).then(
      (r) => { if (live) { opened = r; setPair({ canvas, room: r }); } else r.close(); },
      (e) => { if (live) setError(`The live board could not be opened: ${explain(e)}`); },
    );
    return () => { live = false; opened?.close(); };
  }, [collab, canvas, on]);
  // A later Canvas render can arrive before the old room's effect has cleaned up.
  return { room: pair?.canvas === canvas ? pair.room : null, error };
}

/** What the engine needs of the app around it. Read at each use, so it is always the app as it is now. */
export interface LiveboardHost {
  /** The board as it is drawn. */
  board: () => Doc;
  /** One undoable change; confirms the exact requested writes, not an optimistic room snapshot. */
  commitConfirmed: (ops: DocOp[]) => Promise<EditConfirmation>;
  nextId: () => ShapeId;
  /** The workspace and project this board belongs to. */
  place: () => { workspace: string; project: string | null } | null;
  /** The current reader, only while this exact Canvas room belongs to the open board. */
  outlineScope?: (canvas: CanvasRoom) => CollabScope | undefined;
  /** A link that opens the board on this frame. */
  link: (frame: ShapeId) => string | null;
  /** `mini.call`: another app's action. Absent on a host that has none; edits are then kept, undelivered. */
  call?: (action: string, input: unknown) => Promise<unknown>;
  now?: () => number;
}

/** Where the Agent's cursor sits: on this shape, for this task. */
export interface AgentCursor { task: string; shape: ShapeId; title: string }

/** The cursors to draw: one per running task whose step is on the board and whose last move is recent. */
export function agentCursors(entries: Iterable<{ id: string; value: LiveEntry }>, board: Doc, now: number): AgentCursor[] {
  const tasks = new Map<string, TaskEntry>(), focus = new Map<string, FocusEntry>();
  for (const e of entries) {
    if (isTaskEntry(e.value)) { const t = taskOfKey(e.id); if (t !== null) tasks.set(t, e.value); }
    else if (isFocusEntry(e.value) && e.id.startsWith("c:")) focus.set(e.id.slice(2), e.value);
  }
  const out: AgentCursor[] = [];
  for (const [task, f] of focus) {
    const t = tasks.get(task), shape = t?.steps[f.step]?.[0];
    if (t?.status !== "active" || !shape || !board.has(shape) || now - f.at > FOCUS_FRESH_MS) continue;
    out.push({ task, shape, title: t.title });
  }
  return out;
}

/**
 * One board's live board. Everything that reads the board and then writes (an apply, a look for edits) runs in turn,
 * so an apply's own write is in the books before the board is next read for people's edits.
 */
export class LiveboardEngine {
  /** Tasks this Canvas has drawn since it opened: it is the one that tells the Agent of their edits. */
  private readonly running = new Set<string>();
  /** The doc last drawn for each: an edit's `before`. */
  private readonly docs = new Map<string, LiveBoardDoc>();
  private readonly gone = new Map<ShapeId, { by: string; at: number }>();
  /** Edit ids on their way to the Agent, and how often each has failed. */
  private readonly sending = new Set<string>();
  private readonly failed = new Map<string, number>();
  private turn: Promise<unknown> = Promise.resolve();
  private pendingTurns = 0;
  private quiet: ReturnType<typeof setTimeout> | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private readonly off: Array<() => void> = [];
  private closed = false;
  private boardGeneration = 0;
  private outlineBooksReplaced = false;
  private checkOutline?: () => void;

  constructor(private readonly room: LiveboardRoom, private readonly canvas: CanvasRoom, private readonly host: () => LiveboardHost, onBookkeeping: () => void) {
    this.off.push(canvas.subscribe("change", (e) => {
      const by = e.by?.id ?? canvas.scope.self?.id ?? "";
      for (const id of e.removed) this.gone.set(id as ShapeId, { by, at: this.now() });
      if (this.gone.size > GONE_MAX) for (const id of [...this.gone.keys()].slice(0, this.gone.size - GONE_MAX)) this.gone.delete(id);
      this.changed();
      this.checkOutline?.();
    }));
    this.off.push(canvas.subscribe("replaced", () => { this.boardGeneration++; this.checkOutline?.(); }));
    this.off.push(room.subscribe("replaced", () => { this.outlineBooksReplaced = true; this.checkOutline?.(); }));
    this.off.push(room.subscribe("change", () => { onBookkeeping(); this.checkOutline?.(); }));
  }

  close(): void {
    this.closed = true;
    this.checkOutline?.();
    clearTimeout(this.quiet); clearTimeout(this.retry);
    for (const off of this.off.splice(0)) off();
  }

  private now(): number { return this.host().now?.() ?? Date.now(); }
  private next<T>(job: () => Promise<T>): Promise<T> {
    this.pendingTurns++;
    this.checkOutline?.();
    const run = this.turn.then(job, job).finally(() => { this.pendingTurns--; });
    this.turn = run.catch(() => undefined);
    return run;
  }
  private entry(task: string): TaskEntry | undefined {
    const v = this.room.get(taskKey(task))?.value;
    return isTaskEntry(v) ? v : undefined;
  }
  private tasks(): Array<[string, TaskEntry]> {
    const out: Array<[string, TaskEntry]> = [];
    for (const e of this.room.entries()) { const t = taskOfKey(e.id); if (t !== null && isTaskEntry(e.value)) out.push([t, e.value]); }
    return out;
  }
  /** A shape's last numbered write. One this device wrote and the room has not numbered yet says nothing. */
  private info = (id: ShapeId): Stamp | undefined => {
    const e = this.canvas.get(id);
    return e && !e.pending ? { seq: e.seq, by: e.by, at: e.at } : undefined;
  };
  private name = (id: string): string => {
    const self = this.canvas.scope.self;
    if (self?.id === id) return self.name;
    return this.canvas.presence().find((p) => p.id === id)?.name ?? "Someone";
  };
  private here(board: unknown): boolean {
    const place = this.host().place();
    return !!place && boardIsHere(board, place);
  }
  private async keep(id: string, value: LiveEntry | null): Promise<boolean> {
    if (this.closed || this.room.readOnly) return false;
    try { if (value === null) await this.room.remove(id); else await this.room.update(id, value); return true; }
    catch { return false; /* refused or offline: the board is still right, and the next look reads it again */ }
  }

  private canApply(): boolean {
    return !this.closed && this.canvas.status !== "closed" && this.room.status !== "closed" && !this.canvas.readOnly && !this.room.readOnly;
  }

  /** `canvas.liveboard.apply.v1`. A doc that is not one is an error; a board that cannot take it is `applied: false`. */
  apply(input: ApplyInput): Promise<ApplyOutput> {
    const raw = input as unknown as Record<string, unknown> | null;
    const problem = validDoc(raw?.doc);
    if (problem) return Promise.reject(new Error(`${APPLY_ACTION}: ${problem}`));
    const doc = input.doc, resolves = readResolves(raw?.resolve);
    if (!this.here(raw?.board)) return Promise.resolve({ applied: false });
    const generation = this.boardGeneration;
    const current = () => this.boardGeneration === generation && this.canApply();
    return this.next(async () => {
      if (!current()) return { applied: false };
      // People's edits first: one not yet in the books would be drawn over.
      await this.look(doc.task);
      // The pane may have moved or the same room handle may now contain a replacement generation.
      if (!current()) return { applied: false };
      const host = this.host(), task = doc.task;
      const others = new Map(this.tasks().filter(([t]) => t !== task));
      const plan = planApply(doc, resolves, { board: host.board(), entry: this.entry(task), others, nextId: host.nextId, now: this.now() });
      if (!plan.ok) return { applied: false };
      // A refused or incomplete change may stop looking pending without ever reaching the whole board.
      if (plan.ops.length && await host.commitConfirmed(plan.ops) !== "confirmed") return { applied: false };
      const touched = new Set(plan.ops.map((o) => o.id));
      if (!current()) return { applied: false };
      const entry = stamp(plan.entry, touched, this.host().board(), this.info);
      if (JSON.stringify(entry) !== JSON.stringify(this.entry(task)) && !(await this.keep(taskKey(task), entry))) return { applied: false };
      if (!current()) return { applied: false };
      await this.point(doc);
      if (!current()) return { applied: false };
      this.docs.set(task, doc);
      if (doc.status === "complete") { this.running.delete(task); this.docs.delete(task); } else this.running.add(task);
      void this.deliver(task, true);
      const link = host.link(plan.frame);
      return { applied: true, frame: plan.frame, ...(link ? { link } : {}) };
    });
  }

  /** The Agent's cursor: on the doc's `focus` while the task runs, gone once it is complete or has none. */
  private async point(doc: LiveBoardDoc): Promise<void> {
    const key = focusKey(doc.task), was = this.room.get(key)?.value;
    const on = doc.status === "active" && doc.focus && doc.steps.some((s) => s.id === doc.focus) ? doc.focus : undefined;
    if (!on) { if (was !== undefined) await this.keep(key, null); return; }
    if (isFocusEntry(was) && was.step === on && this.now() - was.at < FOCUS_FRESH_MS / 2) return;
    await this.keep(key, { v: 1, kind: "focus", step: on, at: this.now() });
  }

  private outlineReader(): CollabScope | undefined {
    const scope = this.host().outlineScope?.(this.canvas);
    // Either replacement can reuse IDs without proving that the two rooms still belong together.
    if (this.closed || this.pendingTurns || this.boardGeneration !== 0 || this.outlineBooksReplaced || !scope ||
        this.canvas.name !== CANVAS_ROOM || this.room.name !== LIVEBOARD_ROOM ||
        this.canvas.status !== "live" || this.room.status !== "live" ||
        !this.canvas.capabilities.canRead || !this.room.capabilities.canRead ||
        !sameTeamReader(scope, this.canvas.scope) || !sameTeamReader(scope, this.room.scope)) return;
    return scope;
  }

  /** `canvas.liveboard.read.v1`. */
  read(input: ReadInput): ReadOutput {
    const raw = (input ?? {}) as unknown as Record<string, unknown>;
    if (!this.outlineReader() || !this.here(raw.board)) throw outlineUnavailable();
    const task = typeof raw.task === "string" ? raw.task : undefined;
    const by = (id: ShapeId) => { const e = this.canvas.get(id); return e ? this.name(e.by) : "Someone"; };
    return { frames: readFrames(this.tasks(), this.host().board(), by, task) };
  }

  /** Exactly one confirmed task owns this frame. Duplicate, provisional or ordinary frames are not a task. */
  private outlineTarget(frame: ShapeId) {
    const scope = this.outlineReader(), shape = this.canvas.get(frame);
    if (!scope || !shape || shape.pending || shape.seq <= 0 || shape.value.kind !== "frame") return;
    let found: { id: string; seq: number; value: TaskEntry } | undefined;
    for (const row of this.room.entries()) {
      if (taskOfKey(row.id) === null || !isTaskEntry(row.value) || row.value.frame[0] !== frame) continue;
      if (found || row.pending || row.seq <= 0) return;
      found = { id: row.id, seq: row.seq, value: row.value };
    }
    return found && { scope, ...found };
  }

  canViewOutline(frame: ShapeId): boolean { return !!this.outlineTarget(frame); }

  private outlineSnapshot(frame: ShapeId) {
    const task = this.outlineTarget(frame);
    if (!task) return;
    const rows = new Map(this.canvas.entries().map(row => [row.id as ShapeId, row]));
    const doc: Doc = new Map([...rows].map(([id, row]) => [id, row.value]));
    const ids = [frame, ...descendants(buildTree(doc), frame)];
    const subtree = new Map<ShapeId, NonNullable<ReturnType<Doc["get"]>>>();
    const versions: [ShapeId, number][] = [];
    for (const id of ids) {
      const row = rows.get(id);
      if (!row || row.pending || row.seq <= 0) return;
      subtree.set(id, row.value);
      versions.push([id, row.seq]);
    }
    return { ...task, subtree, revision: JSON.stringify([task.id, task.seq, versions]) };
  }

  openOutline(frame: ShapeId, invalidate: () => void): TaskOutline | undefined {
    const snapshot = this.outlineSnapshot(frame);
    if (!snapshot || this.checkOutline) return;
    // Legacy bookkeeping can have incomplete editor details; names must never become new outline lines.
    const edits = Object.fromEntries(Object.entries(snapshot.value.edits ?? {}).slice(0, MAX_PENDING).map(([id, record]) => [
      id, { ...record, edit: { ...record.edit, by: { id: record.edit.by?.id ?? "", name: outlineName(record.edit.by?.name) } } },
    ]));
    const content = outline({ ...snapshot.value, edits }, snapshot.subtree, id => {
      const row = this.canvas.get(id);
      return outlineName(row ? this.name(row.by) : undefined);
    });
    const rows = content ? content.split("\n") : [];
    let shortened = rows.length > 150;
    const lines = rows.slice(0, 150).map(line => {
      const text = line.trimStart().replace(/^- /, "");
      const chars = Array.from(text);
      if (chars.length > 260) shortened = true;
      return { depth: Math.min(12, (line.length - line.trimStart().length) / 2), text: chars.length > 260 ? chars.slice(0, 259).join("") + "…" : text };
    });
    let live = true;
    const current = () => {
      if (!live) return false;
      const now = this.outlineSnapshot(frame);
      return !!now && now.revision === snapshot.revision && sameTeamReader(snapshot.scope, now.scope);
    };
    const dispose = () => {
      if (!live) return;
      live = false;
      if (this.checkOutline === check) this.checkOutline = undefined;
      for (const off of observations) off();
    };
    const check = () => { if (!current()) { dispose(); invalidate(); } };
    this.checkOutline = check;
    // A sidecar can go briefly offline without a document or Canvas UI event. Retire on the actual transition.
    const observations = [
      this.canvas.subscribe("status", check), this.canvas.subscribe("access", check),
      this.room.subscribe("status", check), this.room.subscribe("access", check),
    ];
    return { title: snapshot.value.title, lines, shortened, current, dispose };
  }

  /** The board changed: once it has been quiet for `QUIET_MS`, read the running tasks' frames for edits. */
  changed(): void {
    if (this.closed || !this.running.size) return;
    clearTimeout(this.quiet);
    this.quiet = setTimeout(() => { void this.next(async () => { for (const task of [...this.running]) { await this.look(task); void this.deliver(task); } }); }, QUIET_MS);
  }

  /** Read one task's frame for people's edits and keep what was found. Runs inside a turn. */
  private async look(task: string): Promise<void> {
    const entry = this.entry(task);
    if (!entry) return;
    const d = detect(entry, { board: this.host().board(), info: this.info, gone: (id) => this.gone.get(id), name: this.name, last: this.docs.get(task), now: this.now() });
    if (d.changed) await this.keep(taskKey(task), d.entry);
  }

  /**
   * Tell the Agent of the edits it has not taken, at most `EDITS_PER_CALL` a call. Each edit id is on its way at most
   * once at a time. One the Agent did not take is tried again after `RETRY_MS`, `RETRIES` times; after that it waits
   * for the next apply (`again`), which is the Agent saying it is there.
   */
  private async deliver(task: string, again = false): Promise<void> {
    const call = this.host().call, entry = this.entry(task);
    if (!call || !entry || this.closed || !this.running.has(task)) return;
    if (again) for (const e of unsent(entry)) this.failed.delete(e.id);
    const batches = editBatches(unsent(entry).filter((e) => !this.sending.has(e.id) && (this.failed.get(e.id) ?? 0) <= RETRIES));
    const edits = batches.flat();
    if (!edits.length) return;
    for (const e of edits) this.sending.add(e.id);
    const link = this.host().link(entry.frame[0]);
    const seen: string[] = [];
    try {
      for (const batch of batches) {
        if (this.closed) break;
        const out = await call(EDITS_ACTION, { task, ...(link ? { link } : {}), edits: batch });
        const list = typeof out === "object" && out !== null ? (out as { seen?: unknown }).seen : undefined;
        const sent = new Set(batch.map((e) => e.id));
        if (Array.isArray(list)) seen.push(...list.filter((x): x is string => typeof x === "string" && sent.has(x)));
      }
    } catch { /* the Agent is not there to take them: the rest of this round is tried again below */ }
    const taken = new Set(seen), left = edits.filter((e) => !taken.has(e.id));
    for (const e of left) this.failed.set(e.id, (this.failed.get(e.id) ?? 0) + 1);
    for (const id of seen) this.failed.delete(id);
    if (seen.length) await this.next(async () => { const now = this.entry(task); if (now) await this.keep(taskKey(task), markSent(now, seen)); });
    for (const e of edits) this.sending.delete(e.id);
    if (left.some((e) => (this.failed.get(e.id) ?? 0) <= RETRIES) && !this.closed) {
      clearTimeout(this.retry);
      this.retry = setTimeout(() => { for (const t of [...this.running]) void this.deliver(t); }, RETRY_MS);
    }
  }
}

export interface Liveboard {
  canViewOutline(frame: ShapeId): boolean;
  openOutline(frame: ShapeId, invalidate: () => void): TaskOutline | undefined;
  /** Where the Agent is, for everyone on the board. */
  cursors: AgentCursor[];
  error: string | null;
}

/**
 * The live board for the board that is open. The two actions answer for as long as the app is up: with no team board
 * open (a personal copy, or the rooms still opening) an apply answers `applied: false` and a read is unavailable.
 */
export function useLiveboard(
  collab: MiniCollab | undefined, canvas: CanvasRoom | null, host: LiveboardHost,
  handle: ((action: string, fn: (input: never) => unknown) => () => void) | undefined,
  /** Bumps when the board is redrawn, so the cursors follow their shapes. */
  drawn: unknown,
): Liveboard {
  const { room, error } = useLiveboardRoom(collab, canvas, true);
  const hostRef = useRef(host);
  hostRef.current = host;
  const engine = useRef<LiveboardEngine | null>(null);
  const [cursors, setCursors] = useState<AgentCursor[]>([]);
  const [rev, setRev] = useState(0);

  useEffect(() => {
    if (!room || !canvas) return;
    const e = new LiveboardEngine(room, canvas, () => hostRef.current, () => setRev(n => n + 1));
    engine.current = e;
    setRev((n) => n + 1);
    return () => { e.close(); if (engine.current === e) engine.current = null; };
  }, [room, canvas]);

  useEffect(() => {
    const next = room && canvas ? agentCursors(room.entries(), hostRef.current.board(), hostRef.current.now?.() ?? Date.now()) : [];
    setCursors((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
  }, [room, canvas, rev, drawn]);

  useEffect(() => {
    if (!handle) return;
    const offs = [
      handle(APPLY_ACTION, (input: ApplyInput) => engine.current?.apply(input) ?? { applied: false }),
      handle(READ_ACTION, (input: ReadInput) => {
        if (!engine.current) throw outlineUnavailable();
        return engine.current.read(input);
      }),
    ];
    return () => { for (const off of offs) off(); };
  }, [handle]);

  return {
    cursors, error,
    canViewOutline: frame => !!(room && canvas && engine.current?.canViewOutline(frame)),
    openOutline: (frame, invalidate) => room && canvas ? engine.current?.openOutline(frame, invalidate) : undefined,
  };
}
