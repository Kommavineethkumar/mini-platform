// Board history, wired to the board: the history room, the recorder, and the view with its two writes.
// App.tsx calls `useBoardHistory` once with what it already has and mounts what comes back; the format, the limits and
// every decision are history.ts, the view is HistoryMode.tsx.
//
// Recording. Every editor watches the board's changes; one of them (history.ts `leads`) writes a moment when the board
// goes quiet or has been busy for long enough (`recordDue`), and the rest stand by in case that one stalls. Nothing
// breaks when two record at once: both moments name the same base, and the second usually finds nothing left to add.
// The recorder also thins the room after it writes. Someone with view-only access records nothing and can play back.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { useCollabRoom } from "@mini/kit";
import type { CollabOp, CollabRoom, MiniCollab } from "@mini/sdk";
import { COLLAB_LIMITS } from "@mini/types";
import { ROOM_MAX, type CanvasRoom } from "./collab";
import { commands } from "./commands";
import { chatPast, isChatBoard } from "./chatBoard";
import { COPY_PREFIX } from "./duplicate";
import { isKept, SENT_LATER, type EditConfirmation } from "./edits";
import {
  HISTORY_COPY_PREFIX, HISTORY_ENTRY_MAX, HISTORY_LIMITS, HISTORY_ROOM, copyOps, hasRoom, leads, momentBytes, momentId, readTimeline, recordDue, recordEntries, restoreOps, storedMoment, thinStep, twinOf, visibleMomentDoc,
  type HistoryLimits, type Moment, type MomentId, type MomentInfo, type MomentNote, type Timeline,
} from "./history";
import type { HistoryModeProps } from "./HistoryMode";
import { differs, putBackOps } from "./putBack";
import { MAX_SAVED, SAVED_LIMITS, cleanName, savedCost, savedEntries, savedRoomName, withSaved } from "./savedVersions";
import { lateView } from "./late";
import type { Doc, DocOp, ShapeId } from "./model";
import { besideBoard, isTeamBoard } from "./teamBoards";
import type { Viewport } from "./tools";
import "./history.css";

export type HistoryRoom = CollabRoom<Moment, never>;

/** How often the recorder looks at whether it is time. */
export const WATCH_MS = 5_000;
/** One request's worth of entries: well under what a request may carry, whatever the entries hold. */
const REQUEST_BYTES = 200 * 1024;
/** The most thinning done after one recording: the rest waits for the next. */
const THIN_STEPS = 12;
/** Recording stops short of the portal's own caps, so a refused write is never how the room finds out it is full. */
const ROOM_CAPS = { bytes: Math.floor(COLLAB_LIMITS.roomBytes * 0.9), entries: Math.floor(COLLAB_LIMITS.roomEntries * 0.9) };
const VIEW_ONLY = new Set(["guest", "viewer"]);
/** An agent draws in bursts, seconds apart, and each of them is worth going back to. */
export const CHAT_LIMITS: HistoryLimits = { ...HISTORY_LIMITS, quietMs: 3_000, gapMs: 8_000, longestMs: 20_000 };
let written = 0;

/** The history room's name for a board: the shared board's, another team board's, or a copy board's own. Null when it has none. */
export function historyRoomName(board: string | null): string | null {
  if (board === null) return HISTORY_ROOM;
  if (isTeamBoard(board)) return besideBoard(HISTORY_ROOM, board);
  if (isChatBoard(board)) return chatPast(board);
  return board.startsWith(COPY_PREFIX) && board.length > COPY_PREFIX.length ? `${HISTORY_COPY_PREFIX}${board.slice(COPY_PREFIX.length)}` : null;
}

/** Takes what this device keeps of an own board's past, named versions too, once the board is deleted for good. A team's board is not ours to forget. */
export async function forgetPast(kv: { list(prefix?: string): Promise<string[]>; delete(key: string): Promise<unknown> } | undefined, board: string): Promise<void> {
  if (!kv || !board.startsWith(COPY_PREFIX)) return;
  for (const room of [historyRoomName(board), savedRoomName(board)]) if (room) for (const key of await kv.list(`collab/v1/p/${room}/`)) await kv.delete(key);
}

const HistoryMode = lateView("Earlier versions of the board", () => import("./HistoryMode").then((m) => m.HistoryMode), (p: HistoryModeProps) => p.onExit());

export interface BoardHistoryHost {
  collab: MiniCollab | undefined;
  /** The board's room, once open. */
  room: CanvasRoom | null;
  /** The copy board this view shows, or null for the shared board. */
  board: string | null;
  readOnly: boolean;
  /** The board as it is now: read on every use, never kept. */
  doc: () => Doc;
  /** The people on the board now. */
  peers: readonly { id: string; role: string }[];
  /** This session's id for new shapes and moments. */
  client: string;
  newId: () => ShapeId;
  /** Apply a history write as one undoable change only after the room confirms its operations. */
  commitConfirmed: (ops: DocOp[]) => Promise<EditConfirmation>;
  setSelection: (ids: ShapeId[]) => void;
  viewport: () => Viewport;
  zoom: { min: number; max: number };
  toast: (text: string) => void;
  say: (text: string) => void;
  /** Said where it is seen, with Undo, once a restore is on the board. Without it the words are only read out. */
  done?: (text: string, sub: string) => void;
  /** Under the moments, while its history is up. */
  foot?: (moment: MomentInfo) => ComponentChildren;
  /** For tests: the limits, the watch and the playback beat. */
  limits?: HistoryLimits;
  watchMs?: number;
  playMs?: number;
}

export interface BoardHistory {
  /** The history view is up: the host keeps the board's own editing out of the way. */
  open: boolean;
  /** Whether the current board is reviewing history, including before a show/close repaints. */
  isOpen(): boolean;
  show: () => void;
  /** Open it to give the board as it is now a name. */
  showNaming: () => void;
  /** Leave the history view (nothing in it is unsaved: it only looks). */
  close: () => void;
  /** The board can show its history now (it has a room and a name). */
  available: boolean;
  /** The view, when open. */
  overlay: ComponentChildren;
  /** The moments this device has read, or null while it has none; `reading`: they are on their way (a viewer's are read only while they look). */
  timeline: Timeline | null;
  reading: boolean;
}

const when = (at: number): string => new Date(at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
const explain = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** Ops as requests: in order, each within the request's op count and a modest size. */
export function requests(ops: CollabOp<Moment, never>[]): CollabOp<Moment, never>[][] {
  const out: CollabOp<Moment, never>[][] = [];
  let cur: CollabOp<Moment, never>[] = [], size = 0;
  for (const op of ops) {
    const cost = op.op === "set" ? momentBytes(op.value) : 64;
    if (cur.length && (cur.length >= COLLAB_LIMITS.opsPerRequest || size + cost > REQUEST_BYTES)) { out.push(cur); cur = []; size = 0; }
    cur.push(op); size += cost;
  }
  if (cur.length) out.push(cur);
  return out;
}
const send = async (room: HistoryRoom, ops: CollabOp<Moment, never>[]) => { for (const part of requests(ops)) await room.batch(part); };

/** Thin the room toward its limits, a step at a time, each read fresh from the room. Stops at the first refusal. */
export async function thin(room: HistoryRoom, limits: HistoryLimits, id: (n: number) => MomentId, now: () => number = Date.now): Promise<void> {
  for (let i = 0; i < THIN_STEPS; i++) {
    const step = thinStep(readTimeline(room.entries()), now(), limits, id);
    if (!step) return;
    if (step.kind === "drop") { await send(room, step.ids.map((d) => ({ op: "del", id: d }))); continue; }
    if (step.kind === "rebase") await send(room, step.carries.map((c) => ({ op: "set", id: c.id, value: c.value, ifSeq: 0 })));
    await room.update(step.id, step.value, { ifSeq: step.seq });
  }
}

/**
 * Write the board as it is now as a moment, when it differs from the newest one. "full" when the room has no place for
 * it even after thinning.
 */
export async function recordNow(
  room: HistoryRoom, doc: Doc, o: { by: readonly string[]; note?: MomentNote; client: string; limits: HistoryLimits; now?: () => number },
): Promise<"recorded" | "same" | "full"> {
  const now = o.now ?? Date.now;
  // Ids carry the time, the writer and a counter this session never reuses, so two written in the same millisecond differ.
  const id = (): MomentId => momentId(now(), `${o.client.replace(/[^0-9a-z]/gi, "").slice(-16)}x`, written++);
  const plan = () => recordEntries(readTimeline(room.entries()), doc, { at: now(), by: o.by, ...(o.note ? { note: o.note } : {}), id, limits: o.limits });
  let entries = plan();
  if (!entries.length) return "same";
  const fits = () => hasRoom(readTimeline(room.entries()), entries.reduce((sum, e) => sum + momentBytes(e.value), 0), entries.length, ROOM_CAPS);
  if (!fits()) {
    await thin(room, o.limits, id, now);
    entries = plan();
    if (!entries.length) return "same";
    if (!fits()) return "full";
  }
  await send(room, entries.map((e) => ({ op: "set", id: e.id, value: e.value, ifSeq: 0 })));
  // Someone else recorded this board at the same moment and the room took theirs first: ours comes off the timeline.
  // (A moment with a note is kept: it is there to be found by its note.)
  const t = readTimeline(room.entries()), mine = t.entries.get(entries[entries.length - 1]?.id ?? "");
  const twin = mine && !o.note ? twinOf(t, mine.id) : null;
  if (mine && twin) await room.update(mine.id, { ...mine.value, hidden: now() }, { ifSeq: mine.seq });
  await thin(room, o.limits, id, now);
  return twin ? "same" : "recorded";
}

export function useBoardHistory(host: BoardHistoryHost): BoardHistory {
  const [view, setView] = useState<{ board: CanvasRoom; naming?: true } | null>(null);
  const activeView = useRef<typeof view>(null);
  const open = view !== null && view.board === host.room;
  type CopyAttempt = { view: NonNullable<typeof view>; generation: number; pending: boolean };
  const [copyAttempt, setCopyAttempt] = useState<CopyAttempt | null>(null);
  const activeCopy = useRef<CopyAttempt | null>(null);
  type RestoreAttempt = { generation: number; status: "pending" | "unconfirmed" };
  const restoreAttempts = useRef(new WeakMap<CanvasRoom, RestoreAttempt>());
  const [, repaintRestore] = useState(0);
  const paintCopy = (attempt: CopyAttempt | null) => { activeCopy.current = attempt; setCopyAttempt(attempt); };
  useLayoutEffect(() => () => { activeView.current = null; }, []);
  const close = () => { activeView.current = null; setView(null); };
  const [room, setRoom] = useState<HistoryRoom | null>(null);
  const [problem, setProblem] = useState<{ text: string; retry: () => void } | null>(null);
  const [openAttempt, setOpenAttempt] = useState(0);
  const [full, setFull] = useState(false);
  const live = useRef(host);
  live.current = host;
  const limits = host.limits ?? (isChatBoard(host.board) ? CHAT_LIMITS : HISTORY_LIMITS);
  const name = historyRoomName(host.board);
  // An editor's history room is open with the board, to record into; a viewer's only while they look.
  const wanted = !!host.room && !!host.collab && name !== null && (open || !host.readOnly);

  useEffect(() => {
    setRoom(null); setProblem(null); setFull(false);
    const collab = live.current.collab;
    if (!wanted || !collab || name === null) return;
    let here = true, failed = false, opened: HistoryRoom | null = null;
    // `storedMoment`, not `validMoment`: the room must show what a newer build wrote, so that this one leaves it alone.
    collab.room<Moment, never>(name, { validate: storedMoment, presenceMs: 0, maxEntryBytes: HISTORY_ENTRY_MAX, ...(live.current.board && !isTeamBoard(live.current.board) ? { scope: "personal" as const } : {}) }).then(
      (r) => { if (here) { opened = r; setRoom(r); } else r.close(); },
      (e) => {
        if (!here) return;
        failed = true;
        setProblem({
          text: `This board's history could not be opened: ${explain(e)}`,
          retry: () => {
            if (!here || !failed || live.current.room !== host.room || live.current.collab !== collab ||
                historyRoomName(live.current.board) !== name) return;
            failed = false;
            setProblem(null);
            setOpenAttempt(attempt => attempt + 1);
          },
        });
      },
    );
    return () => { here = false; opened?.close(); };
  }, [wanted, host.collab, host.room, name, openAttempt]);

  const hs = useCollabRoom<Moment, never>(room);
  const timeline = useMemo(() => readTimeline(hs.entries), [hs.entries]);
  const loaded = !!room && hs.status !== "loading";

  // The named versions (savedVersions.ts): a room of their own, open only while somebody looks. Without it the timeline is
  // there all the same, and only the names are missing.
  const savedName = savedRoomName(host.board), wantSaved = open && !!host.collab && savedName !== null;
  const [savedRoom, setSavedRoom] = useState<HistoryRoom | null>(null);
  const [savedProblem, setSavedProblem] = useState<string | null>(null);
  const [savedAttempt, setSavedAttempt] = useState(0);
  useEffect(() => {
    setSavedRoom(null); setSavedProblem(null);
    const collab = live.current.collab;
    if (!wantSaved || !collab || savedName === null) return;
    let here = true, opened: HistoryRoom | null = null;
    collab.room<Moment, never>(savedName, { validate: storedMoment, presenceMs: 0, maxEntryBytes: HISTORY_ENTRY_MAX, ...(live.current.board && !isTeamBoard(live.current.board) ? { scope: "personal" as const } : {}) }).then(
      (r) => { if (here) { opened = r; setSavedRoom(r); } else r.close(); },
      (e) => { if (here) setSavedProblem(explain(e)); },
    );
    return () => { here = false; opened?.close(); };
  }, [wantSaved, host.collab, host.room, savedName, savedAttempt]);
  const ss = useCollabRoom<Moment, never>(savedRoom);
  const saved = useMemo(() => readTimeline(ss.entries), [ss.entries]);
  const savedLoaded = !!savedRoom && ss.status !== "loading";
  const shown = useMemo(() => withSaved(timeline, saved), [timeline, saved]);
  /** The timeline as the rooms hold it at this very moment: every write reads it afresh. */
  const shownNow = (r: HistoryRoom, settled = false): Timeline => {
    const entries = (x: HistoryRoom) => (settled ? x.entries().filter((e) => !e.pending && e.seq > 0) : x.entries());
    return withSaved(readTimeline(entries(r)), savedRoom ? readTimeline(entries(savedRoom)) : readTimeline([]));
  };

  // What has happened on the board since the newest moment: when it began, when it last moved, and who was seen at it.
  const pending = useRef<{ dirtySince: number | null; lastChange: number; names: Set<string> }>({ dirtySince: null, lastChange: 0, names: new Set() });
  // One recording or restore at a time, in the order asked for.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const inTurn = <R,>(job: () => Promise<R>): Promise<R> => {
    const next = queue.current.then(job, job);
    queue.current = next.catch(() => { /* the caller has it */ });
    return next;
  };

  const board = host.room;
  const boardGeneration = useRef(0);
  const reviewedGeneration = boardGeneration.current;
  const historyGeneration = useRef(0);
  const copyEpoch = historyGeneration.current;
  const restoreForBoard = () => {
    const attempt = board && restoreAttempts.current.get(board);
    return attempt?.generation === reviewedGeneration ? attempt.status : null;
  };
  const restoreReviewGeneration = useRef(0);
  const [restoreEpoch, setRestoreEpoch] = useState(0);
  const connectionAllowsRestore = () => !board || board.scope.kind === "personal" ||
    (board.status === "live" && room?.status === "live");
  useLayoutEffect(() => {
    if (!board || !room) return;
    const retireReview = () => setRestoreEpoch(++restoreReviewGeneration.current);
    // The history replica may be replaced independently, with the same room handle and moment IDs.
    const offReplica = room.subscribe("replaced", () => {
      historyGeneration.current++;
      retireReview();
    });
    if (board.scope.kind === "personal") return offReplica;
    // A live→offline→live change can happen before a paint; the reviewed connection still changed.
    const invalidateRestore = () => { if (!connectionAllowsRestore()) retireReview(); };
    const offBoard = board.subscribe("status", invalidateRestore), offHistory = room.subscribe("status", invalidateRestore);
    return () => { offReplica(); offBoard(); offHistory(); };
  }, [board, room]);

  const copyForView = (attempt: CopyAttempt | null) => attempt && attempt.generation === reviewedGeneration &&
    attempt.view.board === view?.board && (attempt.pending || attempt.view === view) ? attempt : null;
  useLayoutEffect(() => board?.subscribe("replaced", () => {
    // Replacement can keep the same room handle and identical shape IDs.
    boardGeneration.current++;
    restoreAttempts.current.delete(board);
    close();
  }), [board]);
  useEffect(() => {
    pending.current = { dirtySince: null, lastChange: 0, names: new Set() };
    if (!board) return;
    return board.subscribe("change", (e) => {
      if (!e.entries.length && !e.removed.length) return;
      const p = pending.current, now = Date.now();
      p.dirtySince ??= now;
      p.lastChange = now;
      const who = e.by?.name ?? (e.origin === "remote" ? undefined : board.scope.self?.name);
      if (who) p.names.add(who);
    });
  }, [board]);
  // Work nobody recorded (the last editors left before it was due) is found when the board is next opened.
  useEffect(() => {
    if (!loaded || !board || !room || room.readOnly || live.current.readOnly) return;
    const t = readTimeline(room.entries()), head = t.moments[t.moments.length - 1];
    const then = head ? t.docAt(head.id) ?? new Map() : new Map();
    const same = restoreOps(then, live.current.doc()).length === 0;
    if (!same && pending.current.dirtySince === null) { const now = Date.now(); pending.current.dirtySince = now; pending.current.lastChange = now; }
  }, [loaded, board, room]);

  /** Record now, in turn. What was pending is taken first and put back if the write fails. */
  const record = (r: HistoryRoom, note?: MomentNote, current?: () => boolean) => inTurn(async () => {
    if (current?.() === false) return;
    const h = live.current, p = pending.current, taken = { dirtySince: p.dirtySince, names: [...p.names] };
    p.dirtySince = null; p.names = new Set();
    try {
      const done = await recordNow(r, h.doc(), { by: taken.names, ...(note ? { note } : {}), client: h.client, limits });
      if (current?.() !== false) setFull(done === "full");
      return done;
    } catch (e) {
      p.dirtySince = Math.min(taken.dirtySince ?? Date.now(), p.dirtySince ?? Infinity);
      for (const n of taken.names) p.names.add(n);
      throw e;
    }
  });

  useEffect(() => {
    if (!loaded || !room || !board) return;
    let watching = true;
    const watch = () => {
      const h = live.current, p = pending.current;
      if (p.dirtySince === null || h.readOnly || room.readOnly || h.room !== board) return;
      const t = readTimeline(room.entries()), head = t.moments[t.moments.length - 1], now = Date.now();
      const self = board.scope.self?.id ?? "";
      const lead = leads(self, h.peers.filter((x) => !VIEW_ONLY.has(x.role)).map((x) => x.id));
      if (!recordDue({ dirtySince: p.dirtySince, lastChange: p.lastChange, lastMoment: head?.at ?? null }, lead ? now : now - limits.standbyMs, limits)) return;
      // A queued watch must not consume the pending changes of a later board or replica.
      const generation = boardGeneration.current, replica = historyGeneration.current;
      const current = () => watching && live.current.room === board && !live.current.readOnly && !room.readOnly &&
        room.status !== "closed" && room.status !== "access-removed" &&
        boardGeneration.current === generation && historyGeneration.current === replica;
      record(room, undefined, current).catch(() => { /* kept pending: the next watch tries again */ });
    };
    const timer = setInterval(watch, live.current.watchMs ?? WATCH_MS);
    return () => { watching = false; clearInterval(timer); };
  }, [loaded, room, board, limits]);

  const show = (naming?: true) => {
    const current = live.current.room;
    if (!current || activeView.current?.board === current) return;
    const next = { board: current, ...(naming ? { naming } : {}) };
    activeView.current = next;
    setView(next);
  };
  const showRef = useRef(show);
  showRef.current = show;
  useEffect(() => commands.register({
    id: "history.open", label: "Board history", keywords: ["versions", "playback", "restore", "time", "past", "rewind"],
    enabled: (ctx) => !ctx.presenting, run: () => showRef.current(),
  }), []);
  useEffect(() => commands.register({
    id: "history.name", label: "Save this version of the board…", keywords: ["name", "version", "snapshot", "keep", "milestone", "history", "backup"],
    enabled: (ctx) => !ctx.presenting && !ctx.readOnly, run: () => showRef.current(true),
  }), []);

  /** Another writer moved what this was written on: read it again, once. */
  const twice = async <R,>(job: () => Promise<R>): Promise<R> => { try { return await job(); } catch { return await job(); } };
  const canName = !!savedRoom && savedLoaded && !ss.readOnly && !host.readOnly;
  const savedId = (n: number): MomentId => { void n; return momentId(Date.now(), `${live.current.client.replace(/[^0-9a-z]/gi, "").slice(-16)}x`, written++); };
  const tidySaved = (r: HistoryRoom) => { void thin(r, SAVED_LIMITS, savedId).catch(() => { /* tidied the next time */ }); };
  /** Names a version, or the board as it is now (`id` null). Resolves to the version that carries the name, or null with the reason said. */
  const nameVersion = (id: MomentId | null, text: string): Promise<MomentId | null> => inTurn(async () => {
    const h = live.current, name = cleanName(text), target = savedRoom;
    if (!name || !target || !room || h.readOnly || target.readOnly) return null;
    try {
      const all = shownNow(room), known = id === null ? undefined : all.moments.find((m) => m.id === id);
      if (id !== null && !known) { h.toast("That version is no longer in the history."); return null; }
      if (known?.saved) {
        const at = known.saved;
        if (known.name !== name) await twice(async () => { const e = target.get(at); if (e) await target.update(at, { ...e.value, name }, { ifSeq: e.seq }); });
        return known.id;
      }
      let of = known, doc = known ? all.docAt(known.id) : h.doc();
      if (id === null) {
        // The board as it is now goes on the timeline first, so its name sits on a moment of the history like any other.
        const p = pending.current, names = [...p.names];
        const done = room.readOnly ? "full" : await recordNow(room, h.doc(), { by: names, client: h.client, limits }).catch(() => "full" as const);
        doc = h.doc();
        const head = readTimeline(room.entries()).moments.at(-1), then = head && readTimeline(room.entries()).docAt(head.id);
        if (done !== "full" && head && then && restoreOps(then, doc).length === 0) {
          of = head;
          if (done === "recorded") { p.dirtySince = null; p.names = new Set(); }
          const taken = shownNow(room).moments.find((m) => m.id === head.id);
          if (taken?.saved) { h.toast(`This version already has a name: “${taken.name}”.`); return taken.id; }
        }
      }
      if (!doc) { h.toast("That version is no longer in the history."); return null; }
      const kept = readTimeline(target.entries());
      if (kept.moments.length >= MAX_SAVED) { h.toast(`This board keeps ${MAX_SAVED} named versions. Take the name off one first.`); return null; }
      const me = h.room?.scope.self?.name ?? "", now = Date.now();
      const entries = savedEntries(kept, doc, { name, at: of?.at ?? now, by: of?.by ?? (me ? [me] : []), ...(of ? { of: of.id } : {}), saved: { by: me, at: now }, id: savedId });
      if (!hasRoom(kept, savedCost(entries), entries.length, ROOM_CAPS)) { h.toast("There is no room for another named version. Take the name off one first."); return null; }
      await send(target, entries.map((e) => ({ op: "set", id: e.id, value: e.value, ifSeq: 0 })));
      tidySaved(target);
      h.say(`Version saved as ${name}.`);
      return of?.id ?? entries[entries.length - 1]?.id ?? null;
    } catch (e) { h.toast(`The version could not be named: ${explain(e)}`); return null; }
  });
  /** Takes a name off, or puts it back while its version is still kept. */
  const setNamed = (entry: MomentId, on: boolean): Promise<boolean> => inTurn(async () => {
    const target = savedRoom;
    if (!target || target.readOnly || live.current.readOnly) return false;
    try {
      return await twice(async () => {
        const e = target.get(entry);
        if (!e) { live.current.toast("That version is no longer kept."); return false; }
        const { hidden: _hidden, ...value } = e.value;
        await target.update(entry, on ? value : { ...value, hidden: Date.now() }, { ifSeq: e.seq });
        return true;
      });
    } catch (e) { live.current.toast(`The name could not be changed: ${explain(e)}`); return false; }
  });

  /** The whole version, or with `ids` only those items of it, each where it was. */
  const restore = async (id: MomentId, ids?: readonly ShapeId[]) => {
    const sameView = () => !!view && activeView.current === view && !!board && live.current.room === board && !live.current.readOnly &&
      !board.readOnly && !!room && !room.readOnly && boardGeneration.current === reviewedGeneration;
    const current = () => sameView() && connectionAllowsRestore() && restoreReviewGeneration.current === restoreEpoch;
    if (!board || !room || !current() || copyForView(activeCopy.current) || restoreForBoard()) return;
    const h = live.current;
    const target = shownNow(room).docAt(id);
    if (!target) { h.toast("That version is no longer in the history."); return; }
    // The board as it is now goes into history first. Don't restore over edits that arrive while saving that moment.
    const before = h.doc();
    try { await record(room, "before-restore", current); }
    catch (e) {
      if (current()) h.toast(`Nothing was restored: the board as it is now could not be kept first (${explain(e)}).`);
      return;
    }
    if (!current() || copyForView(activeCopy.current) || restoreForBoard()) return;
    const now = h.doc();
    if (restoreOps(before, now).length) {
      h.toast("Nothing was restored: the board changed while saving its current state. Review it before restoring again.");
      return;
    }
    const some = ids && differs(now, target, ids), ops = some ? putBackOps(now, target, some) : restoreOps(now, target);
    if (!ops.length) { if (ids) h.toast("Those items are already as they were."); else close(); return; }
    // The SDK can return from a queued write before Portal has accepted it. Confirm the entire recoverable snapshot,
    // including any parts it depends on, before replacing the live board.
    const confirmed = readTimeline(room.entries().filter(entry => !entry.pending && entry.seq > 0));
    const head = confirmed.moments[confirmed.moments.length - 1];
    const recovery = head && confirmed.docAt(head.id);
    if (!recovery || restoreOps(recovery, now).length) {
      h.toast("Nothing was restored: Mini could not confirm a backup of the current board. Check Board history before trying again.");
      return;
    }
    // Retention can retire a reviewed moment while the backup is in flight, without replacing the room.
    // A hidden chain base may still reconstruct: require the actual moment and the exact reviewed board it represented.
    const settled = shownNow(room, true), reviewed = settled.moments.some(moment => moment.id === id) ? settled.docAt(id) : null;
    if (!reviewed || restoreOps(target, reviewed).length) {
      h.toast("Nothing was restored: the reviewed version changed or is no longer available.");
      return;
    }
    // Only a dispatched restore survives closing this History view. A backup in flight still cancels on Close.
    const attempt: RestoreAttempt = { generation: reviewedGeneration, status: "pending" };
    restoreAttempts.current.set(board, attempt);
    repaintRestore(n => n + 1);
    let restored: EditConfirmation = "unconfirmed";
    try { restored = await h.commitConfirmed(ops); } catch { /* A missing receipt must not enable a second restore. */ }
    if (restoreAttempts.current.get(board) !== attempt) return;
    if (restored === "waiting") restored = "unconfirmed"; // Not what the others have yet, so not a board that is restored.
    if (restored === "unconfirmed") attempt.status = "unconfirmed";
    else restoreAttempts.current.delete(board);
    repaintRestore(n => n + 1);
    if (!sameView()) return;
    if (restored === "not-started") { h.toast(some ? "Those items could not be put back." : "The board could not be restored."); return; }
    if (restored === "unconfirmed") {
      h.toast("Mini could not confirm the whole restore. Changes may still sync. Check the board before trying again.");
      return;
    }
    const after = h.doc();
    h.setSelection(some ? some.filter((x) => after.has(x)) : []);
    close();
    const what = some ? `Put back ${some.length === 1 ? "1 item" : `${some.length} items`}` : "Board restored";
    const from = settled.moments.find((m) => m.id === id);
    h.done?.(what, from ? `As in ${from.name ? `“${from.name}”` : `the version of ${when(from.at)}`}` : "");
    h.say(`${what}. Undo takes it back.`);
  };
  const copy = async (id: MomentId, ids: readonly ShapeId[]) => {
    const h = live.current;
    if (!room || !view || activeView.current !== view || h.room !== view.board ||
        h.readOnly || view.board.readOnly || room.readOnly || boardGeneration.current !== reviewedGeneration || historyGeneration.current !== copyEpoch ||
        copyForView(activeCopy.current) || restoreForBoard()) return;
    const past = visibleMomentDoc(shownNow(room), id);
    if (!past) { h.toast("That version is no longer in the history."); return; }
    const now = h.doc(), made = copyOps(now, past, ids, h.newId);
    if (!made.ops.length) return;
    if (now.size + made.ops.length > ROOM_MAX) { h.toast(`This board holds ${ROOM_MAX} shapes and connectors: there is no room for ${made.ops.length} more.`); return; }
    const attempt = { view, generation: reviewedGeneration, pending: true };
    paintCopy(attempt);
    let copied: EditConfirmation = "unconfirmed";
    try { copied = await h.commitConfirmed(made.ops); } catch { /* No receipt: do not offer a repeat in this review. */ }
    if (activeCopy.current !== attempt) return;
    paintCopy(copied === "unconfirmed" ? { ...attempt, pending: false } : null);
    if (activeView.current !== view || live.current.room !== view.board || boardGeneration.current !== reviewedGeneration ||
        historyGeneration.current !== copyEpoch) return;
    if (copied === "not-started") { h.toast("The shapes could not be copied to the board."); return; }
    if (!isKept(copied)) return;
    h.setSelection(made.ids);
    close();
    h.say(`${made.ops.length === 1 ? "1 shape" : `${made.ops.length} shapes`} copied to the board.${copied === "waiting" ? ` ${SENT_LATER}` : ""}`);
  };

  const copyStatus = copyForView(copyAttempt);
  const overlay = open && (
    <HistoryMode timeline={shown} state={problem || name === null ? "problem" : loaded ? "ready" : "loading"} problem={problem?.text} offline={hs.status === "offline"} onRetry={problem?.retry} live={host.doc()} readOnly={host.readOnly || !room || hs.readOnly}
      paused={full} viewport={host.viewport()} zoom={host.zoom} {...(host.playMs !== undefined ? { playMs: host.playMs } : {})}
      restoreBlocked={!connectionAllowsRestore()} restoreStatus={restoreForBoard()} restoreEpoch={restoreEpoch} onRestore={restore} onCopy={copy} copyEpoch={copyEpoch}
      names={{ state: savedProblem ? "problem" : savedLoaded ? "ready" : "loading", can: canName, ...(savedProblem ? { problem: savedProblem, retry: () => setSavedAttempt((n) => n + 1) } : {}) }} naming={!!view?.naming} onName={nameVersion} onNamed={setNamed}
      {...(host.foot ? { foot: host.foot } : {})} copyStatus={copyStatus ? copyStatus.pending ? "pending" : "unconfirmed" : null} onExit={close} />
  );
  return { open, isOpen: () => activeView.current !== null && activeView.current.board === live.current.room,
    show: () => show(), showNaming: () => show(true), close, available: !!host.room && name !== null, overlay, timeline: loaded ? timeline : null, reading: wanted && !loaded && !problem };
}
