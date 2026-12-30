// Each board keeps its own view while Canvas is open. One viewport serves every board (useViewport.ts), so without this a board would
// open where the last one was scrolled to, with its shapes out of sight. Back on a board, it is as it was left. One of the person's own
// or another team board not seen yet is shown whole; the shared one opens where Canvas always starts. A link to a shape (navigation.tsx, which runs after this) wins.
import { useEffect, useRef } from "preact/hooks";
import { isOwnBoard } from "./boards";
import type { CanvasRoom } from "./collab";
import { isTeamBoard } from "./teamBoards";
import type { Viewport } from "./tools";
import { HOME } from "./useViewport";

export interface BoardViewsHost {
  room: CanvasRoom | null;
  /** The board on screen is the one asked for, and its shapes are read. */
  ready: boolean;
  vpRef: { current: Viewport };
  setViewport(v: Viewport, immediate?: boolean): void;
  fit(): void;
}

export function useBoardViews({ room, ready, vpRef, setViewport, fit: fitBoard }: BoardViewsHost): void {
  const left = useRef(new Map<string, Viewport>());
  const board = useRef<string | null>(null);
  /** A board of the person's own, or another team board, seen for the first time is shown whole once its shapes are read. */
  const whole = useRef(false);
  useEffect(() => {
    if (!room) return;
    const key = `${room.scope.key}\n${room.name}`;
    // The same board again (it reconnected) stays where it is.
    if (board.current !== null && board.current !== key) {
      const was = left.current.get(key);
      whole.current = !was && (isOwnBoard(room.name) || isTeamBoard(room.name));
      setViewport(was ?? HOME, true);
    }
    board.current = key;
    return () => { left.current.set(key, vpRef.current); };
  }, [room]);
  useEffect(() => { if (ready && whole.current) { whole.current = false; fitBoard(); } }, [room, ready]);
}
