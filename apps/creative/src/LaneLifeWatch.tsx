// Life on the lane tabs (Labs; laneLife.ts): follows the board and the live session for the tabs of a narrow window.
// It keeps, for each lane out of sight, the cards other people added there since you last had it open, and who in the
// live session is on a card there; LaneSwitch.tsx draws both inside the tab. A screen reader hears new cards once.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { useLiveSession, type LiveSessionLike } from "@mini/kit";
import { cardIdsOf, newCards, type Board } from "./model";
import { arrivedWords, facesByLane, laneLifeLab, type LaneLife, unseenAfter, unseenKept } from "./laneLife";
import "./laneLife.css";

/** Whether the Life on the lane tabs lab is on, kept up to date as Settings change. */
export function useLaneLifeLab(): boolean {
  const [on, setOn] = useState(() => { try { return laneLifeLab(mini.settings); } catch { return false; } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(laneLifeLab(s))); } catch { return undefined; } }, []);
  return on;
}

const EMPTY: ReadonlyMap<string, ReadonlySet<string>> = new Map();
const NO_LIVES: ReadonlyMap<string, LaneLife> = new Map();

export interface LaneLifeOptions {
  /** The lab is on and one lane shows at a time. */
  on: boolean;
  board: Board;
  /** The id of the lane shown now. */
  shown: string | undefined;
  /** The lane's name, for what a screen reader hears. */
  title: (lane: string) => string;
  live: LiveSessionLike | null | undefined;
  me: string;
}

/** Each lane's life, for its tab (none for the lane shown), and the line a screen reader hears last. */
export function useLaneLife({ on, board, shown, title, live, me }: LaneLifeOptions): { lives: ReadonlyMap<string, LaneLife>; said: string } {
  const seen = useRef<Set<string> | null>(null);
  const [unseen, setUnseen] = useState(EMPTY);
  const [said, setSaid] = useState("");
  const titleRef = useRef(title);
  titleRef.current = title;

  // Where each card is now, to follow a card that moves or goes.
  const where = useMemo(() => {
    const m = new Map<string, string>();
    for (const l of board.lanes) for (const c of l.cards) m.set(c.id, l.lane.id);
    return m;
  }, [board]);

  useEffect(() => {
    if (!on) { seen.current = null; setUnseen(EMPTY); setSaid(""); return; }
    const before = seen.current;
    if (!before) { seen.current = cardIdsOf(board); return; }
    const added = newCards(before, board, me).map((id) => ({ id, lane: where.get(id) ?? "" })).filter((a) => a.lane !== "");
    for (const l of board.lanes) for (const c of l.cards) before.add(c.id);
    setUnseen((prev) => unseenKept(unseenAfter(prev, added, shown), shown, (id) => where.get(id)));
    // One line for the lane out of sight that got the most, so a busy board is not read out card by card.
    const byLane = new Map<string, number>();
    for (const a of added) if (a.lane !== shown) byLane.set(a.lane, (byLane.get(a.lane) ?? 0) + 1);
    const top = [...byLane].sort((a, b) => b[1] - a[1])[0];
    if (top) setSaid(arrivedWords(top[1], titleRef.current(top[0])));
  }, [on, board, me, where, shown]);

  const snap = useLiveSession(on ? live : null);
  const people = snap?.phase === "live" ? snap.people : undefined;

  const lives = useMemo(() => {
    if (!on) return NO_LIVES;
    const faces = people ? facesByLane(people, (id) => where.get(id)) : new Map<string, { faces: LaneLife["faces"]; more: number }>();
    const out = new Map<string, LaneLife>();
    for (const l of board.lanes) {
      const id = l.lane.id;
      if (id === shown) continue;
      const f = faces.get(id);
      const fresh = unseen.get(id)?.size ?? 0;
      if (fresh === 0 && !f) continue;
      out.set(id, { fresh, faces: f?.faces ?? [], more: f?.more ?? 0 });
    }
    return out;
  }, [on, people, where, board, shown, unseen]);

  return { lives, said: on ? said : "" };
}
