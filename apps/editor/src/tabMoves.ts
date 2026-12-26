// The open files in the order the person wants: a tab is dragged along the row, or moved a step with Ctrl+Shift+Page Up and Page Down;
// Ctrl+Page Up and Page Down go to the file before and after. The keys are the ones Mini's Browser has for its tabs. Pointer events
// and not the system's drag, so the file's name can't be dropped into the text by mistake.
import type { JSX, RefObject } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { putAt } from "./closed";

/** How far the pointer goes before a press on a tab is a drag, in px. */
export const DRAG_FROM = 5;
/** This near an end of a long row the row runs on, in px, and by how much each time. */
const EDGE = 36, EDGE_STEP = 14;

/** The gap (0 is before the first) nearest to `x` in a row of boxes. */
export function gapAt(boxes: readonly { left: number; right: number }[], x: number): number {
  const at = boxes.findIndex((b) => x < (b.left + b.right) / 2);
  return at < 0 ? boxes.length : at;
}

/** The list with `path` in the gap `gap`, or the same list when that is where it is. */
export function movedTo<T extends { path: string }>(list: readonly T[], path: string, gap: number): readonly T[] {
  const from = list.findIndex((t) => t.path === path), to = gap > from ? gap - 1 : gap;
  return from < 0 || to === from || to < 0 || to >= list.length ? list : putAt(list, from, to);
}

interface Parts {
  strip: RefObject<HTMLElement | null>;
  list(): readonly { path: string; name: string }[];
  front(): string | null;
  /** Put `path` in the gap. Answers whether it moved. */
  move(path: string, gap: number): boolean;
  go(path: string): void;
}

const chips = (strip: HTMLElement | null) => [...strip?.querySelectorAll<HTMLElement>("[data-tab]:not([data-exit])") ?? []];

export function useTabMoves(parts: Parts) {
  const now = useRef(parts); now.current = parts;
  /** The tab being dragged and where it would go: a line in the row. */
  const [drag, setDrag] = useState<{ path: string; gap: number; x: number } | null>(null);
  const [said, setSaid] = useState("");
  const refocus = useRef<string | null>(null), ending = useRef<(() => void) | null>(null);
  useEffect(() => () => ending.current?.(), []);
  // The moved tab was taken out of the row and put back, which drops the keyboard from it.
  useLayoutEffect(() => {
    const path = refocus.current;
    if (path === null) return;
    refocus.current = null;
    chips(now.current.strip.current).find((el) => el.dataset.tab === path)?.querySelector<HTMLElement>("button.name")?.focus();
  });

  const step = (path: string, by: 1 | -1, keyboard: boolean) => {
    const { list, move } = now.current, all = list(), at = all.findIndex((t) => t.path === path), to = at + by;
    if (at < 0 || to < 0 || to >= all.length || !move(path, by > 0 ? to + 1 : to)) return;
    if (keyboard) refocus.current = path;
    setSaid(`Moved ${all[at]?.name} to ${to + 1} of ${all.length}`);
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.key !== "PageUp" && e.key !== "PageDown") || !e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      const { list, front, go, strip } = now.current, all = list(), by = e.key === "PageDown" ? 1 : -1;
      if (all.length < 2) return;
      const inRow = e.target instanceof Element && strip.current?.contains(e.target) ? e.target.closest<HTMLElement>("[data-tab]")?.dataset.tab : undefined;
      const path = inRow ?? front(), at = all.findIndex((t) => t.path === path);
      e.preventDefault(); e.stopPropagation(); // before a table or the text turns its page
      if (e.shiftKey) { if (path) step(path, by, inRow !== undefined); return; }
      const next = all[at < 0 ? (by > 0 ? 0 : all.length - 1) : (at + by + all.length) % all.length];
      if (next && next.path !== front()) go(next.path);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);

  const onPointerDown = (e: JSX.TargetedPointerEvent<HTMLElement>) => {
    const chip = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-tab]") : null, path = chip?.dataset.tab;
    // A finger scrolls the row; the × is only a ×.
    if (e.button !== 0 || e.pointerType === "touch" || e.ctrlKey || !path || !chip || (e.target as Element).closest(".x") || now.current.list().length < 2) return;
    ending.current?.();
    const from = e.clientX, id = e.pointerId;
    let gap = -1, x = from, timer: ReturnType<typeof setInterval> | undefined;
    const look = () => {
      const strip = now.current.strip.current, all = chips(strip);
      if (!strip || !all.length) return;
      const boxes = all.map((el) => el.getBoundingClientRect()), row = strip.getBoundingClientRect();
      gap = gapAt(boxes, x);
      const line = gap < boxes.length ? boxes[gap].left : boxes[boxes.length - 1].right;
      const next = { path, gap, x: line - row.left + strip.scrollLeft };
      setDrag((was) => (was && was.path === path && was.gap === gap && was.x === next.x ? was : next)); // the Editor is drawn again only when the line moves
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      x = ev.clientX;
      if (gap < 0 && Math.abs(x - from) < DRAG_FROM) return;
      if (gap < 0) {
        timer = setInterval(() => {
          const strip = now.current.strip.current, row = strip?.getBoundingClientRect();
          if (!strip || !row) return;
          const by = x < row.left + EDGE ? -EDGE_STEP : x > row.right - EDGE ? EDGE_STEP : 0, was = strip.scrollLeft;
          if (by) { strip.scrollLeft += by; if (strip.scrollLeft !== was) look(); }
        }, 30);
      }
      ev.preventDefault();
      look();
    };
    const end = (drop: boolean, up = drop) => {
      ending.current = null;
      clearInterval(timer);
      window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", lift); window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", esc, true); window.removeEventListener("blur", cancel);
      if (gap < 0) return;
      setDrag(null);
      // Letting go also presses the tab under the pointer: that press is the end of the drag, not a choice of file.
      const eat = (ev: MouseEvent) => { ev.preventDefault(); ev.stopPropagation(); };
      window.addEventListener("click", eat, true);
      const over = () => setTimeout(() => window.removeEventListener("click", eat, true), 0);
      if (up) over(); else window.addEventListener("pointerup", over, { once: true }); // Escape: the button is still down
      if (drop) now.current.move(path, gap);
    };
    const lift = (ev: PointerEvent) => { if (ev.pointerId === id) end(true); };
    const cancel = () => end(false, true);
    const esc = (ev: KeyboardEvent) => { if (ev.key === "Escape" && gap >= 0) { ev.preventDefault(); ev.stopPropagation(); end(false); } };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", lift); window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", esc, true); window.addEventListener("blur", cancel);
    ending.current = cancel;
  };

  return { drag, said, onPointerDown };
}
