// Peek (Labs, peek.ts): while Z is held the board draws back to show all of it, and this layer shows where letting go
// lands. It owns the keys while it is up: letting go of Z or a click dives in, Escape or leaving the window goes back.
import type { JSX } from "preact";
import { useEffect, useImperativeHandle, useRef, useState } from "preact/hooks";
import type { Rect } from "./model";
import { isPeekKey, isPeekRelease, landing, PEEK_TAP_MS, peekView, screenAt, worldAt, type View } from "./peek";
import type { Pt } from "./tools";

/** What the board asks of Peek: start drawing back. False when there is nothing worth drawing back for. */
export interface PeekHandle { start(): boolean; readonly up: boolean }

export function PeekLayer({ handle, canvasRef, vpRef, easeTo, board, frameUnder, zoomMin }: {
  handle: { current: PeekHandle | null };
  canvasRef: { current: HTMLCanvasElement | null };
  vpRef: { current: View };
  easeTo: (v: View) => void;
  /** The box round everything on the board, or null when it is empty. */
  board: () => Rect | null;
  /** The frame under a board point, if any. */
  frameUnder: (p: Pt) => { rect: Rect; name: string } | null;
  zoomMin: number;
}): JSX.Element | null {
  const [state, setState] = useState<{ from: View; peek: View; at: Pt; t0: number; moved: boolean } | null>(null);
  const pointer = useRef<Pt | null>(null), live = useRef(state);
  live.current = state;
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const move = (e: PointerEvent) => { const b = el.getBoundingClientRect(); pointer.current = { x: e.clientX - b.left, y: e.clientY - b.top }; };
    el.addEventListener("pointermove", move);
    return () => el.removeEventListener("pointermove", move);
  }, [canvasRef.current]);
  const size = () => { const el = canvasRef.current; return { w: el?.clientWidth ?? 0, h: el?.clientHeight ?? 0 }; };
  const land = (s = live.current) => {
    if (!s) return;
    const { w, h } = size(), at = worldAt(s.peek, s.at);
    setState(null);
    easeTo(landing(s.peek, s.from, s.at, w, h, frameUnder(at), zoomMin).to);
    canvasRef.current?.focus();
  };
  const back = (s = live.current) => {
    if (!s) return;
    setState(null);
    easeTo(s.from);
    canvasRef.current?.focus();
  };
  useImperativeHandle(handle, () => ({
    get up() { return live.current !== null; },
    start() {
      if (live.current) return true;
      const from = vpRef.current, { w, h } = size(), peek = peekView(board(), from, w, h, zoomMin);
      if (!peek) return false;
      // The box starts round the place you were looking at, under the pointer when it was on the board.
      const was = pointer.current ?? { x: w / 2, y: h / 2 };
      const next = { from, peek, at: screenAt(peek, { x: from.x + was.x / from.zoom, y: from.y + was.y / from.zoom }), t0: performance.now(), moved: false };
      live.current = next;
      setState(next);
      easeTo(peek);
      return true;
    },
  }), []);
  useEffect(() => {
    if (!state) return;
    const up = (e: KeyboardEvent) => {
      if (!isPeekRelease(e)) return;
      e.preventDefault();
      // A quick tap that pointed nowhere new is not a jump: it puts you back where you were.
      const s = live.current;
      if (s && !s.moved && performance.now() - s.t0 < PEEK_TAP_MS) back(); else land();
    };
    const down = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); back(); return; }
      // The rest of the board's keys wait until Peek is down, so nothing is drawn or changed out of sight.
      if (!isPeekKey(e)) { e.preventDefault(); e.stopImmediatePropagation(); }
    };
    const leave = () => back();
    window.addEventListener("keyup", up, true);
    window.addEventListener("keydown", down, true);
    window.addEventListener("blur", leave);
    return () => { window.removeEventListener("keyup", up, true); window.removeEventListener("keydown", down, true); window.removeEventListener("blur", leave); };
  }, [state !== null]);
  if (!state) return null;
  const { w, h } = size(), spot = landing(state.peek, state.from, state.at, w, h, frameUnder(worldAt(state.peek, state.at)), zoomMin);
  const local = (e: PointerEvent) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
  const { box } = spot;
  return (
    <div class="peek-layer" onPointerMove={(e) => { const at = local(e); live.current = { ...state, at, moved: true }; setState(live.current); }}
      onPointerDown={(e) => { e.preventDefault(); land({ ...state, at: local(e) }); }}>
      <div class={spot.frame ? "peek-box is-frame" : "peek-box"} style={{ left: box.x, top: box.y, width: box.w, height: box.h }} aria-hidden="true">
        {spot.frame && <span class="peek-name">{spot.frame}</span>}
      </div>
      <p class="peek-hint" aria-hidden="true">Let go of Z to go there. Esc goes back.</p>
      <p class="sr-only" role="status">{spot.frame ? `Whole board. Letting go of Z opens ${spot.frame}.` : "Whole board. Point where to go, then let go of Z. Escape goes back."}</p>
    </div>
  );
}
