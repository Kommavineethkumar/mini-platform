// Where chosen words are on the screen, followed while the text scrolls, grows or is resized; and a place for something small
// beside them: over the words or under them, as the format bar stands (format/FormatBar.tsx), and clear of a table's own bar.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { rangeBoxes, textOrigin } from "../placeView";
import type { Ref } from "../ui/types";

const EDGE = 8, GAP = 6;
export type Box = { left: number; top: number; width: number; height: number };
export interface Places {
  /** The text box in the window. */
  frame: Box;
  /** The words, line by line, and where the first line of `row` starts; all from the frame's top left. */
  words: Box[]; row: number;
  /** The column the text is set in, and how large its letters are. */
  column: { left: number; width: number; size: string };
}

/** `row`: where the line the words start in begins. */
export function usePlaces(taRef: Ref<HTMLTextAreaElement | null>, on: boolean, text: string, from: number, to: number, row = from): Places | null {
  const [places, setPlaces] = useState<Places | null>(null);
  useLayoutEffect(() => {
    const ta = taRef.current;
    if (!ta || !on) { setPlaces(null); return; }
    let boxes: ReturnType<typeof rangeBoxes> = [], first = 0, cs = getComputedStyle(ta);
    const measure = () => { cs = getComputedStyle(ta); boxes = rangeBoxes(ta, from, to); first = row === from ? boxes[0]?.top ?? 0 : rangeBoxes(ta, row, row + 1)[0]?.top ?? 0; put(); };
    const put = () => {
      const r = ta.getBoundingClientRect(), o = textOrigin(ta), left = Number.parseFloat(cs.paddingLeft) || 0, right = Number.parseFloat(cs.paddingRight) || 0;
      setPlaces({
        frame: { left: r.left, top: r.top, width: r.width, height: r.height },
        words: boxes.map((b) => ({ left: o.left - r.left + b.left, top: o.top - r.top + b.top, width: b.right - b.left, height: b.bottom - b.top })),
        row: o.top - r.top + first, column: { left, width: ta.clientWidth - left - right, size: cs.fontSize },
      });
    };
    measure();
    const grows = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    grows?.observe(ta);
    ta.addEventListener("scroll", put, { passive: true });
    window.addEventListener("resize", measure);
    return () => { grows?.disconnect(); ta.removeEventListener("scroll", put); window.removeEventListener("resize", measure); };
  }, [on, text, from, to, row, taRef]);
  return places;
}

/** The place of `el` beside the words, in the window; null until it is measured. It keeps its side while it grows. */
export function useBeside(places: Places | null, key: unknown): { ref: Ref<HTMLDivElement | null>; style: { left: number; top: number; visibility?: "hidden" }; over: boolean } {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ left: number; top: number; over: boolean } | null>(null);
  useLayoutEffect(() => {
    const el = ref.current, first = places?.words[0], last = places?.words[places.words.length - 1];
    if (!el || !places || !first || !last) return;
    const put = () => {
      const { frame } = places, h = el.offsetHeight, w = el.offsetWidth, low = Math.max(frame.top, 0) + EDGE / 2, foot = window.innerHeight - h - EDGE;
      const above = frame.top + first.top - h - GAP, below = frame.top + last.top + last.height + GAP;
      const middle = frame.left + (first.left + (last.top === first.top ? last.left + last.width : first.left + first.width)) / 2;
      const left = Math.max(EDGE / 2, Math.min(middle - w / 2, Math.min(frame.left + frame.width, window.innerWidth) - w - EDGE), Math.min(frame.left + EDGE, window.innerWidth - w - EDGE));
      const others = [...document.querySelectorAll<HTMLElement>(".table-bar, .source-bar")].map((x) => x.getBoundingClientRect());
      const clear = (top: number) => top >= low && top <= foot && !others.some((r) => r.left < left + w && r.right > left && r.top < top + h && r.bottom > top);
      const over = clear(above) || (above >= low && !clear(below));
      setAt({ left, top: over ? above : Math.max(EDGE / 2, Math.min(Math.max(low, below), foot)), over });
    };
    put();
    const grows = typeof ResizeObserver === "function" ? new ResizeObserver(put) : null;
    grows?.observe(el);
    return () => grows?.disconnect();
  }, [places, key]);
  return { ref, over: !!at?.over, style: { left: at?.left ?? 0, top: at?.top ?? 0, ...(at ? {} : { visibility: "hidden" as const }) } };
}
