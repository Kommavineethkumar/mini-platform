// The team's board as one of its shared items (CONTRACT § 5, "Shared items"): Mini shows teammates who has the board open, takes
// them there and can keep it on the team shelf. Mini's own discussion is off for it, and with it the hand-over, which is a message
// there: Canvas has a Chat for the board as a whole, and one board has one place to talk.
//
// The key is the board's room: "canvas" for the first board of a workspace or project, `canvas.team.<id>` for its others
// (teamBoards.ts). A person's own boards, copies and a chat's board are rooms on this device: they are never named.
import { useEffect, useRef } from "preact/hooks";
import { mini, type MiniShared, type SharedItem, type ShownItem } from "@mini/sdk";
import { mineId, mineKey } from "@mini/sdk/linked";
import { isOwnBoard } from "./boards";
import { isChatBoard } from "./chatBoard";
import { CANVAS_ROOM, type CanvasRoom } from "./collab";
import type { DocOp } from "./model";
import { followMoved } from "./move/away";
import { TEAM_BOARD_ELSEWHERE, isTeamBoard } from "./teamBoards";
import { BOARD_LABEL } from "./widgets";

/** What Canvas says for a teammate's board it does not have. */
export const SHARED_BOARD_GONE = "That board is not shared here any more. The board you had open is unchanged.";
/** The same for one of their own. */
export const OWN_BOARD_GONE = "That board is not there any more. The board you had open is unchanged.";
/** The same key on a canvas that is this person's alone. */
export const SHARED_BOARD_ELSEWHERE = TEAM_BOARD_ELSEWHERE;

/** `mini.shared`, when this Mini has it (a test may not). */
const sharedApi = (): MiniShared | undefined => { try { return (mini as { shared?: MiniShared }).shared; } catch { return undefined; } };

/**
 * The board to name, or null. `board`: the board on screen by its room, null for the first shared one, undefined while none is
 * open. `title`: what a team board is called on the team's list; without one (taken off it, not read yet) it is not named.
 */
export function sharedBoardOf(room: Pick<CanvasRoom, "name" | "scope" | "status"> | null, board: string | null | undefined, title?: string | null): ShownItem | null {
  if (!room || board === undefined || (board !== null && !isTeamBoard(board)) || room.name !== (board ?? CANVAS_ROOM) || room.scope.kind === "personal" || room.status === "closed" || room.status === "access-removed") return null;
  if (board !== null) return title ? { key: board, title, discussion: false } : null;
  const where = (room.scope.kind === "project" && room.scope.label.project) || room.scope.label.workspace;
  return { key: CANVAS_ROOM, title: `${where} board`, discussion: false };
}

/**
 * The board to link to items of other apps (linkedBoards.ts): the team's as it is named above, or one of this person's own. A chat's
 * board is neither. `home`: this is a personal workspace, whose first board is the person's own.
 */
export function linkableBoardOf(room: Parameters<typeof sharedBoardOf>[0], board: string | null | undefined, title: string | null | undefined, home: boolean): SharedItem | null {
  const shared = sharedBoardOf(room, board, title);
  if (shared) return { key: shared.key, title: shared.title };
  if (room?.scope.kind !== "personal" || board === undefined || room.name !== (board ?? CANVAS_ROOM) || room.status === "closed") return null;
  if (board === null) return home ? { key: mineKey(CANVAS_ROOM), title: BOARD_LABEL.personal } : null;
  return title && isOwnBoard(board) && !isChatBoard(board) ? { key: mineKey(board), title } : null;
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

/** Something was said of the board on screen that is no edit of it (FrameState.tsx): what, after the person's name. */
export const frameDid = (words: string): void => { sharedApi()?.did?.(words); };

export function useSharedBoard(o: {
  room: CanvasRoom | null; board: string | null | undefined; title?: string | null;
  /** Is the canvas this view works in shared with a team? */
  team: () => boolean;
  /** Go to a board of the team's as a link to it does (navigation.tsx): null is the first one. */
  openShared: (board: string | null) => void; toast: (words: string) => void;
  /** Is this a personal workspace? */
  home: boolean;
  /** Go to a board of this person's own, or hear that it is not on their list. Null is the first one, of a personal workspace. */
  openMine: (board: string | null, missing: () => void) => void;
}): void {
  const item = sharedBoardOf(o.room, o.board, o.title);
  const key = item?.key, title = item?.title;
  // Another board: what was said of the last one does not hold back the first words about this one.
  useEffect(() => { last = { words: "", at: 0 }; }, [key]);
  useEffect(() => { sharedApi()?.show(key && title ? { key, title, discussion: false } : null); }, [key, title]);
  const links = linkableBoardOf(o.room, o.board, o.title, o.home), linkKey = links?.key, linkTitle = links?.title;
  useEffect(() => { sharedApi()?.linkable?.(linkKey && linkTitle ? { key: linkKey, title: linkTitle } : null); }, [linkKey, linkTitle]);
  useEffect(() => () => sharedApi()?.linkable?.(null), []);
  const now = useRef(o); now.current = o;
  useEffect(() => sharedApi()?.onOpen((k) => {
    const h = now.current, own = mineId(k);
    if (own !== null) {
      const missing = () => h.toast(OWN_BOARD_GONE);
      const away = () => void followMoved(own).then((went) => { if (!went) missing(); });
      if (own === CANVAS_ROOM ? !h.home || h.team() : isChatBoard(own)) missing();
      else h.openMine(own === CANVAS_ROOM ? null : own, away);
    } else if (k !== CANVAS_ROOM && !isTeamBoard(k)) h.toast(SHARED_BOARD_GONE);
    else if (!h.team()) h.toast(SHARED_BOARD_ELSEWHERE);
    else h.openShared(isTeamBoard(k) ? k : null);
  }), []);
}
