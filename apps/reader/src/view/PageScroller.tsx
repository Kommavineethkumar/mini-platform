// The page view's scroller: lays the pages out with `layoutPages` and positions every page box from it, inside a scroll pane
// it does not own — its parent element (the Reader's `.stage`), which keeps its focus, keyboard scrolling and region. Only
// boxes within one pane of the viewport mount a `PageView`; the rest are empty boxes of the right size.
//
// The pane's `scroll-padding` is the part of it covered by chrome (the floating toolbar, a sidebar's breathing room): the
// layout sees the pane without it, and `.pages` sits inside it, so page 1 clears the toolbar at the top.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { PdfDocument } from "../pdf";
import { anchorAt, centrePage, layoutPages, PAD, reportedPage, scrollTopFor, type Anchor, type Layout, type PageBox, type Size } from "./layout";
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
/** The pane sits (within a pixel) where a jump or restore left it. */
const atSpot = (el: HTMLElement, spot: { top: number; left: number } | null): boolean =>
  !!spot && Math.abs(el.scrollTop - spot.top) < 1 && Math.abs(el.scrollLeft - spot.left) < 1;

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

/** The `count` pages nearest `centre` by page number (ties: the lower page). */
function nearestPages(centre: number, pages: number, count: number): Set<number> {
  const out = new Set<number>();
  for (let d = 0; out.size < Math.min(count, pages) && d <= pages; d++) {
    for (const p of [centre - d, centre + d]) if (p >= 1 && p <= pages && out.size < count) out.add(p);
  }
  return out;
}

/** A reading position: the page at the pane's leading edge (its top; its left when scrolling horizontally), how far into
 *  that page the edge is (`fy`, a fraction along the axis), and `d`, the remainder when the edge is in a gap or margin. */
interface Reading { axis: "x" | "y"; a: Anchor; d: number }

/** `anchorAt` along x, for horizontal scrolling: the first column whose right edge is past `left`. */
function anchorAtX(l: Layout, left: number): Anchor {
  if (l.boxes.length === 0) return { page: 1, fy: 0 };
  const rights = new Map<number, number>();
  for (const b of l.boxes) rights.set(b.row, Math.max(rights.get(b.row) ?? -Infinity, b.x + b.w));
  const row = l.boxes.find((b) => (rights.get(b.row) ?? -Infinity) > left)?.row;
  if (row === undefined) return { page: l.boxes[l.boxes.length - 1].page, fy: 1 };
  const box = l.boxes.filter((b) => b.row === row).reduce((a, b) => (b.page < a.page ? b : a));
  return { page: box.page, fy: clamp01((left - box.x) / box.w) };
}

/** `scrollTopFor` along x. */
const scrollLeftFor = (l: Layout, a: Anchor): number => {
  const box = l.boxes.find((b) => b.page === a.page);
  return box ? box.x + clamp01(a.fy) * box.w : 0;
};

export function PageScroller({ doc, view, labels, gen, queue, onPage, handle }: PageScrollerProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [pane, setPane] = useState<Pane | null>(null);
  const [sizes, setSizes] = useState<ReadonlyMap<number, Size>>(() => new Map());
  /** The newest sizes, including reports not rendered yet: the one place a reported size is compared with the stored one. */
  const sizesRef = useRef(sizes);
  /** The visible area's origin in layout coordinates, kept only as often as the mounted pages or the centre page change. */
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

  // What is on screen (the committed layout, pane and scroll mode) for the scroll listener and the handle, which outlive
  // a render. They are set when a layout is committed, so during a render they still describe the old one.
  const layoutRef = useRef<Layout | null>(null);
  const paneRef = useRef<Pane | null>(null);
  const modeRef = useRef(view.scroll);
  const onPageRef = useRef(onPage); onPageRef.current = onPage;
  /** The page the reader reports. */
  const pageRef = useRef(view.page); pageRef.current = view.page;
  /** A `scrollToPage` waiting for a layout that has the page. */
  const pending = useRef<{ page: number; pos?: { x?: number; y?: number } } | null>(null);
  /** Where the last jump or restore left the pane: at that spot the reported page stands, whatever a fresh measure says. */
  const pin = useRef<{ top: number; left: number } | null>(null);
  /** The reading position on screen, kept by every scroll and every placement; put back whenever the layout changes. */
  const reading = useRef<Reading | null>(null);
  /** A scroll event has arrived and its page report has not run yet. */
  const reportDue = useRef(false);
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

  /** The reading position against the layout on screen. */
  const capture = useCallback((): Reading | null => {
    const el = scrollPane(), l = layoutRef.current;
    if (!el || !l || l.boxes.length === 0) return null;
    if (modeRef.current === "horizontal") {
      const left = layoutLeft(el), a = anchorAtX(l, left);
      return { axis: "x", a, d: left - scrollLeftFor(l, a) };
    }
    const top = layoutTop(el), a = anchorAt(l, top);
    return { axis: "y", a, d: top - scrollTopFor(l, a) };
  }, [layoutTop, layoutLeft]);

  // The layout is about to change: note the reading position exactly, against the layout still on screen. A pane resize
  // has already happened by now and may have clamped the scroll, so it keeps the position noted at the last scroll or placement.
  if (layout && layout !== layoutRef.current && pane === paneRef.current) reading.current = capture() ?? reading.current;

  /** Re-derive the mounted pages and the centre page (live window, draw order) from where the pane is scrolled. */
  const refresh = useCallback(() => {
    const el = scrollPane(), l = layoutRef.current, p = paneRef.current;
    if (!el || !l || !p) return;
    const top = layoutTop(el), left = layoutLeft(el), v = inner(p);
    const key = `${nearPages(l, top, left, v).join(",")}|${centrePage(l, top, left, v)}`;
    if (key !== mountedKey.current) { mountedKey.current = key; setAt({ top, left }); }
  }, [layoutTop, layoutLeft]);

  /** Apply a waiting jump if the current layout has its page. */
  const applyPending = useCallback((): boolean => {
    const want = pending.current, el = scrollPane(), l = layoutRef.current;
    if (!want || !el || !l) return false;
    const box = l.boxes.find((b) => b.page === want.page);
    if (!box) return false;
    pending.current = null;
    const o = origin();
    const y = want.pos?.y !== undefined ? box.y + clamp01(want.pos.y) * box.h : box.y - PAD;
    el.scrollTop = y + o.y;
    if (want.pos?.x !== undefined) el.scrollLeft = box.x + clamp01(want.pos.x) * box.w + o.x;
    else if (modeRef.current === "horizontal") el.scrollLeft = box.x - PAD + o.x;
    pin.current = { top: el.scrollTop, left: el.scrollLeft };
    // The jump supersedes any scroll not yet reported; its own scroll event lands on the pin and leaves this false.
    reportDue.current = false;
    reading.current = capture();
    return true;
  }, [origin, capture]);

  /** Put the reading position back after a layout change, keeping the reported page. */
  const restore = useCallback((el: HTMLElement, l: Layout, r: Reading) => {
    const box = l.boxes.find((b) => b.page === r.a.page);
    // Page mode now showing another page: the jump that changed the page places the pane.
    if (!box) return;
    const o = origin();
    if (modeRef.current === "horizontal") el.scrollLeft = (r.axis === "x" ? scrollLeftFor(l, r.a) + r.d : box.x - PAD) + o.x;
    else el.scrollTop = (r.axis === "y" ? scrollTopFor(l, r.a) + r.d : box.y - PAD) + o.y;
    const p = paneRef.current;
    if (!p) return;
    const top = layoutTop(el), left = layoutLeft(el), v = inner(p);
    const b = l.boxes.find((x) => x.page === pageRef.current);
    const onScreen = !!b && b.y < top + v.h && b.y + b.h > top && b.x < left + v.w && b.x + b.w > left;
    if (!onScreen) {
      // Reporting a page that is not on screen is worse than changing it.
      pin.current = null;
      onPageRef.current(reportedPage(l, top, left, v, pageRef.current));
    } else if (reportDue.current) {
      // A user scroll is still to be reported; it may change the page, measured from the restored position.
      pin.current = null;
    } else {
      pin.current = { top: el.scrollTop, left: el.scrollLeft };
    }
  }, [origin, layoutTop, layoutLeft]);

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

  // Scrolling: note the reading position, report the current page and keep the mounted pages near the viewport.
  useEffect(() => {
    const el = scrollPane();
    if (!el) return;
    let raf = 0;
    const onScroll = () => {
      // Noted at once, not in the frame callback: a layout change before then must restore from where the pane is now.
      reading.current = capture() ?? reading.current;
      // The scroll a jump or restore causes lands on the pin; only a move away from it is the reader's to report.
      if (!atSpot(el, pin.current)) reportDue.current = true;
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        reportDue.current = false;
        const l = layoutRef.current, p = paneRef.current;
        if (!l || !p) return;
        refresh();
        if (atSpot(el, pin.current)) return;
        pin.current = null;
        onPageRef.current(reportedPage(l, layoutTop(el), layoutLeft(el), inner(p), pageRef.current));
      });
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => { el.removeEventListener("scroll", onScroll); cancelAnimationFrame(raf); reportDue.current = false; };
  }, [refresh, capture, layoutTop, layoutLeft]);

  // A new document generation: forget the old sizes and position and start at the top, unless a jump is already waiting.
  const firstGen = useRef(gen);
  useLayoutEffect(() => {
    if (gen === firstGen.current) return;
    firstGen.current = gen;
    reading.current = null;
    pin.current = null;
    sizesRef.current = new Map();
    setSizes(sizesRef.current);
    const el = scrollPane();
    if (el && !pending.current) { el.scrollTop = 0; el.scrollLeft = 0; }
  }, [gen]);

  // After every layout: make it the one on screen, then apply a waiting jump or else put the reading position back (a
  // relayout from sizes, pane, zoom, fit, rotation, spread or scroll mode never moves the reader); then note the position
  // and re-derive what is mounted.
  useLayoutEffect(() => {
    const el = scrollPane();
    if (!el || !layout || !pane) return;
    const changed = layoutRef.current !== null && layoutRef.current !== layout;
    layoutRef.current = layout;
    paneRef.current = pane;
    modeRef.current = view.scroll;
    if (!applyPending() && changed && reading.current) restore(el, layout, reading.current);
    reading.current = capture();
    refresh();
  }, [layout, pane, view.scroll, applyPending, restore, capture, refresh]);

  const onSize = useCallback((page: number, s: Size) => {
    // A page mounting again reports the size it had: nothing changes. A new size changes the layout, and every layout
    // change keeps the reading position.
    const prev = sizesRef.current.get(page);
    if (prev && Math.abs(prev.w - s.w) < 0.5 && Math.abs(prev.h - s.h) < 0.5) return;
    sizesRef.current = new Map(sizesRef.current).set(page, s);
    setSizes(sizesRef.current);
  }, []);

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
  // Drawing follows what is on screen, not the reported page: in a window showing many pages they can be far apart.
  const centre = centrePage(layout, at.top, at.left, inner(p));
  const live = nearestPages(centre, view.pages, LIVE_PAGES);
  const labelOf = (n: number): string => labels?.[n - 1] || String(n);
  const empty = (b: PageBox) => (
    <div key={b.page} class="page" data-page={b.page} role="group" aria-label={`Page ${labelOf(b.page)}`} style={boxStyle(b) as never} />
  );

  return (
    <div class="pages" ref={hostRef} data-mini-region="off"
      style={{ width: `${layout.width}px`, height: `${layout.height}px`, margin: `${p.top}px ${p.right}px ${p.bottom}px ${p.left}px` }}>
      {layout.boxes.map((b) => near.has(b.page)
        ? <PageView key={b.page} doc={doc} box={b} rotation={view.rotation} live={live.has(b.page)} label={labelOf(b.page)}
            queue={queue} gen={gen} priority={Math.abs(b.page - centre)} onSize={onSize} />
        : empty(b))}
    </div>
  );
}
