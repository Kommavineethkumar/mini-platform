import type { JSX } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { MIN_PANE, applyWidths, columns, weights, type ViewItem } from "../../state/layout";
import { layout, setLayout } from "../../state/store";
import { resizing } from "../Panes";

/** Arrow keys move the seam by this many points of the pair (aria-valuenow runs 0-100). */
const STEP = 4;
/** The `before` pane keeps between these shares of the pair, at any width. */
const SHARE_MIN = 28;
const SHARE_MAX = 72;
/** Size assumed for a pair that is not on screen to measure, so the keyboard still works. */
const NOMINAL = 1000;

/** The `before` pane's share of the pair, 0-100, rounded; an empty pair splits evenly. */
export function seamShare(beforeSize: number, afterSize: number): number {
  const sum = beforeSize + afterSize;
  return sum > 0 ? Math.round((beforeSize / sum) * 100) : 50;
}

/** The lowest and highest share of the pair the `before` pane may take. The classic minimum pane width applies only when the pair can afford it on both sides. */
export function shareLimits(total: number, minPane: number): [number, number] {
  if (total < 2 * minPane) return [SHARE_MIN, SHARE_MAX];
  const edge = (minPane * 100) / total;
  return [Math.max(SHARE_MIN, edge), Math.min(SHARE_MAX, 100 - edge)];
}

export function clampShare(share: number, total: number, minPane: number): number {
  const [lo, hi] = shareLimits(total, minPane);
  return Math.max(lo, Math.min(hi, share));
}

/** Where a key puts the seam (a share, before clamping), or null when this orientation ignores the key. Stacked panes use Up and Down, side-by-side use Left and Right. */
export function keyShare(key: string, vertical: boolean, share: number): number | null {
  const [smaller, larger] = vertical ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
  if (key === smaller) return share - STEP;
  if (key === larger) return share + STEP;
  if (key === "Home") return 0;
  if (key === "End") return 100;
  return null;
}

const paneSize = (id: string, vertical: boolean) => {
  const rect = document.querySelector(`[data-pane="${CSS.escape(id)}"]`)?.getBoundingClientRect();
  return (vertical ? rect?.height : rect?.width) || 0;
};

/** The two panes' current weights, or null when either is not a pane in the layout. */
function pairWeights(before: ViewItem, after: ViewItem) {
  const cols = columns(layout.value);
  const w = weights(cols);
  const ia = cols.findIndex((c) => c.id === before.id), ib = cols.findIndex((c) => c.id === after.id);
  const wa = w[ia], wb = w[ib];
  if (wa === undefined || wb === undefined) return null;
  return { cols, w, ia, ib, wa, wb };
}

/** The pair's measured sizes, or null when it is not on screen. */
function measure(before: ViewItem, after: ViewItem, vertical: boolean): { a: number; b: number } | null {
  const a = paneSize(before.id, vertical), b = paneSize(after.id, vertical);
  return a > 0 && b > 0 ? { a, b } : null;
}

/**
 * Put the `before` pane at `target` (0-100 of the pair). The ratio is stored the way the classic grip stores it: pixel widths into the panes'
 * weights through `applyWidths`, the other panes scaled to the same unit.
 */
function setShare(before: ViewItem, after: ViewItem, vertical: boolean, target: number): void {
  const p = pairWeights(before, after);
  if (!p) return;
  const m = measure(before, after, vertical);
  const total = m ? m.a + m.b : NOMINAL;
  const na = (total * clampShare(target, total, MIN_PANE)) / 100;
  const f = total / (p.wa + p.wb);
  setLayout(applyWidths(layout.value, p.cols.map((_, k) => (k === p.ia ? na : k === p.ib ? total - na : (p.w[k] ?? 0) * f))));
}

/** The shared line between two panes: an `<hr>` (a separator by role). Arrow keys move it, a drag moves it at every width. `vertical` means the panes are stacked. Frames style `.fseam`. */
export function Seam({ before, after, vertical = false }: { before: ViewItem; after: ViewItem; vertical?: boolean }): JSX.Element {
  const p = pairWeights(before, after);
  const now = p ? seamShare(p.wa, p.wb) : 50;
  const m = measure(before, after, vertical);
  const [lo, hi] = shareLimits(m ? m.a + m.b : NOMINAL, MIN_PANE);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const onKeyDown = (e: KeyboardEvent) => {
    const to = keyShare(e.key, vertical, now);
    if (to === null) return;
    e.preventDefault();
    setShare(before, after, vertical, to);
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    stop.current?.();
    const grip = e.currentTarget as HTMLElement;
    const start = measure(before, after, vertical);
    if (!start) return;
    const total = start.a + start.b;
    const origin = vertical ? e.clientY : e.clientX;
    const base = (start.a / total) * 100;
    let pending: number | null = null, frame = 0, ended = false;
    const apply = () => {
      frame = 0;
      if (pending === null) return;
      const to = pending;
      pending = null;
      setShare(before, after, vertical, to);
    };
    const finish = (commit: boolean) => {
      if (ended) return;
      ended = true;
      stop.current = null;
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      grip.removeEventListener("pointercancel", cancel);
      grip.removeEventListener("lostpointercapture", cancel);
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      if (commit) apply();
      pending = null;
      grip.classList.remove("on");
      resizing.value = false;
      try { grip.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId) return;
      pending = base + (((vertical ? ev.clientY : ev.clientX) - origin) / total) * 100;
      if (!frame) frame = requestAnimationFrame(apply);
    };
    const up = (ev: PointerEvent) => { if (ev.pointerId === e.pointerId) finish(true); };
    const cancel = (ev?: PointerEvent) => { if (!ev || ev.pointerId === e.pointerId) finish(false); };
    stop.current = () => finish(false);
    resizing.value = true;
    grip.classList.add("on");
    try { grip.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer has nothing to capture */ }
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
    grip.addEventListener("pointercancel", cancel);
    grip.addEventListener("lostpointercapture", cancel);
  };

  return (
    <hr
      class="fseam"
      tabIndex={0}
      aria-orientation={vertical ? "horizontal" : "vertical"}
      aria-valuenow={now}
      aria-valuemin={Math.ceil(lo)}
      aria-valuemax={Math.floor(hi)}
      aria-valuetext={`First pane ${now}%`}
      aria-label="Resize the two panes"
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
    />
  );
}
