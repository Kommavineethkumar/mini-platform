// The colour bar: a small row of colours just above the selection, so recolouring is one press away without opening
// Inspect. It shows only when something that has a colour is selected, and steps aside while the board is moving
// (a drag, a resize, a pan, a zoom, or shapes gliding to where Align, Distribute or Tidy put them), while text is being typed, while presenting and for people who can only read.
import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import type { Doc, DocOp, Rect, ShapeId } from "./model";
import type { Viewport } from "./tools";
import { FILL_LABEL } from "./review";
import { ZOOM_EASE_MS } from "./motion";
import { onGlide } from "./glideSignal";
import { FRAME_LABEL } from "./textLayout";
import { rememberStickyColour } from "./stickyColour";
import { BAR_FILLS, BAR_SIZE, BAR_TOUCH_SIZE, colourOps, colourable, currentColour, fingerSized, placeBar, screenBounds, type BarFill } from "./recolour";

/** How long after the last wheel tick the bar waits before it comes back. */
const WHEEL_REST_MS = 250;

export interface ColourBarProps {
  doc: Doc;
  /** A shape's box on the board, in board coordinates. */
  bounds(id: ShapeId): Rect | undefined;
  selection: readonly ShapeId[];
  vp: Viewport;
  stageRef: RefObject<HTMLDivElement>;
  /** Read-only, presenting, editing text, looking at history: no bar. */
  off: boolean;
  /** Writes the ops as one undoable step; false when nothing was written. */
  commit(ops: DocOp[]): boolean;
  /** Says what happened to screen readers. */
  say?(text: string): void;
}

/** True while the board is moving under the bar: a press on the canvas until it lifts, a wheel, a zoom that eases, a glide. */
export function useBoardMoving(stageRef: RefObject<HTMLDivElement>, vp: Viewport): boolean {
  const [pressed, setPressed] = useState(false);
  const [settling, setSettling] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const rest = (ms: number) => {
    setSettling(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSettling(false), ms);
  };
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const down = (e: PointerEvent) => { if (e.target instanceof HTMLCanvasElement) setPressed(true); };
    const up = () => setPressed(false);
    const wheel = () => rest(WHEEL_REST_MS);
    const win = stage.ownerDocument.defaultView;
    stage.addEventListener("pointerdown", down);
    stage.addEventListener("wheel", wheel, { passive: true });
    win?.addEventListener("pointerup", up);
    win?.addEventListener("pointercancel", up);
    return () => {
      stage.removeEventListener("pointerdown", down);
      stage.removeEventListener("wheel", wheel);
      win?.removeEventListener("pointerup", up);
      win?.removeEventListener("pointercancel", up);
      clearTimeout(timer.current);
    };
  }, [stageRef.current]);
  // Align, Distribute or Tidy: the shapes glide to their new place; the bar comes back once they are there, not before.
  useEffect(() => onGlide(rest), []);
  // A zoom button or Zoom to fit eases the picture for a moment after the viewport has moved: wait for it.
  const seen = useRef(vp);
  useEffect(() => {
    const was = seen.current;
    seen.current = vp;
    if (was.x !== vp.x || was.y !== vp.y || was.zoom !== vp.zoom) rest(ZOOM_EASE_MS);
  }, [vp.x, vp.y, vp.zoom]);
  return pressed || settling;
}

export function ColourBar(p: ColourBarProps) {
  const moving = useBoardMoving(p.stageRef, p.vp);
  const ids = p.selection.filter((id) => colourable(p.doc.get(id)));
  if (p.off || moving || !ids.length) return null;
  const box = screenBounds(ids.map((id) => p.bounds(id)).filter((r): r is Rect => !!r), p.vp);
  // A frame's title sits just above it (the same size at any zoom): the bar keeps clear of it rather than covering it.
  const title = ids.some((id) => p.doc.get(id)?.kind === "frame") ? FRAME_LABEL.size + 2 * FRAME_LABEL.gap : 0;
  const sel = box && title ? { ...box, y: box.y - title, h: box.h + title } : box;
  const stage = p.stageRef.current;
  if (!sel || !stage) return null;
  const at = placeBar(sel, fingerSized() ? BAR_TOUCH_SIZE : BAR_SIZE, { w: stage.clientWidth, h: stage.clientHeight });
  const now = currentColour(p.doc, ids);
  const pick = (fill: BarFill) => {
    // The next sticky placed takes this colour too, so a run of stickies looks alike.
    if (ids.some((id) => p.doc.get(id)?.kind === "sticky")) rememberStickyColour(fill);
    const ops = colourOps(p.doc, ids, fill);
    if (!ops.length || !p.commit(ops)) return;
    p.say?.(`${ids.length === 1 ? "Colour" : `Colour of ${ids.length} shapes`} changed to ${FILL_LABEL[fill]}.`);
  };
  return (
    // A group, not a toolbar: Tab reaches each chip, and a toolbar would promise arrow keys between them instead.
    // Keyed by the selection: a new one (Duplicate, Select all, an undo) brings the bar in afresh at its new place,
    // fading in with the selection outline, instead of jumping there.
    <div key={ids.join(" ")} class="colour-bar" role="group" aria-label={ids.length === 1 ? "Colour" : `Colour of ${ids.length} shapes`}
      data-below={at.below ? "" : undefined} style={{ left: at.x, top: at.y }}>
      {BAR_FILLS.map((f) => (
        <button key={f} type="button" class="colour-chip" data-fill={f} title={FILL_LABEL[f]} aria-label={FILL_LABEL[f]} aria-pressed={now === f}
          onClick={() => pick(f)}>
          {now === f && <Icon name="check" size={14} />}
        </button>
      ))}
    </div>
  );
}
