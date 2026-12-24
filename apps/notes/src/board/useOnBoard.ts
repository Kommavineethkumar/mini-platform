// "5 tasks on Board, 2 done" under a note: what was made of its to-dos on the board of this device, whether they went from the
// note's own sheet ("Add to-dos to Board…", send.ts keeps those) or through "Send to…", where Board says which tasks it got from
// this note. Board is asked only about a note something of which went there, and a team's board never.
import { mini } from "@mini/sdk";
import { isTeamWorkspace } from "@mini/types";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { dayOf } from "../todos/model";
import { onBoardNow, withSentTo, type BoardTask, type OnBoard, type Sent } from "./model";
import { boardKey, readSent, readTasks, wentKey, type BoardDeps } from "./send";

const BOARD_APP = "dev.mini.teamboard";
export const wentToBoard = (handler: string | null | undefined): boolean => !!handler?.includes(BOARD_APP);
export async function markWent(noteId: string, workspace?: string): Promise<void> {
  try { await mini.kv.set(wentKey(noteId), true, workspace); } catch { /* the note only does not say so */ }
}

/** How often the line is read again while it is on screen: a card moved in the pane beside it is told to nobody. */
const AGAIN_MS = 15_000;

/** `noteId` null: nothing to say here (no note, or a team's). `at` changes when something was sent just now. */
export function useOnBoard(noteId: string | null, draft: string, at: unknown): OnBoard | null {
  const [found, setFound] = useState<{ id: string; tasks: BoardTask[]; sent: Sent[] } | null>(null);
  const request = useRef(0);
  const look = useCallback(async () => {
    const mine = ++request.current, place = mini.context;
    if (!noteId || !place || isTeamWorkspace(place)) { setFound(null); return; }
    const deps: Pick<BoardDeps, "call" | "kv"> = {
      call: (action, input) => mini.invokeOrWait(action, input, { context: place }),
      kv: { get: (key) => mini.kv.get(key, place.workspace), swap: async () => false, set: async () => undefined },
    };
    try {
      const board = boardKey(place), [sent, went] = await Promise.all([readSent(deps, noteId, board), mini.kv.get(wentKey(noteId), place.workspace)]);
      if (!sent.length && went !== true) { if (mine === request.current) setFound(null); return; }
      const { tasks } = await readTasks(deps);
      if (mine === request.current) setFound({ id: noteId, tasks, sent: withSentTo(sent, tasks, noteId, board) });
    } catch { if (mine === request.current) setFound(null); }
  }, [noteId]);
  useEffect(() => {
    void look();
    if (!noteId) return;
    const again = () => { void look(); }, off = mini.on("visibility", (v) => { if (v) again(); });
    window.addEventListener("focus", again);
    return () => { request.current++; off(); window.removeEventListener("focus", again); };
  }, [look, at]);
  const some = found?.id === noteId && !!found?.sent.length;
  useEffect(() => (some ? mini.activeInterval?.(() => { void look(); }, AGAIN_MS) : undefined), [some, look]);
  return useMemo(() => {
    if (!found || found.id !== noteId) return null;
    const now = onBoardNow(draft, found.tasks, found.sent, dayOf(new Date()));
    return now.tasks.length ? now : null;
  }, [found, noteId, draft]);
}
