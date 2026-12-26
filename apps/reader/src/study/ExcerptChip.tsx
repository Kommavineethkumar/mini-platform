// Study (Labs): the small "Excerpt" button that rises beside words selected on a page, and the E key that does the same while
// it shows. It follows the selection as the pages scroll and goes when the selection does.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, Kbd } from "@mini/kit";

/** Where the selection's last line ends, on screen; null with none. */
export type SelectionEnd = () => { x: number; y: number; top: number } | null;

/** Where the live selection ends, for the reading view, whose words are ordinary text. */
export const selectionEnd: SelectionEnd = () => {
  const sel = window.getSelection?.();
  if (!sel?.rangeCount || sel.isCollapsed) return null;
  const rects = Array.from(sel.getRangeAt(0).getClientRects()).filter((b) => b.width > 0 && b.height > 0), first = rects[0], last = rects.at(-1);
  return first && last ? { x: last.right, y: last.bottom, top: first.top } : null;
};

const editable = (t: EventTarget | null): boolean => {
  const el = t instanceof Element ? t : null;
  return !!el?.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']");
};

/** The floating bar's own height and the gap under it, which the chip never goes behind. */
export const BAR = 54;

/** The chip's place inside the Reader's box: above the selection's start, or below its end when there is no room above. Mini's own
 *  menu for selected words opens under them, so a chip there would be covered. */
export function chipPlace(end: { x: number; y: number; top: number }, root: { left: number; top: number; width: number; height: number }, size = { w: 112, h: 32 }) {
  const x = Math.min(Math.max(8, end.x - root.left - size.w / 2), Math.max(8, root.width - size.w - 8));
  const above = end.top - root.top - size.h - 4;
  const y = above >= BAR ? above : Math.min(end.y - root.top + 8, Math.max(BAR, root.height - size.h - 8));
  return { x, y };
}

type Ref<T> = { current: T | null };
/** The chip's place while words are selected on the pages, following them as the pages scroll; null with none. `size` is asked
 *  each time, for a chip whose width is not known before it is drawn. */
export function useBySelection(where: SelectionEnd, root: Ref<HTMLElement>, stage: Ref<HTMLElement>, size?: () => { w: number; h: number } | undefined): { x: number; y: number } | null {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const raf = useRef(0);
  const measure = () => {
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      const r = root.current, sel = window.getSelection?.();
      // Only a live selection on the pages: one that moved to a field or another pane takes the chip away.
      const live = !!sel && !sel.isCollapsed && !!sel.anchorNode && !!stage.current?.contains(sel.anchorNode);
      const end = live ? where() : null;
      if (!r || !end) { setAt(null); return; }
      const b = r.getBoundingClientRect(), to = chipPlace(end, { left: b.left, top: b.top, width: b.width, height: b.height }, size?.());
      setAt((was) => (was && was.x === to.x && was.y === to.y ? was : to));
    });
  };
  useLayoutEffect(() => { measure(); });
  useEffect(() => {
    const s = stage.current;
    const onScroll = () => measure();
    s?.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    document.addEventListener("selectionchange", onScroll);
    return () => {
      cancelAnimationFrame(raf.current);
      s?.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      document.removeEventListener("selectionchange", onScroll);
    };
  }, []);
  return at;
}

/** The E key, which excerpts the words selected on the pages while the chip shows. */
export function useExcerptKey(stage: Ref<HTMLElement>, onExcerpt: (() => void) | undefined) {
  useEffect(() => {
    if (!onExcerpt) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || (e.key !== "e" && e.key !== "E") || editable(e.target)) return;
      const sel = window.getSelection?.();
      if (!sel || sel.isCollapsed || !sel.anchorNode || !stage.current?.contains(sel.anchorNode)) return;
      e.preventDefault();
      onExcerpt();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onExcerpt]);
}

export function ExcerptChip({ where, root, stage, onExcerpt }: { where: SelectionEnd; root: Ref<HTMLElement>; stage: Ref<HTMLElement>; onExcerpt(): void }) {
  const at = useBySelection(where, root, stage);
  useExcerptKey(stage, onExcerpt);
  if (!at) return null;
  return (
    <button type="button" class="excerpt-chip" style={{ left: `${at.x}px`, top: `${at.y}px` }} title="Keep these words as a card in Study (E)"
      // Keep the selection: a press on the chip must not collapse it before it is read.
      onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}
      onClick={onExcerpt}>
      <Icon name="bookmark" size={13} />Excerpt<Kbd>E</Kbd>
    </button>
  );
}
