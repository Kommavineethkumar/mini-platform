// Read aloud (Labs): the page keeps up with the voice. It moves only when the words being spoken are out of sight, so a
// screenful is read without the page stirring. When the person has gone somewhere else, by scrolling or by a jump, it leaves
// them there and offers the way back; it takes up following again when the words are in sight.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { PageScrollerHandle } from "../view/PageScroller";
import { blockIn, LINE } from "./marks";
import type { Passage } from "./passages";

/** The strips at the top and the foot of the pane that the toolbar and the bar here cover. */
const TOP = 56, FOOT = 76;
/** Where the reading view puts the words it moves to: this far below the top of the pane. */
const READ_AT = 110;
/** How long after the person's last scroll the page is still theirs. */
const HANDS_MS = 800;
/** How long a page may take to be drawn after a move. */
const SETTLE_MS = 3000;
/** Scrolling has come to rest. */
const REST_MS = 200;
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

export interface KeepUpProps {
  at: Passage | null;
  stage: { current: HTMLElement | null };
  pages: { current: PageScrollerHandle | null };
  view: "page" | "reflow";
  /** Report the page a move landed on, as Find does. */
  observe(page: number): void;
  /** Changes when the pages are laid out anew: the zoom, the text size, the view. */
  layout: string;
  /** The Reader's count of jumps, and the page it is on now: a jump that was not made here is someone going elsewhere. */
  jumps: number;
  page(): number;
}

export function useKeepUp(p: KeepUpProps): { away: boolean; back(): void; placed(): void } {
  const latest = useRef(p);
  latest.current = p;
  const [away, paint] = useState(false);
  const r = useRef({ away: false, theirs: false, held: false, hands: 0, settle: 0, tries: 0, page: 0, frame: 0, timer: undefined as ReturnType<typeof setTimeout> | undefined }).current;
  const setAway = (v: boolean) => { r.away = v; paint(v); };

  const lines = () => [...(latest.current.stage.current?.querySelectorAll<HTMLElement>(`.${LINE}`) ?? [])];
  /** What stands for the passage when its lines are not drawn: its block, or its page. */
  const place = (): HTMLElement | null => {
    const { at, stage, view } = latest.current, el = stage.current;
    if (!at || !el) return null;
    return (view === "reflow" ? blockIn(el, at) : null) ?? el.querySelector<HTMLElement>(`${view === "reflow" ? ".rpage" : ".page"}[data-page="${at.page}"]`);
  };
  const inSight = (el: HTMLElement, whole = false): boolean => {
    const pane = latest.current.stage.current?.getBoundingClientRect(), b = el.getBoundingClientRect();
    if (!pane || !(pane.height > 0)) return true; // nothing is laid out: there is nowhere to move
    const top = pane.top + TOP, foot = pane.bottom - FOOT;
    if (b.right <= pane.left || b.left >= pane.right) return false;
    return whole ? b.top >= top && b.bottom <= foot : b.bottom > top && b.top < foot;
  };
  const seen = (): boolean => { const drawn = lines(), at = drawn.length ? drawn : [place()]; return at.some((el) => el !== null && inSight(el)); };
  /** The words are where they can be read, so the page stays as it is. */
  const settled = (): boolean => {
    const first = lines()[0], el = place();
    return first ? inSight(first, true) : latest.current.at?.page === r.page && !!el && inSight(el);
  };

  const later = (fn: () => void, ms: number) => { clearTimeout(r.timer); r.timer = setTimeout(fn, ms); };
  const move = (asked = false): void => {
    const { at, stage, pages, view, observe } = latest.current, el = stage.current;
    if (!at || !el) return;
    const wait = r.hands - Date.now();
    if (!asked && (r.held || wait > 0)) { later(check, Math.max(wait, REST_MS)); return; }
    r.theirs = false;
    if (settled()) { r.page = at.page; return; }
    r.settle = Date.now() + SETTLE_MS;
    r.page = at.page;
    if (view === "page") {
      const h = pages.current;
      if (!h) return;
      if (h.showMark) h.showMark(at.page, "spoken"); else h.scrollToPage(at.page);
      observe(at.page);
    } else inFlow();
    later(check, SETTLE_MS + REST_MS);
  };
  const inFlow = () => {
    const el = latest.current.stage.current, to = lines()[0] ?? place();
    if (el && to) el.scrollTop += to.getBoundingClientRect().top - el.getBoundingClientRect().top - READ_AT;
  };
  const check = (): void => {
    if (!latest.current.at) return;
    if (seen()) { if (r.away) setAway(false); return; }
    if (r.held) { later(check, REST_MS); return; }
    if (r.theirs) { setAway(true); return; }
    const left = r.settle - Date.now();
    if (left > 0) { later(check, left + REST_MS); return; }
    // Something other than the person moved it (a pane that changed size). Put right, but never a tug of war.
    if (!r.away && r.tries++ < 2) move();
  };

  // The next passage: after its mark is drawn, which takes a frame or two.
  const { at } = p, key = at ? `${at.blockId}/${at.start}` : "";
  useEffect(() => {
    if (!key) return;
    r.tries = 0;
    r.frame = requestAnimationFrame(() => { r.frame = requestAnimationFrame(() => { if (r.away) check(); else move(); }); });
    return () => cancelAnimationFrame(r.frame);
  }, [key]);

  // The same place after the pages are laid out anew.
  const again = () => { if (r.away || !latest.current.at) return; r.theirs = false; r.settle = Date.now() + SETTLE_MS; later(() => move(), 300); };
  const first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } again(); }, [p.layout]);
  const jumps = useRef(p.jumps);
  useEffect(() => {
    if (jumps.current === p.jumps) return;
    jumps.current = p.jumps;
    const to = latest.current.at;
    if (to && latest.current.page() !== to.page) { r.theirs = true; later(check, REST_MS); }
  }, [p.jumps]);

  useEffect(() => {
    const el = p.stage.current;
    if (!el) return;
    const win = el.ownerDocument.defaultView ?? window;
    const mine = (e: Event) => e.target instanceof win.Element && !!e.target.closest(".aloud-bar");
    const hands = () => { r.theirs = true; r.settle = 0; r.hands = Date.now() + HANDS_MS; };
    // A pinch or a zoom with the wheel is not going elsewhere.
    const wheel = (e: WheelEvent) => { if (!e.ctrlKey && !e.metaKey) hands(); };
    const down = (e: PointerEvent) => { if (mine(e)) return; r.theirs = true; if (e.target instanceof win.Node && el.contains(e.target)) r.held = true; };
    const up = () => { if (r.held) { r.held = false; later(check, REST_MS); } };
    const scroll = () => { if (r.held) hands(); later(check, REST_MS); };
    const keys = (e: KeyboardEvent) => {
      if (mine(e)) return;
      r.theirs = true;
      if (SCROLL_KEYS.has(e.key) && !e.altKey && e.target instanceof win.Node && el.contains(e.target)) hands();
    };
    let known = false;
    const size = new ResizeObserver(() => { if (known) again(); known = true; });
    size.observe(el);
    el.addEventListener("wheel", wheel, { passive: true });
    el.addEventListener("touchmove", hands, { passive: true });
    el.addEventListener("scroll", scroll, { passive: true });
    win.addEventListener("pointerdown", down, true);
    win.addEventListener("pointerup", up, true);
    win.addEventListener("pointercancel", up, true);
    win.addEventListener("keydown", keys, true);
    return () => {
      size.disconnect();
      clearTimeout(r.timer);
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("touchmove", hands);
      el.removeEventListener("scroll", scroll);
      win.removeEventListener("pointerdown", down, true);
      win.removeEventListener("pointerup", up, true);
      win.removeEventListener("pointercancel", up, true);
      win.removeEventListener("keydown", keys, true);
    };
  }, []);

  const back = useCallback(() => { r.hands = 0; r.tries = 0; setAway(false); move(true); }, []);
  // The reading view lays a section out as it comes into view, which moves the words after a move to them.
  const placed = useCallback(() => {
    if (r.away || latest.current.view !== "reflow" || Date.now() >= r.settle) return;
    const line = lines()[0];
    if (line && !inSight(line, true)) inFlow();
  }, []);
  return { away, back, placed };
}
