import type { JSX } from "preact";
import { MIN_PANE, applyWidths, columns, resizePair, weights, type ViewItem } from "../../state/layout";
import { layout, setLayout } from "../../state/store";

/** Arrow keys move the seam by this many points of the pair's width (aria-valuenow runs 0-100). */
const STEP = 4;

const paneWidth = (id: string) => (document.querySelector(`[data-pane="${id}"]`) as HTMLElement | null)?.getBoundingClientRect().width || 0;

/** The two panes' current weights, or null when either is not a pane in the layout. */
function pairWeights(before: ViewItem, after: ViewItem) {
  const cols = columns(layout.value);
  const w = weights(cols);
  const ia = cols.findIndex((c) => c.id === before.id), ib = cols.findIndex((c) => c.id === after.id);
  const wa = w[ia], wb = w[ib];
  if (wa === undefined || wb === undefined) return null;
  return { cols, w, ia, ib, wa, wb };
}

/** The `before` pane's share of the pair, 0-1. */
function shareOf(before: ViewItem, after: ViewItem): number {
  const p = pairWeights(before, after);
  return p ? p.wa / (p.wa + p.wb) : 0.5;
}

/**
 * Put the `before` pane at `target` (0-1 of the pair). Written the way the classic grip writes it: pixel widths through `resizePair`
 * (each side keeps MIN_PANE, or half the pair in a narrow window) and `applyWidths` into the panes' weights, so the ratio has one home.
 */
function setShare(before: ViewItem, after: ViewItem, target: number): void {
  const p = pairWeights(before, after);
  if (!p) return;
  const pa = paneWidth(before.id), pb = paneWidth(after.id);
  const measured = pa > 0 && pb > 0;
  const sum = p.wa + p.wb;
  const total = measured ? pa + pb : 1000;
  const cur = measured ? pa / total : p.wa / sum;
  const [na] = resizePair([total * cur, total * (1 - cur)], 0, (target - cur) * total, MIN_PANE);
  if (na === undefined) return;
  const f = total / sum;
  setLayout(applyWidths(layout.value, p.cols.map((_, k) => (k === p.ia ? na : k === p.ib ? total - na : (p.w[k] ?? 0) * f))));
}

/** The shared line between two panes: an `<hr>` (a separator by role), arrow keys move it by 4, a drag moves it at every width. Frames style `.fseam`. */
export function Seam({ before, after, vertical = false }: { before: ViewItem; after: ViewItem; vertical?: boolean }): JSX.Element {
  const now = Math.round(shareOf(before, after) * 100);

  const onKeyDown = (e: KeyboardEvent) => {
    const dir = e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : 0;
    if (!dir) return;
    e.preventDefault();
    setShare(before, after, shareOf(before, after) + (dir * STEP) / 100);
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const grip = e.currentTarget as HTMLElement;
    const pa = paneWidth(before.id), pb = paneWidth(after.id);
    const total = pa + pb;
    if (total <= 0) return;
    const start = vertical ? e.clientY : e.clientX;
    const base = pa / total;
    try { grip.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer has nothing to capture */ }
    grip.classList.add("on");
    const move = (ev: PointerEvent) => setShare(before, after, base + ((vertical ? ev.clientY : ev.clientX) - start) / total);
    const end = () => {
      grip.classList.remove("on");
      try { grip.releasePointerCapture(e.pointerId); } catch { /* already released */ }
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", end);
      grip.removeEventListener("pointercancel", end);
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", end);
    grip.addEventListener("pointercancel", end);
  };

  return (
    <hr
      class="fseam"
      tabIndex={0}
      aria-orientation={vertical ? "horizontal" : "vertical"}
      aria-valuenow={now}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label="Resize the two panes"
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
    />
  );
}
