// Edit history: the one way a change reaches the board (`commit`), and undo/redo over it (`travel`).
// Every change goes through `transact`, so it is undoable and is written as the room ops of its diff.
import { useRef } from "preact/hooks";
import type { CanvasRoom } from "./collab";
import { record, stepHistory, transact, type DocOp, type History, type ShapeId } from "./model";
import type { Layout } from "./spatial";
import type { Mode } from "./tools";
import type { BoardRoomApi } from "./useBoardRoom";

export interface EditHistoryHost {
  roomRef: { current: CanvasRoom | null };
  store: { current: Layout };
  mode: { current: Mode };
  selRef: { current: ShapeId[] };
  history: { current: History };
  write: BoardRoomApi["write"];
  roomFor: BoardRoomApi["roomFor"];
  syncHistory(): void;
  setSelection(ids: ShapeId[]): void;
}

export interface EditHistoryApi {
  /**
   * Apply `ops` as one undo step (`extend`: fold into the last step). False when nothing was written.
   * `restore`: the ops may bring shapes back under ids that were deleted (board history), as an undo does.
   */
  commit(ops: DocOp[], extend?: boolean, restore?: boolean): boolean;
  /** One step back or forward; stands still while a gesture is in flight. */
  travel(dir: "undo" | "redo"): void;
}

export function useEditHistory(host: EditHistoryHost): EditHistoryApi {
  // The latest host: a handler kept from an earlier render still acts on today's room.
  const hostRef = useRef(host);
  hostRef.current = host;

  const commit = (ops: DocOp[], extend = false, restore = false): boolean => {
    const { roomRef, store, history, roomFor, write, syncHistory } = hostRef.current;
    const r = roomRef.current;
    if (!r || r.readOnly || !ops.length) return false;
    const before = store.current.doc;
    const t = transact(before, ops);
    if (!t.applied.length || !roomFor(before, t.doc)) return false;
    history.current = record(history.current, t.inverse, extend);
    write(before, t.doc, t.applied, restore);
    syncHistory();
    return true;
  };

  const travel = (dir: "undo" | "redo") => {
    const { roomRef, store, mode, selRef, history, roomFor, write, syncHistory, setSelection } = hostRef.current;
    const r = roomRef.current;
    if (!r || r.readOnly || mode.current.kind !== "idle") return;
    const before = store.current.doc;
    const s = stepHistory(history.current, before, dir);
    if (!s || (s.applied.length && !roomFor(before, s.doc))) return;
    history.current = s.history;
    // A teammate may already have deleted the target. Retire the history step without publishing selection or edits.
    if (s.applied.length) {
      write(before, s.doc, s.applied, true);
      setSelection(selRef.current.filter((id) => s.doc.has(id)));
    }
    syncHistory();
  };

  return { commit, travel };
}
