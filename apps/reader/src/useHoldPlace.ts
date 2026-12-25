// The reading view keeps the line being read where it is when its words are set anew: another app opens beside the PDF, the window
// or a pane is resized, or the text size changes. Every page above then has another height, and WebKit has no scroll anchoring to
// make up for it, so the person would find themselves a page or more away.
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { readingLine, reflowPageAt } from "./Reflow";

/** The paragraph at the reading line, and how far down it the line is, as a part of its height. */
interface Anchor { el: HTMLElement; part: number }
/** Frames without another change after which the words count as set, and the most the place is held for. */
const QUIET_FRAMES = 10, HOLD_MAX_FRAMES = 60;

/** What is at the reading line of `stage` now: above a page's first paragraph, the page itself. */
export function anchorAt(stage: HTMLElement): Anchor | null {
  const section = stage.querySelector<HTMLElement>(`.rpage[data-page="${reflowPageAt(stage)}"]`);
  if (!section) return null;
  const line = readingLine(stage);
  let el = section;
  for (const b of section.querySelectorAll<HTMLElement>("[data-block-id]")) {
    if (b.getBoundingClientRect().top > line) break;
    el = b;
  }
  const box = el.getBoundingClientRect();
  return { el, part: box.height > 0 ? (line - box.top) / box.height : 0 };
}

/** Scroll `stage` so the anchor's line is at the reading line again. */
export function holdAnchor(stage: HTMLElement, { el, part }: Anchor): void {
  if (!el.isConnected) return;
  const box = el.getBoundingClientRect(), by = box.top + part * box.height - readingLine(stage);
  if (Math.abs(by) >= 1) stage.scrollTop += by;
}

/** `setting`: what else sets the words anew (text size, line spacing). `seq` counts the jumps: a jump goes where it goes. `text`: what is shown. */
export function useHoldPlace(scroller: { current: HTMLElement | null }, on: boolean, seq: number, text: unknown, setting: string): void {
  const anchor = useRef<Anchor | null>(null), held = useRef(0), width = useRef(0), last = useRef(setting), begin = useRef<() => void>(() => {}), end = useRef<() => void>(() => {});
  useEffect(() => {
    const el = scroller.current;
    anchor.current = null;
    if (!on || !el) return;
    width.current = el.clientWidth;
    let quiet = 0, raf = 0, read = 0;
    const release = () => { held.current = 0; cancelAnimationFrame(raf); };
    end.current = release;
    const tick = () => { if (++quiet >= QUIET_FRAMES || ++held.current >= HOLD_MAX_FRAMES) release(); else raf = requestAnimationFrame(tick); };
    const again = () => { if (anchor.current) holdAnchor(el, anchor.current); };
    begin.current = () => {
      if (!anchor.current) return;
      quiet = 0;
      again();
      if (!held.current) { held.current = 1; raf = requestAnimationFrame(tick); }
    };
    // Not while the place is held, nor between a new width and the word of it: what is at the line then is not what was read.
    const note = () => {
      if (read) return;
      read = requestAnimationFrame(() => { read = 0; if (!held.current && el.clientWidth === width.current) anchor.current = anchorAt(el) ?? anchor.current; });
    };
    const sizes = new ResizeObserver(() => {
      if (el.clientWidth && el.clientWidth !== width.current) { width.current = el.clientWidth; begin.current(); }
      else if (held.current) { quiet = 0; again(); }
    });
    sizes.observe(el);
    const article = el.querySelector(".reflow");
    if (article) sizes.observe(article);
    el.addEventListener("scroll", note, { passive: true });
    const inputs = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
    for (const t of inputs) el.addEventListener(t, release, { passive: true });
    note();
    return () => {
      release();
      cancelAnimationFrame(read);
      sizes.disconnect();
      el.removeEventListener("scroll", note);
      for (const t of inputs) el.removeEventListener(t, release);
      begin.current = end.current = () => {};
    };
  }, [on, text]);
  useLayoutEffect(() => { end.current(); }, [seq]);
  // The new size is on the words already, and nothing is drawn yet.
  useLayoutEffect(() => { if (last.current !== setting) { last.current = setting; begin.current(); } }, [setting]);
}
