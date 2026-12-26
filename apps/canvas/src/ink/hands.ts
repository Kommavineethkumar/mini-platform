// A pen, a highlighter or an eraser in hand: what its press, its moves and its letting go do. usePointerInput.ts hands it the
// pointer while one of those tools is picked; useDrawLoop.ts paints `look`. Nothing is written until the pointer lets go, so a
// stroke, or one pass of the eraser, is one undo step, and Escape or a second finger gives it up with the board as it was.
import { isDrawn, type DocOp, type Fill, type Rect, type ShapeId } from "../model";
import type { InkTool } from "../kinds";
import type { Layout } from "../spatial";
import { apply, invert, type Pt } from "../transform";
import { NIBS, type InkChoices } from "./choices";
import { distance, fitInk, flatten, rubbed, strokeOf, touches, type InkPt } from "./ink";
import { erasable, eraseOps, inkOp } from "./inkEdits";
import { INK_LINGER_MS, liveInkOf, type LiveInk } from "./live";
import type { HeldStroke } from "./paint";

/** What the board shows of a gesture on its way. */
export interface InkLook { mine: HeldStroke | null; rubbed: { gone: Set<ShapeId>; left: Map<ShapeId, readonly (readonly InkPt[])[]> } | null }

export interface HandsHost {
  layout(): Layout;
  zoom(): number;
  choices(): InkChoices;
  commit(ops: DocOp[]): boolean;
  nextId(): ShapeId;
  /** Whether `more` new shapes still fit; says so when they do not. */
  fits(more: number): boolean;
  /** Whether a shape is still on its way to everyone: until then it cannot be deleted. */
  pending(id: ShapeId): boolean;
  live(l: LiveInk | null, now: boolean): void;
  invalidate(): void;
  say(text: string): void;
}

/** One place the pointer was: on the board, and how hard a pen was pressed there. */
export interface Press extends Pt { p?: number }

/** How far the eraser reaches, in screen pixels: a finger covers what it rubs, so it reaches further. */
export const ERASER_R = 9, ERASER_R_TOUCH = 16;
/** How much of the way to where the pointer is the line goes at each move: it takes the shake out of a hand without trailing behind it. */
const FOLLOW = 0.62;
/** A straight line within this many radians of an eighth of a turn lies on it. */
const SNAP = (5 * Math.PI) / 180;
const LIVE_MS = 60;

/** The end of a straight line from `a` toward `b`: level, upright or at 45° when it is nearly that. */
export function straightEnd(a: Pt, b: Pt): Pt {
  const len = distance(a, b), turn = Math.atan2(b.y - a.y, b.x - a.x), near = Math.round(turn / (Math.PI / 4)) * (Math.PI / 4);
  return len && Math.abs(turn - near) < SNAP ? { x: a.x + Math.cos(near) * len, y: a.y + Math.sin(near) * len } : { x: b.x, y: b.y };
}

interface Drawing { marker: boolean; nib: number; stroke: Fill; /** Drawn by hand and settled. */ pts: InkPt[]; /** Where a straight line from the last of them goes now, while Shift is held. */ line: InkPt | null; last: Press }
interface Erasing { at: Pt; r: number; whole: boolean }

export function inkHands(host: () => HandsHost) {
  const look: { current: InkLook } = { current: { mine: null, rubbed: null } };
  let drawing: Drawing | null = null, erasing: Erasing | null = null;
  let sent = 0, linger: ReturnType<typeof setTimeout> | null = null, waiting: ReturnType<typeof setTimeout> | null = null;

  const ptsOf = (d: Drawing): InkPt[] => (d.line ? [...d.pts, d.line] : d.pts);
  const show = () => {
    look.current.mine = drawing && { x: 0, y: 0, pts: ptsOf(drawing), nib: drawing.nib, marker: drawing.marker, stroke: drawing.stroke };
    host().invalidate();
  };
  const share = () => {
    if (!drawing || Date.now() - sent < LIVE_MS) return;
    sent = Date.now();
    host().live(liveInkOf(ptsOf(drawing), drawing.nib, drawing.marker, drawing.stroke, host().zoom()), false);
  };

  const add = (d: Drawing, to: Press, shift: boolean) => {
    const from = d.pts.at(-1) as InkPt, p = to.p === undefined || d.marker ? {} : { p: to.p };
    d.last = to;
    if (shift) { d.line = { ...straightEnd(from, to), ...(from.p === undefined ? {} : { p: from.p }) }; return; }
    // Letting go of Shift keeps the straight part and carries on by hand from its end.
    if (d.line) { if (distance(from, d.line) > 0) d.pts.push(d.line); d.line = null; return; }
    if (distance(from, to) * host().zoom() < 0.75) return;
    d.pts.push({ x: from.x + (to.x - from.x) * FOLLOW, y: from.y + (to.y - from.y) * FOLLOW, ...(p.p === undefined ? {} : { p: (from.p ?? p.p) * 0.5 + p.p * 0.5 }) });
  };

  /** Rubs from where the eraser was to `to`: only what is drawn, and not locked. */
  const rub = (e: Erasing, to: Pt) => {
    const layout = host().layout(), state: NonNullable<InkLook["rubbed"]> = look.current.rubbed ?? { gone: new Set(), left: new Map() }, from = e.at, r = e.r;
    look.current.rubbed = state;
    e.at = { x: to.x, y: to.y };
    const box: Rect = { x: Math.min(from.x, to.x) - r, y: Math.min(from.y, to.y) - r, w: Math.abs(from.x - to.x) + 2 * r, h: Math.abs(from.y - to.y) + 2 * r };
    for (const id of layout.seen(box)) {
      const s = layout.doc.get(id), m = layout.transform(id), fit = erasable(s) && isDrawn(s) && !state.gone.has(id) ? fitInk(s) : null;
      if (!fit || !m) continue;
      const back = invert(m), a = apply(back, from), b = apply(back, to);
      if (e.whole) { if (touches(fit, a, b, r)) { state.gone.add(id); state.left.delete(id); } continue; }
      // Cut along the smooth line rather than between the few points it is kept as, so what stays keeps its shape.
      const had = state.left.get(id) ?? [flatten(fit.pts, Math.max(fit.nib, 2 / host().zoom()))];
      const left = had.flatMap((pts) => rubbed(pts, fit.nib, a, b, r));
      if (left.length === had.length && left.every((pts, i) => pts === had[i])) continue;
      if (left.length) state.left.set(id, left); else { state.left.delete(id); state.gone.add(id); }
    }
    host().invalidate();
  };
  const forget = () => {
    if (waiting !== null) clearTimeout(waiting);
    waiting = null;
    look.current.rubbed = null;
    host().invalidate();
  };
  /** Writes what the eraser did. A stroke drawn a moment ago cannot be deleted before it has reached everyone, so this waits for it a little. */
  const settle = (tries = 25) => {
    const state = look.current.rubbed;
    waiting = null;
    if (!state || (!state.gone.size && !state.left.size)) { forget(); return; }
    if (tries && [...state.gone].some((id) => host().pending(id))) { waiting = setTimeout(() => settle(tries - 1), 120); return; }
    const layout = host().layout(), ops = eraseOps(layout, state, host().nextId), more = ops.filter((o) => o.op === "create").length, n = state.gone.size + state.left.size;
    forget();
    if (ops.length && (!more || host().fits(more)) && host().commit(ops)) host().say(n === 1 ? "Erased from 1 drawing" : `Erased from ${n} drawings`);
  };

  return {
    look,
    /** Takes up `tool` at `at`; false when it cannot be used now. */
    down(tool: InkTool, at: Press, touch: boolean): boolean {
      if (tool === "eraser") {
        if (waiting !== null) { clearTimeout(waiting); waiting = null; }
        erasing = { at, r: (touch ? ERASER_R_TOUCH : ERASER_R) / host().zoom(), whole: host().choices().eraser === "whole" };
        rub(erasing, at);
        return true;
      }
      if (!host().fits(1)) return false;
      const { colour, nib } = host().choices()[tool], marker = tool === "highlighter";
      if (linger !== null) { clearTimeout(linger); linger = null; }
      drawing = { marker, nib: NIBS[tool][nib], stroke: colour, pts: [{ x: at.x, y: at.y, ...(at.p === undefined || marker ? {} : { p: at.p }) }], line: null, last: at };
      sent = 0;
      show(); share();
      return true;
    },
    /** The pointer went through these places, oldest first. */
    move(to: readonly Press[], shift: boolean) {
      if (erasing) for (const p of to) rub(erasing, p);
      if (!drawing) return;
      for (const p of to) add(drawing, p, shift);
      show(); share();
    },
    /** Shift went down or up without the pointer moving. */
    shift(on: boolean) { if (drawing && on !== !!drawing.line) { add(drawing, drawing.last, on); show(); share(); } },
    /** Lets go: writes the stroke, or what was rubbed out. */
    up() {
      if (erasing) { erasing = null; settle(); }
      const d = drawing;
      if (!d) return;
      drawing = null;
      // The line ends where the pointer did, not the little way behind it that it followed at.
      const pts = ptsOf(d), end = pts.at(-1) as InkPt;
      if (!d.line && distance(end, d.last) * host().zoom() > 0.5) pts.push({ ...end, x: d.last.x, y: d.last.y });
      const zoom = host().zoom(), stroke = strokeOf(pts, d.nib, { marker: d.marker, zoom }), id = host().nextId();
      const done = !!stroke && host().commit([inkOp(host().layout(), id, stroke, d.stroke)]);
      const live = done ? liveInkOf(pts, d.nib, d.marker, d.stroke, zoom) : null;
      host().live(live && { ...live, id }, true);
      if (live) linger = setTimeout(() => { linger = null; host().live(null, true); }, INK_LINGER_MS);
      look.current.mine = null;
      host().invalidate();
    },
    /** Gives it up: the board stays as it was. */
    cancel() {
      if (!drawing && !erasing) return;
      if (drawing) { drawing = null; look.current.mine = null; host().live(null, true); }
      if (erasing) { erasing = null; forget(); }
      host().invalidate();
    },
    stop() { if (linger !== null) clearTimeout(linger); if (waiting !== null) clearTimeout(waiting); },
  };
}
export type InkHands = ReturnType<typeof inkHands>;
