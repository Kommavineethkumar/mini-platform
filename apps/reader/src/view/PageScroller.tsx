// The page view's scroller: lays the pages out with `layoutPages` and positions every page box from it, inside a scroll pane
// it does not own — its parent element (the Reader's `.stage`), which keeps its focus, keyboard scrolling and region. Only
// boxes within one pane of the viewport mount a `PageView`; the rest are empty boxes of the right size.
//
// The pane's `scroll-padding` is the part of it covered by chrome (the floating toolbar, a sidebar's breathing room): the
// layout sees the pane without it, and `.pages` sits inside it, so page 1 clears the toolbar at the top.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { PdfDocument } from "../pdf";
import { anchorAt, layoutPages, pageAt, PAD, scrollTopFor, type Anchor, type Layout, type PageBox, type Size } from "./layout";
import { boxStyle, PageView } from "./PageView";
import { LIVE_PAGES, type RenderQueue } from "./renderQueue";
import type { ViewState } from "./viewState";

export interface PageScrollerHandle {
  /** Bring `page` into view. `pos` is a point on the page as fractions of its box (0..1 from the left and from the top);
   *  without it the page's top edge lands where page 1's does at the top of the document. Remembered until there is a layout. */
  scrollToPage(page: number, pos?: { x?: number; y?: number }): void;
}

export interface PageScrollerProps {
  doc: PdfDocument;
  view: ViewState;
  labels: string[] | null;
  gen: number;
  queue: RenderQueue;
  onPage(page: number): void;
  onZoom(zoom: number): void;
  handle(h: PageScrollerHandle | null): void;
}

/** The pane's client size and its chrome insets (`scroll-padding`), in CSS px. */
interface Pane { w: number; h: number; top: number; right: number; bottom: number; left: number }

const px = (v: string): number => { const n = parseFloat(v); return Number.isFinite(n) && n > 0 ? n : 0; };
const samePane = (a: Pane | null, b: Pane): boolean =>
  !!a && a.w === b.w && a.h === b.h && a.top === b.top && a.right === b.right && a.bottom === b.bottom && a.left === b.left;
const clamp01 = (v: number): number => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));

function measure(el: HTMLElement): Pane {
  const cs = getComputedStyle(el);
  return { w: el.clientWidth, h: el.clientHeight, top: px(cs.scrollPaddingTop), right: px(cs.scrollPaddingRight), bottom: px(cs.scrollPaddingBottom), left: px(cs.scrollPaddingLeft) };
}

/** The part of the pane the layout lays pages out in. */
const inner = (p: Pane): Size => ({ w: Math.max(0, p.w - p.left - p.right), h: Math.max(0, p.h - p.top - p.bottom) });

/** Pages whose box lies within one pane of the visible area (`top`/`left` in layout coordinates). */
function nearPages(l: Layout, top: number, left: number, view: Size): number[] {
  const y0 = top - view.h, y1 = top + 2 * view.h, x0 = left - view.w, x1 = left + 2 * view.w;
  return l.boxes.filter((b) => b.y < y1 && b.y + b.h > y0 && b.x < x1 && b.x + b.w > x0).map((b) => b.page);
}

/** The `count` pages nearest `current` by page number (ties: the lower page). */
function nearestPages(current: number, pages: number, count: number): Set<number> {
  const out = new Set<number>();
  for (let d = 0; out.size < Math.min(count, pages) && d <= pages; d++) {
    for (const p of [current - d, current + d]) if (p >= 1 && p <= pages && out.size < count) out.add(p);
  }
  return out;
}

export function PageScroller({ doc, view, labels, gen, queue, onPage, handle }: PageScrollerProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [pane, setPane] = useState<Pane | null>(null);
  const [sizes, setSizes] = useState<ReadonlyMap<number, Size>>(() => new Map());
  /** The newest sizes, including reports not rendered yet: the one place a reported size is compared with the stored one. */
  const sizesRef = useRef(sizes);
  /** The visible area's origin in layout coordinates, kept only as often as the set of mounted pages changes. */
  const [at, setAt] = useState({ top: 0, left: 0 });

  // `layoutPages` reads `current` only in page mode (to pick the one row it lays out); elsewhere it is ignored, so a
  // constant keeps the layout (and the effects keyed on it) from being rebuilt each time the reading page changes.
  const current = view.scroll === "page" ? view.page : 1;
  const layout = useMemo<Layout | null>(() => {
    if (!pane) return null;
    return layoutPages({
      pages: view.pages, sizes, rotation: view.rotation, fit: view.fit, zoom: view.zoom,
      scroll: view.scroll, spread: view.spread, pane: inner(pane), current,
    });
  }, [pane, sizes, view.pages, view.rotation, view.fit, view.zoom, view.scroll, view.spread, current]);

  // Latest values for the scroll listener and the handle, which outlive a render.
  const layoutRef = useRef(layout); layoutRef.current = layout;
  const paneRef = useRef(pane); paneRef.current = pane;
  const onPageRef = useRef(onPage); onPageRef.current = onPage;
  const scrollModeRef = useRef(view.scroll); scrollModeRef.current = view.scroll;
  /** A `scrollToPage` waiting for a layout that has the page. */
  const pending = useRef<{ page: number; pos?: { x?: number; y?: number } } | null>(null);
  /** Where the last jump left the pane: at that spot the jump's page is current, whatever the centre says. */
  const jumped = useRef<{ top: number; page: number } | null>(null);
  /** The reading position before page sizes changed, restored once the new layout is on screen. */
  const anchor = useRef<{ a: Anchor; dy: number } | null>(null);
  const mountedKey = useRef("");

  const scrollPane = (): HTMLElement | null => hostRef.current?.parentElement ?? null;

  /** Layout coordinates of the pane's scroll origin: `.pages` may not start at the pane's own origin. */
  const origin = useCallback((): { x: number; y: number } => {
    const host = hostRef.current, el = scrollPane(), p = paneRef.current;
    if (!host || !el || !p) return { x: 0, y: 0 };
    const hr = host.getBoundingClientRect(), er = el.getBoundingClientRect();
    // Offset of `.pages` from the pane's scrolled content origin, less the covered strip the layout does not see.
    return { x: hr.left - er.left - el.clientLeft + el.scrollLeft - p.left, y: hr.top - er.top - el.clientTop + el.scrollTop - p.top };
  }, []);
  const layoutTop = useCallback((el: HTMLElement): number => el.scrollTop - origin().y, [origin]);
  const layoutLeft = useCallback((el: HTMLElement): number => el.scrollLeft - origin().x, [origin]);

  /** Re-derive the mounted pages from where the pane is scrolled. */
  const refresh = useCallback(() => {
    const el = scrollPane(), l = layoutRef.current, p = paneRef.current;
    if (!el || !l || !p) return;
    const top = layoutTop(el), left = layoutLeft(el);
    const key = nearPages(l, top, left, inner(p)).join(",");
    if (key !== mountedKey.current) { mountedKey.current = key; setAt({ top, left }); }
  }, [layoutTop, layoutLeft]);

  /** Apply a waiting jump if the current layout has its page. */
  const applyPending = useCallback((): boolean => {
    const want = pending.current, el = scrollPane(), l = layoutRef.current;
    if (!want || !el || !l) return false;
    const box = l.boxes.find((b) => b.page === want.page);
    if (!box) return false;
    pending.current = null;
    anchor.current = null;
    const o = origin();
    const y = want.pos?.y !== undefined ? box.y + clamp01(want.pos.y) * box.h : box.y - PAD;
    el.scrollTop = y + o.y;
    if (want.pos?.x !== undefined) el.scrollLeft = box.x + clamp01(want.pos.x) * box.w + o.x;
    else if (scrollModeRef.current === "horizontal") el.scrollLeft = box.x - PAD + o.x;
    jumped.current = { top: el.scrollTop, page: want.page };
    return true;
  }, [origin]);

  // The pane: its size and chrome insets, now and whenever it resizes.
  useLayoutEffect(() => {
    const el = scrollPane();
    if (!el) return;
    const update = () => { const next = measure(el); setPane((prev) => (samePane(prev, next) ? prev : next)); };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Scrolling: report the current page and keep the mounted pages near the viewport.
  useEffect(() => {
    const el = scrollPane();
    if (!el) return;
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        const l = layoutRef.current, p = paneRef.current;
        if (!l || !p) return;
        refresh();
        const j = jumped.current;
        if (j && Math.abs(el.scrollTop - j.top) < 1) return;
        jumped.current = null;
        onPageRef.current(pageAt(l, layoutTop(el), layoutLeft(el), inner(p)));
      });
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => { el.removeEventListener("scroll", onScroll); cancelAnimationFrame(raf); };
  }, [refresh, layoutTop, layoutLeft]);

  // A new document generation: forget the old sizes and start at the top, unless a jump is already waiting.
  const firstGen = useRef(gen);
  useLayoutEffect(() => {
    if (gen === firstGen.current) return;
    firstGen.current = gen;
    anchor.current = null;
    jumped.current = null;
    sizesRef.current = new Map();
    setSizes(sizesRef.current);
    const el = scrollPane();
    if (el && !pending.current) { el.scrollTop = 0; el.scrollLeft = 0; }
  }, [gen]);

  // After every layout: restore the anchor if sizes moved things, else apply a waiting jump; then re-derive what is mounted.
  useLayoutEffect(() => {
    const el = scrollPane();
    if (!el || !layout) return;
    const kept = anchor.current;
    anchor.current = null;
    if (!applyPending() && kept) {
      const wasAtJump = jumped.current && Math.abs(el.scrollTop - jumped.current.top) < 1;
      el.scrollTop = scrollTopFor(layout, kept.a) + kept.dy + origin().y;
      if (wasAtJump && jumped.current) jumped.current.top = el.scrollTop;
    }
    refresh();
  }, [layout, applyPending, refresh, origin]);

  const onSize = useCallback((page: number, s: Size) => {
    // A page mounting again reports the size it had: no change, so no anchor either. An anchor with no new layout
    // after it would never be consumed, and the next unrelated layout would snap the pane back to it.
    const prev = sizesRef.current.get(page);
    if (prev && Math.abs(prev.w - s.w) < 0.5 && Math.abs(prev.h - s.h) < 0.5) return;
    const l = layoutRef.current, el = scrollPane();
    // Keep what is being read in place: note the position against the layout on screen before the sizes change.
    if (l && el && !anchor.current && !pending.current && scrollModeRef.current !== "horizontal") {
      const top = layoutTop(el);
      const a = anchorAt(l, top);
      anchor.current = { a, dy: top - scrollTopFor(l, a) };
    }
    // Always a new map, so a layout (and the effect that consumes the anchor) follows.
    sizesRef.current = new Map(sizesRef.current).set(page, s);
    setSizes(sizesRef.current);
  }, [layoutTop]);

  useLayoutEffect(() => {
    handle({
      scrollToPage(page, pos) {
        pending.current = { page, pos };
        applyPending();
      },
    });
    return () => handle(null);
  }, [handle, applyPending]);

  const p = pane;
  if (!layout || !p) return <div class="pages" ref={hostRef} data-mini-region="off" />;

  const near = new Set(nearPages(layout, at.top, at.left, inner(p)));
  const live = nearestPages(view.page, view.pages, LIVE_PAGES);
  const labelOf = (n: number): string => labels?.[n - 1] || String(n);
  const empty = (b: PageBox) => (
    <div key={b.page} class="page" data-page={b.page} role="group" aria-label={`Page ${labelOf(b.page)}`} style={boxStyle(b) as never} />
  );

  return (
    <div class="pages" ref={hostRef} data-mini-region="off"
      style={{ width: `${layout.width}px`, height: `${layout.height}px`, margin: `${p.top}px ${p.right}px ${p.bottom}px ${p.left}px` }}>
      {layout.boxes.map((b) => near.has(b.page)
        ? <PageView key={b.page} doc={doc} box={b} rotation={view.rotation} live={live.has(b.page)} label={labelOf(b.page)}
            queue={queue} gen={gen} priority={Math.abs(b.page - view.page)} onSize={onSize} />
        : empty(b))}
    </div>
  );
}
