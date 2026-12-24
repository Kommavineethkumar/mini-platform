// The team's Board, for the handoffs: whether it is here, and what it says of their tasks. It is only read. Nothing tells Voice when a
// task there is done, so it is asked when Voice comes back into view and every minute while a handoff names one.
import { useEffect, useMemo, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { boardIds, type BoardSays, type TeamHandoff } from "../core/teamHandoff";
import type { Board } from "../session/handoffBoard";
import type { HandoffTeam } from "../session/handoffTeam";

const EACH_MS = 60_000, SELDOM_MS = 10 * 60_000;

/** `board`: null while none is known to be here. `missing`: it is known that there is none. */
export interface BoardView { board: Board | null; missing: boolean; says: BoardSays | null; /** Goes up with each reading. */ turn: number }

export function useBoard(team: HandoffTeam | null, list: readonly TeamHandoff[]): BoardView {
  const [view, setView] = useState<BoardView & { of: HandoffTeam | null }>({ of: null, board: null, missing: false, says: null, turn: 0 });
  const ids = useMemo(() => [...new Set(boardIds(list))].sort().join(" "), [list]), follow = list.some((h) => h.tasks.some((t) => t.taken?.onBoard));
  useEffect(() => {
    if (!team) return;
    let live = true, asking = false;
    const ask = async () => {
      if (asking) return;
      asking = true;
      const m = await import("../session/handoffBoard"), here = await m.boardHere(mini), scope = here ? mini.collab.scope() : null;
      // Voice may be in another workspace by now: its handoffs are opened again for that one.
      const board = here && scope?.key === team.key ? m.boardOf(mini, scope) : null;
      const read = board && ids ? await board.read().catch(() => null) : null;
      asking = false;
      if (!live) return;
      // What was read a moment ago stands until there is something newer.
      setView((was) => {
        const mine = was.of === team ? was : null;
        if (here === null) return { of: team, board: mine?.board ?? null, missing: !!mine?.missing, says: mine?.says ?? null, turn: was.turn + 1 };
        return { of: team, board, missing: !here, says: read ? { done: new Map([...read.tasks].map(([id, t]) => [id, t.done])), whole: read.whole, asked: new Set(ids.split(" ")) } : board ? mine?.says ?? null : null, turn: was.turn + 1 };
      });
    };
    const stop = mini.activeInterval(() => void ask().catch(() => { asking = false; }), follow ? EACH_MS : SELDOM_MS, { immediate: true, resume: "always" });
    return () => { live = false; stop(); };
  }, [team, ids, follow]);
  return view.of === team ? view : { board: null, missing: false, says: null, turn: view.turn };
}
