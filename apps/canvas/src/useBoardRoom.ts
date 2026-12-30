// The board's room: opening it (again whenever the scope or the board changes), reading it into
// the layout, writing a change as room ops, the one-time move onto frame-relative coordinates,
// and the cap on how many entries a room holds. What happens to a change once it is heard (the
// subscription) stays in App, which owns the selection and the editor it has to keep consistent.
import { CollabConflictError, mini, type MiniCollab } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import { CHAT_BOARD_TITLE, isChatBoard } from "./chatBoard";
import { CANVAS_ROOM, ROOM_MAX, conversion, fullMessage, readRoom, roomOps, type CanvasRoom, type Coords } from "./collab";
import { emptyHistory, isAgentShape, validShape, type DocOp, type History, type Shape, type ShapeId } from "./model";
import { Layout } from "./spatial";
import { isTeamBoard } from "./teamBoards";
import type { Mode } from "./tools";
import { unraf } from "./useDrawLoop";

/** What the hook needs from the app. Refs are shared with it; setters are the app's own state. */
export interface BoardRoomHost {
  /** The board to open: a copy or a chat's (a personal room on this device), a team board (teamBoards.ts), or null for the shared canvas. */
  copyBoard: string | null;
  /** Waited for before a board opens: a chat's board may be open off screen in this view (chatBoards.ts). */
  makeWay?: (board: string | null) => Promise<void>;
  collabApi: () => MiniCollab | undefined;
  explain: (e: unknown) => string;
  store: { current: Layout };
  mode: { current: Mode };
  selRef: { current: ShapeId[] };
  history: { current: History };
  gesture: { current: boolean };
  frameReq: { current: number };
  setRoom(r: CanvasRoom | null): void;
  setRoomBoard(b: string | null | undefined): void;
  setError(e: string | null): void;
  setSelectionState(ids: ShapeId[]): void;
  setEditing(id: ShapeId | null): void;
  setToast(t: string | null): void;
  /** End the outgoing presentation without restoring that board's view on its successor. */
  retirePresentation(): void;
  invalidate(): void;
  /** The team board asked for is not where this view is: in a personal place (`personal`), or the view moved elsewhere. */
  leaveTeamBoard(personal: boolean): void;
}

export interface BoardRoomApi {
  retryOpen?: () => void;
  roomRef: { current: CanvasRoom | null };
  /** Whether the room still holds entries in canvas coordinates, so a change must be re-read whole. */
  legacy: { current: boolean };
  /** Ids this client is converting right now: their echoes are not a teammate's edits. */
  converting: { current: Set<string> };
  historyLen: { undo: number; redo: number };
  syncHistory(): void;
  /** `restore`: the ops may bring shapes back under ids that were deleted (board history), as an undo does. */
  write(before: ReadonlyMap<ShapeId, Shape>, after: ReadonlyMap<ShapeId, Shape>, ops: DocOp[], restore?: boolean): void;
  /** The room's entries, every x, y in its parent frame's space whatever coordinates it was written in. */
  reread(r: CanvasRoom): Map<ShapeId, Shape>;
  /** A writer brings a room the first Canvas wrote onto frame-relative coordinates, once (collab.ts `conversion`). */
  convert(r: CanvasRoom): void;
  /**
   * Whether a change may be written: one that adds entries must leave the room within its cap. The portal refuses a
   * request that does not, whole, so the app refuses first (paste, duplicate, an inserted diagram, an undo that brings
   * shapes back) and writes none of it. A change that adds nothing always goes, even in a room a teammate overfilled.
   */
  roomFor(before: ReadonlyMap<ShapeId, Shape>, after: ReadonlyMap<ShapeId, Shape>): boolean;
}

export function useBoardRoom(host: BoardRoomHost): BoardRoomApi {
  const [historyLen, setHistoryLen] = useState({ undo: 0, redo: 0 });
  const roomRef = useRef<CanvasRoom | null>(null);
  const legacy = useRef(false);
  const converting = useRef(new Set<string>());
  const openGen = useRef(0);
  const [canRetry, setCanRetry] = useState(false);
  const retryOpen = useRef<() => void>();
  // The open effect outlives the render it started in (a scope change reopens much later): it reads the host of the latest render.
  const hostRef = useRef(host);
  hostRef.current = host;

  const write = (before: ReadonlyMap<ShapeId, Shape>, after: ReadonlyMap<ShapeId, Shape>, ops: DocOp[], restore = false) => {
    const r = roomRef.current, generation = openGen.current;
    if (!r || !ops.length) return;
    r.batch(roomOps(before, after, ops.map((o) => o.id), r)).catch(e => {
      if (generation === openGen.current && roomRef.current === r && !(e instanceof CollabConflictError)) {
        hostRef.current.setToast(hostRef.current.explain(e));
      }
    });
  };
  const reread = (r: CanvasRoom) => {
    const v = readRoom(r);
    legacy.current = !v.coords || v.stale.size > 0;
    return v.doc;
  };
  const convert = (r: CanvasRoom) => {
    if (r.readOnly) return;
    const ops = conversion(r), ids = ops.flatMap((o) => (o.op === "set" ? [o.id] : []));
    if (!ops.length) return;
    for (const id of ids) converting.current.add(id);
    r.batch(ops).catch(() => { /* kept stale: the next writer to open converts it */ }).finally(() => { for (const id of ids) converting.current.delete(id); });
  };
  const syncHistory = () => setHistoryLen({ undo: hostRef.current.history.current.undo.length, redo: hostRef.current.history.current.redo.length });
  const roomFor = (before: ReadonlyMap<ShapeId, Shape>, after: ReadonlyMap<ShapeId, Shape>): boolean => {
    if (after.size <= before.size || after.size <= ROOM_MAX) return true;
    hostRef.current.setToast(fullMessage());
    return false;
  };

  const copyBoard = host.copyBoard;
  // A new scope key is another room, and so is another board (a link to one, navigation.tsx): open it again (the old one closes itself).
  useEffect(() => {
    const c = hostRef.current.collabApi();
    let opened: { key: string; person?: string } | undefined;
    let failedOpen = false;
    // A team board is a room of the place it was asked for in. Anywhere else the same name would be another, empty room.
    const teamBoard = isTeamBoard(copyBoard), onDevice = copyBoard !== null && !teamBoard;
    const home = teamBoard ? c?.scope().key : undefined;
    const open = async () => {
      // Nothing is open while this runs (the old room is retired at once below), so a scope change heard
      // before it finishes must open again: it may name the scope the old room had, which no longer says anything.
      opened = undefined;
      failedOpen = false;
      setCanRetry(false);
      const gen = ++openGen.current;
      const h = hostRef.current;
      if (!c) { h.setError("This version of Mini cannot open a shared board. Update Mini and try again."); return; }
      h.setError(null);
      if (teamBoard && (c.scope().kind === "personal" || c.scope().key !== home)) { h.leaveTeamBoard(c.scope().kind === "personal" && c.scope().key === home); return; }
      const old = roomRef.current;
      // Withdraw the outgoing presentation while its presence callbacks still use the old room.
      if (old) h.retirePresentation();
      roomRef.current = null;
      old?.close();
      h.setRoom(null);
      h.setRoomBoard(undefined);
      h.store.current = new Layout();
      h.history.current = emptyHistory(); syncHistory();
      h.mode.current = { kind: "idle" }; h.gesture.current = false;
      h.selRef.current = []; h.setSelectionState([]); h.setEditing(null);
      h.invalidate();
      try {
        if (h.makeWay && copyBoard) { await h.makeWay(copyBoard); if (gen !== openGen.current) return; }
        // A copy board is the person's own room on this device, whatever scope the pane is in. A team board is a room there.
        const r = await c.room<Shape, Coords>(copyBoard ?? CANVAS_ROOM, { validate: validShape, workerWrites: isAgentShape, ...(onDevice ? { scope: "personal" } : {}) });
        if (gen !== openGen.current) { r.close(); return; }
        roomRef.current = r;
        const s0 = onDevice ? c.scope() : r.scope;
        opened = { key: s0.key, person: s0.self?.id };
        // Before reading: the conversion shows at once, and nothing listens yet to hear it.
        convert(r);
        h.store.current = new Layout(reread(r));
        h.setError(null);
        h.setRoom(r); h.setRoomBoard(copyBoard);
        try { mini.ui.setTitle("Canvas", isChatBoard(copyBoard) ? CHAT_BOARD_TITLE : onDevice ? "A copy on this device" : r.scope.label.project ?? r.scope.label.workspace); } catch { /* a host without titles */ }
        h.invalidate();
      } catch (e) {
        if (gen === openGen.current) { failedOpen = true; setCanRetry(true); h.setError(h.explain(e)); }
      }
    };
    const retry = () => { if (failedOpen) void open(); };
    retryOpen.current = retry;
    void open();
    // A board that did not open while Mini was away opens by itself once it is back.
    let offBack: (() => void) | undefined;
    try { offBack = mini.onResync?.(retry); } catch { /* a host without events */ }
    // Another role is no other room: the room follows it by itself (its `access` event), and what is being typed stays open.
    const off = c?.onScope((s) => {
      if (!opened || roomRef.current?.status === "closed" || s.key !== opened.key || s.self?.id !== opened.person) void open();
    });
    return () => { failedOpen = false; retryOpen.current = undefined; off?.(); offBack?.(); openGen.current++; roomRef.current?.close(); roomRef.current = null;
      // A cancelled frame must not stay booked: the draw loop asks for a new one only when none is pending.
      const req = hostRef.current.frameReq;
      if (req.current) { unraf(req.current); req.current = 0; }
    };
  }, [copyBoard]);

  return { retryOpen: canRetry ? retryOpen.current : undefined, roomRef, legacy, converting, historyLen, syncHistory, write, reread, convert, roomFor };
}
