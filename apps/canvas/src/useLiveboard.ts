// The live board, wired to the board: the team room `canvas-liveboard` beside the canvas room, the two actions the
// Agent calls (`canvas.liveboard.apply.v1`, `canvas.liveboard.read.v1`), the watch for people's edits to a task's
// frame and their delivery to `agent.run.board.v1`, and the Agent's cursor. The rules are in liveboard.ts; this file
// is the timing: one thing at a time per board, a write's sequence numbers read once the room has numbered it, a burst
// of typing read once it has gone quiet.
import { useEffect, useRef, useState } from "preact/hooks";
import type { CollabRoom, MiniCollab, UiHandlerCtx } from "@mini/sdk";
import type { BoardKit, Measure as CardMeasure } from "@mini/boardkit";
import type { CollabScope } from "@mini/types";
import { chatBoard, chatBooks, isChatBoard } from "./chatBoard";
import { ChatBoards } from "./chatBoards";
import type { CanvasRoom } from "./collab";
import type { EditConfirmation, EditRevision } from "./edits";
import {
  APPLY_ACTION, EDITS_ACTION, LIVEBOARD_ROOM, READ_ACTION, boardIsHere, cutShort, detect, editBatches, filmKey, filmOfDoc, focusKey, frameLabel, isFilmEntry, isFocusEntry, isNowEntry, isOutsideEntry, isTaskEntry, markSent,
  nowKey, outsideKey, planApply, readFrames, readResolves, stamp, sumOf, taskKey, taskOfKey, unsent, validDoc, validEntry,
  type ApplyInput, type ApplyOutput, type Detected, type FocusEntry, type LiveBoardDoc, type LiveEntry, type OutsideEntry, type ReadInput, type ReadOutput,
  type Stamp, type TaskEntry,
} from "./liveboard";
import type { LiveFilm } from "./film";
import { isLive, validNow } from "./run";
import { isBox, type Doc, type DocOp, type ShapeId } from "./model";
import { isAgentApp,
  DRAW_ACTION, READ_BOARD_ACTION, boardName, changesOf, drawnByMe, isOutsideTask, noteOn, outsideDoc, outsideTask, planDraw, sessionOf as sessionFor, whoDraws,
  type DrawInput, type DrawOutput, type Drawing, type ReadBoardOutput,
} from "./outside";

const explain = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export type LiveboardRoom = CollabRoom<LiveEntry, never>;

/** How long a board is left quiet before it is read for edits: a person typing is one edit, not one per key. */
export const QUIET_MS = 1200;
/** A delivery that failed is tried again after this long, this many times; the next apply tries again after that. */
export const RETRY_MS = 10_000;
export const RETRIES = 3;
/** The Agent's cursor is shown while its last move is newer than this. */
export const FOCUS_FRESH_MS = 15 * 60_000;
const GONE_MAX = 500;
/** Films kept beside a board: the newest tasks' only. */
const FILMS_KEPT = 5;
/** Less than the Agent's 4 s flush window; the original call is never retained for a future open. */
const FINAL_OPEN_MS = 1800;

/** The live board's room: same scope and members as the board, opened beside it. A chat's own board has its own books, on this device. */
export function useLiveboardRoom(collab: MiniCollab | undefined, canvas: CanvasRoom | null, on: boolean): { room: LiveboardRoom | null; error: string | null } {
  const [room, setRoom] = useState<LiveboardRoom | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setRoom(null); setError(null);
    if (!on || !collab || !canvas) return;
    let live = true, opened: LiveboardRoom | null = null;
    const chat = isChatBoard(canvas.name);
    collab.room<LiveEntry, never>(chat ? chatBooks(canvas.name) : LIVEBOARD_ROOM, { validate: validEntry, presenceMs: 0, notifySetConfirmation: true, ...(chat ? { scope: "personal" as const } : {}) }).then(
      (r) => { if (live) { opened = r; setRoom(r); } else r.close(); },
      (e) => { if (live) setError(`The live board could not be opened: ${explain(e)}`); },
    );
    return () => { live = false; opened?.close(); };
  }, [collab, canvas, on]);
  return { room, error };
}

/** What the engine needs of the app around it. Read at each use, so it is always the app as it is now. */
export interface LiveboardHost {
  /** The board as it is drawn. */
  board: () => Doc;
  /** One undoable change; confirms the exact requested writes, not an optimistic room snapshot. */
  commitConfirmed: (ops: DocOp[], revision?: EditRevision) => Promise<EditConfirmation>;
  nextId: () => ShapeId;
  /** How wide a card's words are, in the board's own font. Absent: estimated. */
  cardMeasure?: CardMeasure;
  /** The workspace and project this board belongs to. */
  place: () => { workspace: string; project: string | null } | null;
  /** The chat's board on screen, by name. Absent or null: another board. */
  shows?: () => string | null;
  /** The person at this device, for a board that keeps no names (a chat's own). */
  me?: () => { id: string; name: string } | undefined;
  /** A freshly mounted, hidden handler, not a personal copy or a failed open. */
  openingHidden?: () => boolean;
  /** Whether agents from outside Mini may draw (Labs). Absent: they may not. */
  outside?: () => boolean;
  /** The board kit in use on this device (kits.ts), for what agents from outside draw. Absent: the base kit. */
  kit?: () => Promise<BoardKit | undefined>;
  /** A link that opens the board on this frame. */
  link: (frame: ShapeId) => string | null;
  /** `mini.call`: another app's action. Absent on a host that has none; edits are then kept, undelivered. */
  call?: (action: string, input: unknown) => Promise<unknown>;
  now?: () => number;
}

/** Where the Agent's cursor sits: on this shape, for this task. */
export interface AgentCursor { task: string; shape: ShapeId; title: string }

/** The cursors to draw: confirmed task and focus rows only, with the step on the board and a recent move. */
export function agentCursors(entries: Iterable<{ id: string; value: LiveEntry; pending?: boolean }>, board: Doc, now: number): AgentCursor[] {
  const tasks = new Map<string, TaskEntry>(), focus = new Map<string, FocusEntry>();
  for (const e of entries) {
    if (e.pending) continue;
    if (isTaskEntry(e.value)) { const t = taskOfKey(e.id); if (t !== null) tasks.set(t, e.value); }
    else if (isFocusEntry(e.value) && e.id.startsWith("c:")) focus.set(e.id.slice(2), e.value);
  }
  const out: AgentCursor[] = [];
  for (const [task, f] of focus) {
    const t = tasks.get(task), shape = t?.steps[f.step]?.[0];
    if (t?.status !== "active" || !shape || !board.has(shape) || !Number.isFinite(f.at) || now - f.at > FOCUS_FRESH_MS) continue;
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
  /** Where each card was when it was last drawn: tells a card that was moved and changed at once from one that was only changed. */
  private readonly placed = new Map<ShapeId, { x: number; y: number }>();
  /** Drawings that reached the board only in part, until the next look or drawing puts them in the books: with the books' sequence number then. */
  private readonly cut = new Map<string, { entry: TaskEntry; over: number | undefined }>();
  private readonly gone = new Map<ShapeId, { by: string; at: number }>();
  /** Edit ids on their way to the Agent, and how often each has failed. */
  private readonly sending = new Set<string>();
  private readonly failed = new Map<string, number>();
  private turn: Promise<unknown> = Promise.resolve();
  /** The calls of agents from outside Mini, one after the other: each builds on the description the one before it left. */
  private drawing: Promise<unknown> = Promise.resolve();
  private quiet: ReturnType<typeof setTimeout> | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private readonly off: Array<() => void> = [];
  private closed = false;
  private boardGeneration = 0;
  private bookGeneration = 0;

  constructor(private readonly room: LiveboardRoom, private readonly canvas: CanvasRoom, private readonly host: () => LiveboardHost) {
    this.off.push(canvas.subscribe("change", (e) => {
      const by = e.by?.id ?? canvas.scope.self?.id ?? "";
      for (const id of e.removed) this.gone.set(id as ShapeId, { by, at: this.now() });
      if (this.gone.size > GONE_MAX) for (const id of [...this.gone.keys()].slice(0, this.gone.size - GONE_MAX)) this.gone.delete(id);
      this.changed();
    }));
    this.off.push(canvas.subscribe("replaced", () => { this.boardGeneration++; }));
    this.off.push(room.subscribe("replaced", () => { this.bookGeneration++; }));
    // On a chat's board there is one person, and it may have been drawn by another view that is gone since: whoever has it
    // open tells the Agent. An edit told twice has one id, and the Agent takes it once.
    if (isChatBoard(canvas.name)) {
      for (const [task, t] of this.tasks()) if (t.status === "active") this.running.add(task);
      this.changed(); // what was changed while nobody was listening
    }
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.quiet); clearTimeout(this.retry);
    for (const off of this.off.splice(0)) off();
  }

  /** Whether this engine draws on the board of this name. */
  draws(board: string): boolean { return !this.closed && this.canvas.name === board; }
  /** Once everything asked for so far is done. */
  async settled(): Promise<void> { await this.turn; }

  private now(): number { return this.host().now?.() ?? Date.now(); }
  private next<T>(job: () => Promise<T>): Promise<T> {
    const run = this.turn.then(job, job);
    this.turn = run.catch(() => undefined);
    return run;
  }
  private entry(task: string): TaskEntry | undefined {
    const book = this.room.get(taskKey(task)), cut = this.cut.get(task);
    if (cut && cut.over === book?.seq) return cut.entry;
    return isTaskEntry(book?.value) ? book.value : undefined;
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
    if (isChatBoard(this.canvas.name)) return this.host().me?.()?.name ?? "The owner";
    const self = this.canvas.scope.self;
    if (self?.id === id) return self.name;
    return this.canvas.presence().find((p) => p.id === id)?.name ?? "Someone";
  };
  private here(board: unknown): boolean {
    const place = this.place();
    return !!place && boardIsHere(board, place);
  }
  private place(): { workspace: string; project: string | null; board: string | null } | null {
    const place = this.host().place();
    return place && { ...place, board: isChatBoard(this.canvas.name) ? this.canvas.name : null };
  }
  private async keep(id: string, value: LiveEntry | null): Promise<boolean> {
    if (this.closed || this.room.readOnly) return false;
    try { if (value === null) await this.room.remove(id); else await this.room.update(id, value); return true; }
    catch { return false; /* refused or offline: the board is still right, and the next look reads it again */ }
  }

  /** What an agent from outside Mini has described so far for this task. */
  private described(task: string): OutsideEntry | undefined {
    const v = isOutsideTask(task) ? this.room.get(outsideKey(task))?.value : undefined;
    return isOutsideEntry(v) ? v : undefined;
  }
  private lastDoc(task: string): LiveBoardDoc | undefined {
    const e = this.docs.has(task) ? undefined : this.described(task);
    return e ? outsideDoc(e, task) : this.docs.get(task);
  }
  /** The task that this agent draws on this board, and whose agent it is where others see the board. */
  private outsideOf(who: Drawing, board: string): { task: string; owner?: string; as: Drawing } {
    const self = isChatBoard(this.canvas.name) ? undefined : this.canvas.scope.self, task = outsideTask(who, board, self?.id);
    const person = self && drawnByMe(who, self.name);
    return person ? { task, as: person } : { task, ...(self?.name ? { owner: self.name } : {}), as: who };
  }

  /** `canvas.board.draw.v1`, on this board. `ref` is how `apply` names it. */
  draw(input: DrawInput, who: Drawing, board: string, ref: ApplyInput["board"]): Promise<DrawOutput> {
    const run = this.drawing.then(() => this.drawNow(input, who, board, ref));
    this.drawing = run.catch(() => undefined);
    return run;
  }
  private async drawNow(input: DrawInput, who: Drawing, board: string, ref: ApplyInput["board"]): Promise<DrawOutput> {
    const { task, owner, as } = this.outsideOf(who, board);
    await this.next(() => this.look(task));
    const kit = await this.host().kit?.().catch(() => undefined);
    const plan = planDraw(input, this.described(task), this.entry(task)?.edits, { who: as, task, now: this.now(), ...(kit ? { kit } : {}) });
    if ("guide" in plan) { const changes = changesOf(this.entry(task)?.edits); return { applied: false, guide: plan.guide, note: `Send "picture" as the guide describes it. ${noteOn(changes)}`, ...(changes.length ? { changes } : {}) }; }
    if ("problems" in plan) return { applied: false, problems: plan.problems, note: `Nothing was changed. Put this right and send it again. ${noteOn(changesOf(this.entry(task)?.edits))}`, changes: changesOf(this.entry(task)?.edits) };
    const out = await this.apply({ doc: outsideDoc(plan.entry, task, owner), resolve: plan.resolve, ...(ref ? { board: ref } : {}) });
    if (!out.applied) return { applied: false, note: "The board could not take the drawing: it may be read only, full, or was just closed. Nothing was kept; try once more." };
    const kept = await this.keep(outsideKey(task), plan.entry), changes = changesOf(this.entry(task)?.edits);
    return {
      applied: true, note: `${kept ? "Drawn." : "Drawn, but Canvas could not keep the description: send the whole picture next time."} ${plan.scene ? `${plan.scene}\n` : ""}${noteOn(changes)}`,
      ...(out.link ? { link: out.link } : {}), ...(plan.fixed.length ? { fixed: plan.fixed } : {}), ...(changes.length ? { changes } : {}),
    };
  }
  /** `canvas.board.read.v1`: the agent's own drawing as it stands, people's changes in it included. Writes nothing. */
  readDrawing(who: Drawing, board: string): ReadBoardOutput {
    const { task } = this.outsideOf(who, board), entry = this.entry(task);
    if (!entry) return { outline: "", changes: [], note: "You have drawn nothing on this board yet." };
    const changes = changesOf(this.found(task, entry).entry.edits), by = (id: ShapeId) => { const e = this.canvas.get(id); return e ? this.name(e.by) : "Someone"; };
    return { outline: readFrames([[task, entry]], this.host().board(), by)[0]?.outline ?? "", changes, note: `Lines with a person's name on them are that person's words. ${noteOn(changes)}` };
  }

  private canApply(): boolean {
    return !this.closed && this.canvas.status !== "closed" && this.room.status !== "closed" && !this.canvas.readOnly && !this.room.readOnly;
  }

  /** The only extra write a cold handler may accept is completing an intact, already drawn frame.
   * Verify both rooms' original writer and confirmed revisions. Do not touch a person's pending edits. */
  private unchangedFrame(doc: LiveBoardDoc, current: () => boolean): { frame: EditRevision; bookSeq: number; cursorSeq?: number } | undefined {
    const me = this.canvas.scope.self?.id;
    const book = this.room.get(taskKey(doc.task)), entry = this.entry(doc.task);
    if (!this.canvas.writeNow || !this.room.writeNow || !me || !book?.seq || book.pending || book.by !== me || !entry || entry.status !== "active" ||
      Object.keys(entry.edits ?? {}).length || frameLabel(entry) !== frameLabel({ ...doc, status: "active" })) return;
    const board = this.host().board();
    if (board.get(entry.frame[0])?.kind !== "frame") return;
    const wrote = [entry.frame, ...Object.values(entry.steps), ...Object.values(entry.extra ?? {}), ...Object.values(entry.lines ?? {})];
    for (const [id, seq, sum] of wrote) {
      const actual = this.info(id), shape = board.get(id);
      if (!seq || actual?.seq !== seq || actual.by !== me || !shape || sumOf(shape) !== sum) return;
    }
    if (detect(entry, { board, info: this.info, name: this.name, now: this.now() }).changed) return;
    const cursor = this.room.get(focusKey(doc.task));
    if (cursor && (cursor.pending || !cursor.seq || cursor.by !== me || !isFocusEntry(cursor.value))) return;
    return { frame: { id: entry.frame[0], seq: entry.frame[1], current }, bookSeq: book.seq, cursorSeq: cursor?.seq };
  }

  /** `canvas.liveboard.apply.v1`. A doc that is not one is an error; a board that cannot take it is `applied: false`. */
  apply(input: ApplyInput, opening?: (scope: CollabScope) => boolean): Promise<ApplyOutput> {
    const raw = input as unknown as Record<string, unknown> | null;
    const problem = validDoc(raw?.doc);
    if (problem) return Promise.reject(new Error(`${APPLY_ACTION}: ${problem}`));
    const doc = input.doc, resolves = readResolves(raw?.resolve);
    const place = this.place();
    if (!place || !boardIsHere(raw?.board, place)) return Promise.resolve({ applied: false });
    // An omitted target means this board at receipt, not whichever board is open after a queued turn or an awaited write.
    const { workspace, project } = place, generation = this.boardGeneration, bookGeneration = this.bookGeneration;
    const current = () => {
      if (this.boardGeneration !== generation || !this.canApply()) return false;
      if (opening && (this.bookGeneration !== bookGeneration || this.canvas.status !== "live" || this.room.status !== "live" ||
        !opening(this.canvas.scope) || !opening(this.room.scope))) return false;
      const here = this.host().place();
      return !!here && here.workspace === workspace && here.project === project;
    };
    return this.next(async () => {
      if (!current()) return { applied: false };
      // People's edits first: one not yet in the books would be drawn over.
      const original = opening ? this.unchangedFrame(doc, current) : undefined;
      if (opening && !original) return { applied: false };
      if (!opening) await this.look(doc.task);
      // The pane may have moved or the same room handle may now contain a replacement generation.
      if (!current()) return { applied: false };
      const host = this.host(), task = doc.task;
      const others = new Map(this.tasks().filter(([t]) => t !== task));
      const before = this.entry(task);
      const plan = planApply(doc, resolves, { board: host.board(), entry: before, others, nextId: host.nextId, now: this.now(), saving: (id) => this.canvas.get(id)?.pending === true, ...(host.cardMeasure ? { cardMeasure: host.cardMeasure } : {}) });
      if (!plan.ok) return { applied: false };
      if (original) {
        // Only the label may change. No new frames, redrawing, layout changes, deletions or adoption.
        const op = plan.ops[0];
        if (plan.frame !== original.frame.id || plan.ops.length !== 1 || op?.op !== "update" ||
          op.id !== plan.frame || Object.keys(op.patch).some((key) => key !== "text")) return { applied: false };
      }
      // A refused or incomplete change may stop looking pending without ever reaching the whole board.
      // On a chat's board, which is left and come back to all the time, the books first where shapes are made: a drawing that is cut short (the board is left, Canvas closes) is then found and
      // finished by the next one, not drawn a second time beside itself.
      if (isChatBoard(this.canvas.name) && plan.ops.some((o) => o.op === "create") && !(await this.keep(taskKey(task), { ...plan.entry, status: "active", drawing: 1 }))) return { applied: false };
      if (!current()) return { applied: false };
      if (plan.ops.length && await host.commitConfirmed(plan.ops, original?.frame) !== "confirmed") {
        const part = original ? undefined : cutShort(before, plan.entry, this.host().board(), this.info);
        if (part) this.cut.set(task, { entry: part, over: this.room.get(taskKey(task))?.seq });
        return { applied: false };
      }
      const touched = new Set(plan.ops.map((o) => o.id));
      if (!current()) return { applied: false };
      const entry = stamp(plan.entry, touched, this.host().board(), this.info);
      if (original) {
        if (!this.room.writeNow || !entry.frame[1] || entry.frame[1] <= original.frame.seq ||
          this.info(plan.frame)?.by !== this.canvas.scope.self?.id) return { applied: false };
        // The two rooms have independent receipts, not a distributed transaction. A partial or
        // uncertain result is unconfirmed. Never retry it, force a rollback or save a draft.
        try {
          await this.room.writeNow({ op: "set", id: taskKey(task), value: entry, ifSeq: original.bookSeq }, current);
          if (original.cursorSeq) await this.room.writeNow({ op: "del", id: focusKey(task), ifSeq: original.cursorSeq }, current);
        } catch { return { applied: false }; }
      } else {
        if (JSON.stringify(entry) !== JSON.stringify(this.entry(task)) && !(await this.keep(taskKey(task), entry))) return { applied: false };
        if (!current()) return { applied: false };
        await this.point(doc);
        await this.keepFilm(doc);
        await this.keepNow(doc);
      }
      if (!current()) return { applied: false };
      this.docs.set(task, doc);
      for (const [id, seq] of [...Object.values(entry.steps), ...Object.values(entry.extra ?? {})]) {
        const s = this.host().board().get(id);
        if (isBox(s) && this.info(id)?.seq === seq) this.placed.set(id, { x: s.x, y: s.y });
      }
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

  /** The film beside the shapes. Losing one costs no drawing, so a refusal is not the apply's. Only the newest few are kept. */
  private async keepFilm(doc: LiveBoardDoc): Promise<void> {
    const key = filmKey(doc.task), was = this.room.get(key)?.value, next = filmOfDoc(doc, isFilmEntry(was) ? was : undefined, this.now());
    if (!next || (isFilmEntry(was) && was.at === next.at)) return;
    if (!(await this.keep(key, next))) return;
    const old = [...this.room.entries()].flatMap((e) => (isFilmEntry(e.value) && e.id !== key ? [{ id: e.id, at: e.value.at }] : [])).sort((a, b) => b.at - a.at);
    for (const e of old.slice(FILMS_KEPT - 1)) { const stands = nowKey(e.id.slice(2)); await this.keep(e.id, null); if (this.room.get(stands)) await this.keep(stands, null); }
  }

  /** How the run stands, beside the shapes: on a chat's own board only. A question and a pause are not for others to see. */
  private async keepNow(doc: LiveBoardDoc): Promise<void> {
    if (!isChatBoard(this.canvas.name)) return;
    const key = nowKey(doc.task), was = this.room.get(key)?.value, now = validNow(doc.now) ? doc.now : undefined;
    if (!now) { if (was !== undefined) await this.keep(key, null); return; }
    await this.keep(key, { v: 1, kind: "now", at: this.now(), now });
  }

  /** `canvas.liveboard.read.v1`. */
  read(input: ReadInput): ReadOutput {
    const raw = (input ?? {}) as unknown as Record<string, unknown>;
    if (!this.here(raw.board)) return { frames: [] };
    const task = typeof raw.task === "string" ? raw.task : undefined;
    const by = (id: ShapeId) => { const e = this.canvas.get(id); return e ? this.name(e.by) : "Someone"; };
    return { frames: readFrames(this.tasks(), this.host().board(), by, task) };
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
    const d = this.found(task, entry);
    if (d.changed) await this.keep(taskKey(task), d.entry);
  }
  private found(task: string, entry: TaskEntry): Detected {
    return detect(entry, { board: this.host().board(), info: this.info, gone: (id) => this.gone.get(id), name: this.name, sending: (id) => this.sending.has(id), placed: (id) => this.placed.get(id), last: this.lastDoc(task), now: this.now() });
  }

  /**
   * Tell the Agent of the edits it has not taken, at most `EDITS_PER_CALL` a call. Each edit id is on its way at most
   * once at a time. One the Agent did not take is tried again after `RETRY_MS`, `RETRIES` times; after that it waits
   * for the next apply (`again`), which is the Agent saying it is there.
   */
  private async deliver(task: string, again = false): Promise<void> {
    if (isOutsideTask(task)) return; // it has no run in Mini: its agent hears of them when it calls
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

/** The film to show on a board: its newest task's, or `stay`, the one that is showing, for as long as that task is at work. */
export function liveFilm(entries: Iterable<{ id: string; value: LiveEntry }>, board: Doc, stay?: string): LiveFilm | null {
  const all = [...entries];
  const working = (task: string): boolean => { const t = task === stay ? all.find((e) => e.id === taskKey(task))?.value : undefined; if (!isTaskEntry(t) || t.status !== "active") return false; const now = all.find((e) => e.id === nowKey(task))?.value; return !isNowEntry(now) || isLive(now.now); };
  const films = all.flatMap((e) => (isFilmEntry(e.value) ? [{ task: e.id.slice(2), film: e.value }] : [])).sort((a, b) => Number(working(b.task)) - Number(working(a.task)) || b.film.at - a.film.at);
  for (const { task, film } of films) {
    const t = all.find((e) => e.id === taskKey(task))?.value;
    if (!isTaskEntry(t) || !board.has(t.frame[0])) continue;
    const now = all.find((e) => e.id === nowKey(task))?.value;
    const shapes: Record<string, ShapeId> = {};
    for (const [id, w] of Object.entries(t.steps)) shapes[id] = w[0];
    for (const [id, w] of Object.entries(t.extra ?? {})) if (id.startsWith("k:")) shapes[id.slice(2)] = w[0];
    // Those between the cards of the picture first, then those between its steps.
    const cables = Object.entries(t.lines ?? {}).sort(([a], [b]) => Number(b.startsWith("k:")) - Number(a.startsWith("k:"))).flatMap(([key, w]) => {
      const [from, to, more] = (key.startsWith("k:") ? key.slice(2) : key).split(">");
      return !key.startsWith("note:") && to && more === undefined && Object.hasOwn(shapes, from) && Object.hasOwn(shapes, to) ? [{ from, to, shape: w[0] }] : [];
    });
    return { task, title: t.title, active: t.status === "active", scenes: film.scenes, said: film.said ?? [], frame: t.frame[0], shapes, ...(cables.length ? { cables } : {}), ...(isNowEntry(now) ? { now: { at: now.at, now: now.now } } : {}) };
  }
  return null;
}

export interface Liveboard {
  /** The newest task's film, or null when nothing here has one. */
  film: LiveFilm | null;
  /** Where the Agent is, for everyone on the board. */
  cursors: AgentCursor[];
  error: string | null;
  /** Before a board is opened on screen: lets go of a chat's board this view was drawing off screen. */
  makeWay: (board: string | null) => Promise<void>;
}

const OFF = "Drawing by agents from outside Mini is off. The person can turn it on in Settings › Advanced › Labs, Boards for outside agents.";
const NO_SHARED = 'No shared board is open here: it needs a team workspace or project, with its shared board open in Canvas. Leave out "shared" to draw on a board of your own.';

/** Waits until the board on screen can draw, for as long as a final apply may wait. */
async function shown(engine: () => LiveboardEngine | null, board: string, still: () => boolean): Promise<LiveboardEngine | null> {
  for (const end = performance.now() + FINAL_OPEN_MS; still();) {
    const e = engine();
    if (e?.draws(board)) return e;
    if (performance.now() > end) return null;
    await new Promise((go) => setTimeout(go, 50));
  }
  return null;
}

/**
 * The live board for the board that is open. The two actions answer for as long as the app is up: with no team board
 * open an apply answers `applied: false` and a read answers no frames. The first authorized completion
 * may briefly wait for the original hidden handler's team rooms to open, not for another invocation.
 */
export function useLiveboard(
  collab: MiniCollab | undefined, canvas: CanvasRoom | null, host: LiveboardHost,
  handle: ((action: string, fn: (input: never, ctx?: UiHandlerCtx) => unknown) => () => void) | undefined,
  /** Bumps when the board is redrawn, so the cursors follow their shapes. */
  drawn: unknown,
): Liveboard {
  const { room, error } = useLiveboardRoom(collab, canvas, true);
  const hostRef = useRef(host);
  hostRef.current = host;
  const engine = useRef<LiveboardEngine | null>(null);
  // The shell mounts a hidden Canvas for a UI action when no pane is open. Its handler can be ready
  // before its two rooms. Hold only the original authorized final invocation, never a retry or a read.
  const first = useRef(true);
  const pending = useRef<((ready: LiveboardEngine | null) => void) | null>(null);
  const chats = useRef<ChatBoards | null>(null);
  const [makeWay] = useState(() => async (board: string | null) => { if (board) await chats.current?.release(board); });
  useEffect(() => {
    if (!collab) return;
    const boards = new ChatBoards(collab, () => hostRef.current, (books, board, app) => new LiveboardEngine(books, board, app));
    chats.current = boards;
    // Another workspace has other chats, and storage that belongs to it.
    const off = collab.onScope(() => { void boards.release(); });
    return () => { off(); chats.current = null; void boards.release(); };
  }, [collab]);
  const [cursors, setCursors] = useState<AgentCursor[]>([]);
  const [film, setFilm] = useState<LiveFilm | null>(null);
  const showing = useRef<string>();
  const [rev, setRev] = useState(0);

  useEffect(() => {
    if (!room || !canvas) return;
    const e = new LiveboardEngine(room, canvas, () => hostRef.current);
    engine.current = e;
    first.current = false;
    pending.current?.(e);
    const off = room.subscribe("change", () => setRev((n) => n + 1));
    setRev((n) => n + 1);
    return () => { off(); e.close(); if (engine.current === e) engine.current = null; };
  }, [room, canvas]);

  useEffect(() => {
    const now = hostRef.current.now?.() ?? Date.now();
    const next = room && canvas ? agentCursors(room.entries(), hostRef.current.board(), now) : [];
    setCursors((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
    const played = room && canvas ? liveFilm(room.entries() as Iterable<{ id: string; value: LiveEntry }>, hostRef.current.board(), showing.current) : null;
    showing.current = played?.task;
    setFilm((was) => (JSON.stringify(was) === JSON.stringify(played) ? was : played));
    // A quiet board may receive no more changes after an Agent goes away. Wake at the
    // first visible cursor's expiry, even when a refresh leaves it on the same step.
    if (!room || !next.length) return;
    let delay = FOCUS_FRESH_MS + 1; // Bound the wait even if a teammate's clock is ahead.
    for (const cursor of next) {
      const focus = room.get(focusKey(cursor.task))?.value;
      if (isFocusEntry(focus) && Number.isFinite(focus.at)) delay = Math.min(delay, focus.at + FOCUS_FRESH_MS + 1 - now);
    }
    const timer = setTimeout(() => setRev((n) => n + 1), delay);
    return () => clearTimeout(timer);
  }, [room, canvas, rev, drawn]);

  useEffect(() => {
    if (!handle) return;
    /** The engine for a chat's own board: the one on screen when that is the board, else rooms opened beside it. */
    const chatEngine = async (session: unknown): Promise<LiveboardEngine | null> => {
      const board = chatBoard(session);
      if (!board || !hostRef.current.place()) return null;
      const onScreen = () => hostRef.current.shows?.() === board;
      const ready = onScreen() ? await shown(() => engine.current, board, onScreen) : null;
      return ready ?? (onScreen() ? null : await chats.current?.engine(board) ?? null);
    };
    const sessionOf = (input: { board?: unknown } | null | undefined): unknown => (input?.board as { session?: unknown } | null | undefined)?.session;
    /** A chat's board is its person's alone: only the Agent may name one, and never a board that an outside agent keeps. */
    const named = (input: { board?: unknown } | null | undefined, ctx: UiHandlerCtx | undefined): boolean => {
      const session = sessionOf(input);
      return isAgentApp(ctx?.actor) && typeof session === "string" && !/^(outside|app|user):/.test(session);
    };
    const apply = async (input: ApplyInput, ctx?: UiHandlerCtx) => {
      const no = { applied: false };
      if (sessionOf(input) !== undefined && !named(input, ctx)) return no;
      if (sessionOf(input) !== undefined) return await (await chatEngine(sessionOf(input)))?.apply(input) ?? no;
      if (pending.current) return no;
      if (engine.current) return engine.current.apply(input);
      const doc = input?.doc;
      if (!first.current || !collab || !hostRef.current.openingHidden?.() || doc?.status !== "complete" || validDoc(doc) ||
        input.resolve?.length || doc.steps.some((s) => s.adopt || s.status === "holding" || s.status === "waiting_owner") ||
        !ctx?.context || ctx.actor?.kind !== "agent" || ctx.actor.appId !== "dev.mini.agent" || ctx.actor.runId !== doc.task || ctx.task !== doc.task) return no;
      const initial = collab.scope(), target = ctx.context;
      const current = (scope: CollabScope) => {
        const place = hostRef.current.place();
        return !!hostRef.current.openingHidden?.() && !!place && boardIsHere(input.board, place) && place.workspace === target.workspace &&
          place.project === (target.project ?? null) && scope.kind !== "personal" && scope.key === initial.key &&
          !!scope.self?.id && scope.self.id === initial.self?.id && scope.role === initial.role && scope.capabilities.canWrite &&
          !!scope.account && scope.account === target.account && !!scope.orgId && scope.orgId === target.org &&
          scope.workspaceId === target.workspace && scope.projectId === target.project;
      };
      if (!current(initial)) return no;
      first.current = false;
      let valid = true;
      const off = collab.onScope(() => { valid = false; pending.current?.(null); });
      const end = performance.now() + FINAL_OPEN_MS;
      const timer = setTimeout(() => pending.current?.(null), FINAL_OPEN_MS);
      try {
        const ready = await new Promise<LiveboardEngine | null>((resolve) => { pending.current = resolve; });
        clearTimeout(timer);
        if (!ready || !valid || performance.now() > end || !current(collab.scope())) return no;
        return await ready.apply(input, (scope) => valid && performance.now() <= end && engine.current === ready && current(scope));
      } finally { clearTimeout(timer); pending.current = null; off(); }
    };
    /** The board an outside agent means: its own, or the shared one on screen. A hidden Canvas may still be opening it. */
    const outsideEngine = async (who: Drawing, board: string, shared: boolean): Promise<LiveboardEngine | null> => {
      if (!shared) return await chatEngine(sessionFor(who, board));
      for (const end = performance.now() + FINAL_OPEN_MS; !engine.current && !hostRef.current.shows?.() && performance.now() < end;) await new Promise((go) => setTimeout(go, 50));
      return hostRef.current.shows?.() ? null : engine.current;
    };
    const outside = async <T,>(input: DrawInput | undefined, ctx: UiHandlerCtx | undefined, no: (note: string) => T, use: (e: LiveboardEngine, who: Drawing, board: string, ref: ApplyInput["board"]) => T | Promise<T>): Promise<T> => {
      if (!hostRef.current.outside?.()) return no(OFF);
      const who = whoDraws(ctx?.actor), board = boardName(input?.board), shared = input?.shared === true;
      if (!who) return no("Canvas could not tell who is drawing, so nothing was drawn.");
      const e = await outsideEngine(who, board, shared);
      return e ? await use(e, who, board, shared ? undefined : { session: sessionFor(who, board) }) : no(shared ? NO_SHARED : "The board could not be opened. Open Canvas in Mini and try again.");
    };
    const offs = [
      handle(DRAW_ACTION, (input: DrawInput, ctx?: UiHandlerCtx) => outside<DrawOutput>(input, ctx, (note) => ({ applied: false, note }), (e, who, board, ref) => e.draw(input ?? {}, who, board, ref))),
      handle(READ_BOARD_ACTION, (input: DrawInput, ctx?: UiHandlerCtx) => outside<ReadBoardOutput>(input, ctx, (note) => ({ outline: "", changes: [], note }), (e, who, board) => e.readDrawing(who, board))),
      handle(APPLY_ACTION, apply),
      // A cold completion is not readable until its receipts settle. The SDK can expose the
      // optimistic book row while the Portal is still deciding whether to accept that write.
      handle(READ_ACTION, (input: ReadInput, ctx?: UiHandlerCtx) => sessionOf(input) !== undefined
        ? !named(input, ctx) ? { frames: [] } : chatEngine(sessionOf(input)).then((e) => e?.read(input) ?? { frames: [] })
        : pending.current ? { frames: [] } : engine.current?.read(input) ?? { frames: [] }),
    ];
    return () => { pending.current?.(null); for (const off of offs) off(); };
  }, [handle, collab]);

  return { cursors, film, error, makeWay };
}
