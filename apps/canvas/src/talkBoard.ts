// The talk finds its board everywhere (Trail, Labs: Canvas `labsTrail`, no switch of its own; docs/design/trail.md "The talk finds
// its board everywhere"). A frame talked over in Creative carries the talk's key on the board (The talk travels with the board,
// talkAgain.ts), and Creative's list of sessions carries the same key beside the talk's session. Creative's "Where this session is"
// shows the frame a talk is about from the session's Trail path, which is kept per device; on another device the path is empty, so
// Creative asks Canvas over `work.feedback.canvas` 1.9 (`talk-board`, @mini/sdk workFeedback.ts) with the key alone, and Canvas
// answers which board it can read here holds a frame carrying that key:
//
// - the shared board of the current workspace or project, as `talk-key` and `boards` read it: the board open here, or its room
//   opened just to read, with presence off (boardRead.ts), so nobody is shown on the board. A frame carrying the key is the answer.
// - else this device's own record of the talks it sent (`mini.canvas.talks.v1`), for a board Creative can open from here (the
//   shared board, or a copy of it on this device in this workspace): the board's key wins, so a frame there that carries another
//   key, or is gone from a board read here, is no answer; a board not read here is taken as still holding it, as `boards` does.
//
// The answer is the board's name in words (the workspace's or project's name for its shared board, "Copy of the board" for a copy)
// and Canvas's own way back to the frame (`go`, and `board` for a copy), which Creative reads again by its own rule. Nothing else
// leaves: no frame's name or contents, card words, people or ids beyond the way back. Pure, but for `readTalkBoard`.
import type { WorkTalkBoardShown } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import { isBox, type Doc, type ShapeId } from "./model";
import { boardsHere, COPY_NAME, type BoardsHere } from "./sessionBoards";
import { frameTalkKey, type TalkRecord } from "./talkAgain";
import { checkBack } from "./trail";

const KEY = /^[A-Za-z0-9]{16}$/;

export interface TalkBoardInput {
  key: string;
  here: BoardsHere;
  /** The shared board's shapes (open here, or read just for this); null when it cannot be read. */
  shared: Doc | null;
  /** A copy board open here: its key in Trail's book (`<personal scope>|canvas.copy.…`) and its shapes. */
  copy?: { board: string; doc: Doc } | null;
  /** This device's record of the talks it sent (talkAgain.ts `readTalks`), the newest last. */
  talks: readonly TalkRecord[];
}

/** The frame on `doc` that carries the talk `key`, the lowest id when (against the rules) more than one does; null for none. */
export function frameWithTalk(doc: Doc, key: string): ShapeId | null {
  let found: ShapeId | null = null;
  for (const [id, s] of doc) if (frameTalkKey(s) === key && (found === null || id < found)) found = id;
  return found;
}

/** A frame a device record names, as `doc` has it now: still there as a frame, carrying this key or none (the board's key wins). */
const stillHolds = (doc: Doc, frame: string, key: string): boolean => {
  const s = doc.get(frame as ShapeId);
  if (!isBox(s) || s.kind !== "frame") return false;
  const on = frameTalkKey(s);
  return on === null || on === key;
};

/** The board here that holds the frame the talk `key` is about, as `talk-board` answers it; null when none does. */
export function talkBoard(i: TalkBoardInput): WorkTalkBoardShown | null {
  if (!KEY.test(i.key)) return null;
  const shown = (name: string, frame: string, copy?: string): WorkTalkBoardShown | null => {
    const back = checkBack("canvas", { go: frame, ...(copy ? { board: copy } : {}) });
    return back ? { name, back } : null;
  };
  // The shared board, as everyone sees it: a frame there carrying the key is the talk's frame.
  const onBoard = i.shared ? frameWithTalk(i.shared, i.key) : null;
  if (onBoard) return shown(i.here.name, onBoard);
  // This device's record, newest first, for a board Creative can open from here.
  for (let n = i.talks.length - 1; n >= 0; n--) {
    const r = i.talks[n];
    if (!r || r.key !== i.key) continue;
    if (r.board === i.here.shared) {
      if (i.shared && !stillHolds(i.shared, r.frame, i.key)) continue;
      const out = shown(i.here.name, r.frame);
      if (out) return out;
    } else if (r.board.startsWith(i.here.copies)) {
      if (i.copy && i.copy.board === r.board && !stillHolds(i.copy.doc, r.frame, i.key)) continue;
      const out = shown(COPY_NAME, r.frame, r.board.slice(r.board.indexOf("|") + 1));
      if (out) return out;
    }
  }
  return null;
}

/** What `readTalkBoard` reads at the moment it is asked. */
export interface TalkBoardPane {
  scope: () => Pick<CollabScope, "key" | "workspaceId" | "label"> | null;
  /** The shared board's shapes: the board open here, else its room read just for this with presence off; null when it cannot be. */
  shared: (scope: string) => Promise<Doc | null>;
  copy: () => { board: string; doc: Doc } | null;
  talks: () => Promise<readonly TalkRecord[]>;
}

/** Answer `talk-board` for `key`: `{ board }`, `{}` when no board here holds it, null when this device cannot be read. */
export async function readTalkBoard(key: string, pane: TalkBoardPane): Promise<{ board?: WorkTalkBoardShown } | null> {
  const scope = pane.scope();
  if (!scope || !KEY.test(key)) return null;
  try {
    const [shared, talks] = await Promise.all([pane.shared(scope.key).catch(() => null), pane.talks()]);
    const board = talkBoard({ key, here: boardsHere(scope), shared, copy: pane.copy(), talks });
    return board ? { board } : {};
  } catch {
    return null;
  }
}
