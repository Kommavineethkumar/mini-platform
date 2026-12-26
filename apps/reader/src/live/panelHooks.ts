// Live reviews, in the panel: what arrives by itself must not move what the person is reading or writing, and what is new
// stops being new once it has been on screen for a moment.
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";

/**
 * Keep the panel still when a teammate's change redraws it: the row in use (or the first one in view) stays at the same
 * height on screen. `mark` changes with what can arrive by itself. At the very top, with nothing in use there, the panel is
 * left alone, so new things show where they belong.
 */
export function useSteady(body: { current: HTMLElement | null }, mark: unknown): void {
  const last = useRef(mark);
  const kept = useRef<{ el: HTMLElement; top: number } | null>(null);
  // Read before this render changes the page, once a change.
  if (last.current !== mark) {
    last.current = mark;
    kept.current = body.current ? anchorIn(body.current) : null;
  }
  useLayoutEffect(() => {
    const was = kept.current, el = body.current;
    kept.current = null;
    if (!was || !el || !was.el.isConnected) return;
    const by = was.el.getBoundingClientRect().top - was.top;
    if (by) el.scrollTop += by;
  });
}

function anchorIn(body: HTMLElement): { el: HTMLElement; top: number } | null {
  const at = (el: HTMLElement) => ({ el, top: el.getBoundingClientRect().top });
  const box = body.getBoundingClientRect();
  const active = body.ownerDocument.activeElement;
  if (active instanceof HTMLElement && active !== body && body.contains(active)) {
    const r = active.getBoundingClientRect();
    if (r.bottom > box.top && r.top < box.bottom) return at(active);
  }
  if (body.scrollTop <= 0) return null;
  for (const el of body.querySelectorAll<HTMLElement>("[data-news], .note-go, .note-form, .rev-line")) {
    if (el.getBoundingClientRect().bottom > box.top) return at(el);
  }
  return null;
}

export const SEEN_MS = 2_500;

/** Call `seen` with the `data-news` keys that have been on screen, in a window in use, for a moment. */
export function useSeen(body: { current: HTMLElement | null }, fresh: ReadonlySet<string>, seen: ((keys: readonly string[]) => void) | undefined): void {
  useEffect(() => {
    const root = body.current;
    if (!root || !fresh.size || !seen || typeof IntersectionObserver !== "function") return;
    const doc = root.ownerDocument;
    const inView = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wait = () => {
      if (timer !== undefined || !inView.size) return;
      timer = setTimeout(() => {
        timer = undefined;
        if (doc.visibilityState === "hidden" || !doc.hasFocus()) { wait(); return; }
        seen([...inView]);
      }, SEEN_MS);
    };
    const io = new IntersectionObserver((rows) => {
      let came = false;
      for (const row of rows) {
        const key = (row.target as HTMLElement).dataset.news ?? "";
        // A long comment is seen once it fills a good part of the panel, though it never fits whole.
        const enough = row.isIntersecting && (row.intersectionRatio >= 0.6 || row.intersectionRect.height >= (row.rootBounds?.height ?? 0) * 0.4);
        if (!enough) inView.delete(key);
        else if (key && !inView.has(key)) { inView.add(key); came = true; }
      }
      // Something that has just come into view gets its whole moment.
      if (came) { clearTimeout(timer); timer = undefined; }
      wait();
    }, { root, threshold: [0, 0.3, 0.6, 1] });
    for (const el of root.querySelectorAll<HTMLElement>("[data-news]")) if (fresh.has(el.dataset.news ?? "")) io.observe(el);
    return () => { clearTimeout(timer); io.disconnect(); };
  }, [fresh, seen]);
}
