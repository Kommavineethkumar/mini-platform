// The team's board as one of its shared items (CONTRACT § 5, "Shared items"): Mini shows teammates who has the board open, takes
// them there and can keep it on the team shelf. Mini's own discussion is off for it, and with it the hand-over, which is a message
// there: Canvas has a Chat for the board as a whole, and one board has one place to talk.
//
// A workspace or project has one shared board, the room "canvas", so that is the key. A person's own boards, copies and a chat's
// board are rooms on this device: they are never named.
import { useEffect, useRef } from "preact/hooks";
import { mini, type MiniShared, type ShownItem } from "@mini/sdk";
import { CANVAS_ROOM, type CanvasRoom } from "./collab";
import type { DocOp } from "./model";

/** What Canvas says for a teammate's board it does not have. */
export const SHARED_BOARD_GONE = "That board is not shared here any more. The board you had open is unchanged.";
/** The same key on a canvas that is this person's alone. */
export const SHARED_BOARD_ELSEWHERE = "That board is in a shared workspace. Switch to that workspace, then open it again.";

/** `mini.shared`, when this Mini has it (a test may not). */
const sharedApi = (): MiniShared | undefined => { try { return (mini as { shared?: MiniShared }).shared; } catch { return undefined; } };

/** The board to name, or null. `board`: the person's own board on screen, null for the shared one, undefined while none is open. */
export function sharedBoardOf(room: Pick<CanvasRoom, "name" | "scope" | "status"> | null, board: string | null | undefined): ShownItem | null {
  if (!room || board !== null || room.name !== CANVAS_ROOM || room.scope.kind === "personal" || room.status === "closed" || room.status === "access-removed") return null;
  const where = (room.scope.kind === "project" && room.scope.label.project) || room.scope.label.workspace;
  return { key: CANVAS_ROOM, title: `${where} board`, discussion: false };
}

/** What an edit did, for the team's "What changed" list, after the person's name. Never what a shape says. */
export function editWords(ops: readonly DocOp[]): string {
  if (ops.some((o) => o.op === "create")) return "added to the board";
  return ops.length > 0 && ops.every((o) => o.op === "delete") ? "removed things from the board" : "changed the board";
}

/** A drag is written many times a second, and Mini puts calls this close together into one line anyway. */
const SAME_MS = 2000;
let last = { words: "", at: 0 };
/** This person changed the board on screen by hand and it is saved. Nothing is sent for a board that is not the team's. */
export function boardDid(ops: readonly DocOp[]): void {
  const words = editWords(ops), at = Date.now();
  if (words === last.words && at - last.at < SAME_MS) return;
  last = { words, at };
  sharedApi()?.did?.(words);
}

export function useSharedBoard(o: {
  room: CanvasRoom | null; board: string | null | undefined;
  /** Is the canvas this view works in shared with a team? */
  team: () => boolean;
  /** Go to the shared board as a link to it does (navigation.tsx). */
  openShared: () => void; toast: (words: string) => void;
}): void {
  const item = sharedBoardOf(o.room, o.board);
  const key = item?.key, title = item?.title;
  useEffect(() => { sharedApi()?.show(key && title ? { key, title, discussion: false } : null); }, [key, title]);
  const now = useRef(o); now.current = o;
  useEffect(() => sharedApi()?.onOpen((k) => {
    const h = now.current;
    if (k !== CANVAS_ROOM) h.toast(SHARED_BOARD_GONE);
    else if (!h.team()) h.toast(SHARED_BOARD_ELSEWHERE);
    else h.openShared();
  }), []);
}
