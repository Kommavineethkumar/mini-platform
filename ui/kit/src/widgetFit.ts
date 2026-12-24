// The room a widget's rows really have (widgetRoom.ts plans with it): the box they are drawn in and the text size, read before the
// first picture and again when either changes. Where nothing can be measured (a test, a worker) it is nothing, and the plan falls back
// to the smallest place a card is drawn.
import type { RefObject } from "preact";
import { useLayoutEffect, useState } from "preact/hooks";

export interface Fit {
  width: number; height: number;
  /** What stands under the box in the same pane, its margins with it: a state line the place added. */
  below: number;
  /** `--text-scale`: 1 at the usual text size. */
  scale: number;
  /** The font the rows are drawn in, for `textWidth`. */
  font?: string;
}

const NONE: Fit = { width: 0, height: 0, below: 0, scale: 1 };

function belowOf(el: Element): number {
  let sum = 0;
  for (let x = el.nextElementSibling; x; x = x.nextElementSibling) {
    const s = getComputedStyle(x);
    sum += ((x as HTMLElement).offsetHeight || 0) + (Number.parseFloat(s.marginTop) || 0) + (Number.parseFloat(s.marginBottom) || 0);
  }
  return Math.round(sum);
}

let pen: CanvasRenderingContext2D | null | undefined;
/** How wide a line of medium-weight text is at `px`, in the font of `fit`; undefined where it cannot be measured. */
export function textWidth(fit: Fit): ((text: string, px: number) => number) | undefined {
  if (!fit.font) return undefined;
  if (pen === undefined) pen = document.createElement("canvas").getContext("2d");
  const at = pen, font = fit.font;
  if (!at) return undefined;
  return (text, px) => { at.font = `500 ${px}px ${font}`; return at.measureText(text).width; };
}

/** The text size in use on this page: set by Settings, by the host of an app's frame, or by the system. */
export function textScaleNow(): number {
  if (typeof document === "undefined" || typeof getComputedStyle !== "function") return 1;
  const n = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--text-scale"));
  return n > 0 ? n : 1;
}

// One observer for every card: a card that keeps its size is not told by its own observer that the words in it grew.
const looks = new Set<() => void>();
let root: MutationObserver | undefined;
function onRoot(look: () => void): () => void {
  looks.add(look);
  if (!root && typeof MutationObserver === "function") {
    root = new MutationObserver(() => { for (const f of [...looks]) f(); });
    root.observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class"] });
  }
  return () => { looks.delete(look); if (!looks.size) { root?.disconnect(); root = undefined; } };
}

export function useFit(box: RefObject<HTMLElement>): Fit {
  const [fit, setFit] = useState<Fit>(() => ({ ...NONE, scale: textScaleNow() }));
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const look = () => {
      const next: Fit = { width: el.clientWidth, height: el.clientHeight, below: belowOf(el), scale: textScaleNow(), font: getComputedStyle(el).fontFamily || undefined };
      setFit((was) => (was.width === next.width && was.height === next.height && was.below === next.below && was.scale === next.scale && was.font === next.font ? was : next));
    };
    look();
    const off = onRoot(look);
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(look) : undefined;
    ro?.observe(el);
    return () => { off(); ro?.disconnect(); };
  }, []);
  return fit;
}
