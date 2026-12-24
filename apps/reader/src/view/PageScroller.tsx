// The page view's scroller: lays the pages out with `layoutPages` and positions every page box from it, inside a scroll pane
// it does not own — its parent element (the Reader's `.stage`), which keeps its focus, keyboard scrolling and region. Only
// boxes within one pane of the viewport mount a `PageView`; the rest are empty boxes of the right size.
//
// The pane's `scroll-padding` is the part of it covered by chrome (the floating toolbar, a sidebar's breathing room): the
// layout sees the pane without it, and `.pages` sits inside it, so page 1 clears the toolbar at the top.
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { ZOOM_MAX, ZOOM_MIN, type Rotation } from "../core";
import type { PdfDocument } from "../pdf";
import {
  CSS_PER_PT, jumpOffsets, layoutPages, PAD, readingAt, reportedPage, restoredEdge, sameShown, shownAt, spotAt, stepPage, viewPointAt, type Layout, type PageBox,
  type PagePos, type Shown, type Size, type Spot, type AltSpot,
} from "./layout";
import { panMove, panStart, shouldPan, wheelTurn, type PanState, type WheelTurn } from "./pan";
import type { LinkTarget } from "./links";
import type { Passage } from "../labs/passage";
import type { FindOptions } from "./find";
import { boxStyle, PageView, type DrawnPage, type PageFind } from "./PageView";
import { LIVE_PAGES, type RenderQueue } from "./renderQueue";
import type { ViewState } from "./viewState";
import { rectOnPage, type PageRect } from "../placeLight";
import { lineBoxes, type Box, type Hue } from "../study/model";
import { dotAt } from "./dotPlace";
import { rangeText, wholeWords } from "../selectionPages";

export interface PageScrollerHandle {
  /** Bring `page` into view. `pos` is a point on the page as fractions of its box (0..1 from the left and from the top);
   *  without it the page's top edge lands where page 1's does at the top of the document. Remembered until there is a layout. */
  scrollToPage(page: number, pos?: PagePos): void;
  /** Bring the current find mark on `page` to the centre of the view, or as near as the scroll range allows. With the
   *  mark drawn this is one jump; otherwise the page comes into view first and the mark is centred once it is drawn.
   *  The scroller always gives it; it is optional only so a stand-in handle need not. */
  showMark?(page: number, kind?: MarkKind): void;
  /** Where the view is: the page at its leading edge and the point on that page at the pane's top-left, as fractions of
   *  its box (`x` only when the pages are wider than the pane, or along a horizontal scroll). Null with no layout yet.
   *  Read only on the person's press, to keep a place (place.ts). Optional, as `showMark` is. */
  where?(): { page: number; y: number; x?: number } | null;
  /** The box round the words the person last selected on a page here, on the page they start on, while they are still on
   *  screen (placeLight.ts `rectOnPage`). Null with no selection. Read only on the person's press, to keep a place. */
  selected?(): PageRect | null;
  /** Light a kept place's rectangle (or, null, end it): Pins as places' light on going back (placeLight.ts). It only shows. */
  light?(lit: (PageRect & { out?: boolean }) | null): void;
  /** Study (Labs): the line boxes round the words the person selected, on the page they start on, as fractions of its box as
   *  drawn now (study/model.ts `lineBoxes`), with the selection's words. Null with no selection on a page. Read on a press. */
  excerpt?(): { page: number; rects: Box[]; quote: string } | null;
  /** Study: where on screen the selection's last line ends, to place the Excerpt button there. Null with none. */
  selectionEnd?(): { x: number; y: number; top: number } | null;
}

/** Study (Labs): a kept excerpt's boxes on its page, already turned as the pages are drawn now. */
export interface StudyMark {
  id: string; page: number; rects: Box[]; hue: Hue; focused: boolean; label: string;
  /** Recall (Labs): how well the passage is held, shown on its margin dot. */
  strength?: "new" | "due" | "fading" | "held";
  /** Recall (Labs): the passage is being recalled, so it is covered where it was read. */
  covered?: boolean;
  /** Team highlights (Labs): a teammate's, in their colour and shape. `slot`: how many others start on the same line. */
  peer?: { hue: number; glyph: string; slot: number };
}
export interface ScrollerStudy { marks: StudyMark[]; onPick(id: string): void }

/** What find marks on the pages: the query and options, and the current hit, marked apart on its page. */
export interface ScrollerFind { query: string; opts: FindOptions; hit: { page: number; ordinal: number } | null;
  /** One passage on one page to light instead (the Labs tools), with no query. */
  passage?: Passage & { page: number;
    /** The words of it that run on to the next page. */
    tail?: { page: number; text: string } } }

/** Which current mark to go to: Find's (and the Labs tools'), the review note's, or the passage being read aloud. */
export type MarkKind = "find" | "note" | "spoken";
const MARK_OF: Record<MarkKind, string> = { find: ".mark.current", note: ".note-marks [data-current] .note-line", spoken: ".aloud-marks .aloud-line" };

/** How long a `showMark` waits for its mark to be drawn before giving up. */
const MARK_WAIT_MS = 3000;

export interface PageScrollerProps {
  doc: PdfDocument;
  view: ViewState;
  labels: string[] | null;
  gen: number;
  queue: RenderQueue;
  onPage(page: number): void;
  /** A zoom gesture settled at `zoom` times actual size: the view should switch to that (fit "actual"). */
  onZoom(zoom: number): void;
  /** The reported page's size against actual size (`box.scale / CSS_PER_PT`): after every layout or page change, and live
   *  while a zoom gesture runs. */
  onShownZoom(zoom: number): void;
  /** A link on a page was followed (clicked, or Enter on it). */
  onLink(t: LinkTarget): void;
  /** Find's marks, or null for none. */
  find?: ScrollerFind | null;
  /** Study's marks and their margin dots, or null for none. They never take a press meant for the page's words. */
  study?: ScrollerStudy | null;
  /** Something more to lay over a page near the view (the Labs tools), placed by its box. */
  over?: (box: PageBox) => ComponentChildren;
  /** Something to lay over a drawn page that finds its place in the page's own text (review notes). */
  overDrawn?: (drawn: DrawnPage) => ComponentChildren;
  /** The form's own boxes are being filled in over the pages, so the pages leave them out (fill/). */
  forms?: boolean;
  handle(h: PageScrollerHandle | null): void;
}

/** The pane's client size and its chrome insets (`scroll-padding`), in CSS px. */
interface Pane { w: number; h: number; top: number; right: number; bottom: number; left: number }

const px = (v: string): number => { const n = parseFloat(v); return Number.isFinite(n) && n > 0 ? n : 0; };
const samePane = (a: Pane | null, b: Pane): boolean =>
  !!a && a.w === b.w && a.h === b.h && a.top === b.top && a.right === b.right && a.bottom === b.bottom && a.left === b.left;
/** The pane sits (within a pixel) where a jump or restore left it. */
const atSpot = (el: HTMLElement, spot: { top: number; left: number } | null): boolean =>
  !!spot && Math.abs(el.scrollTop - spot.top) < 1 && Math.abs(el.scrollLeft - spot.left) < 1;
/** Whether the pane left `spot` only because a shorter layout clamped its scroll to the end, not by a move of its own. */
const clampedFrom = (el: HTMLElement, spot: { top: number; left: number }): boolean =>
  (el.scrollTop < spot.top && el.scrollTop >= el.scrollHeight - el.clientHeight - 1)
  || (el.scrollLeft < spot.left && el.scrollLeft >= el.scrollWidth - el.clientWidth - 1);
/** Zoom as prefs store it (`cleanPrefs` keeps two decimals), so a gesture's preview is the size its layout will have. */
const zoomStep = (z: number): number => Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z)) * 100) / 100;
/** How long a zoom gesture must rest before the pages are laid out and drawn sharp at the new size. */
const ZOOM_SETTLE_MS = 150;

/** A point a zoom gesture keeps under the pointer: on `page` as fractions of its box (outside 0..1 in a gap or margin),
 *  at (`vx`, `vy`) in the pane's client box. */
interface Focus { page: number; fx: number; fy: number; vx: number; vy: number }

/** The page box under a point in layout coordinates, or the nearest one when the point is in a gap or margin. */
function boxAt(l: Layout, x: number, y: number): PageBox {
  const dist = (b: PageBox) => Math.hypot(Math.max(b.x - x, 0, x - b.x - b.w), Math.max(b.y - y, 0, y - b.y - b.h));
  return l.boxes.reduce((a, b) => (dist(b) < dist(a) ? b : a));
}

function measure(el: HTMLElement): Pane {
  const cs = getComputedStyle(el);
  return { w: el.clientWidth, h: el.clientHeight, top: px(cs.scrollPaddingTop), right: px(cs.scrollPaddingRight), bottom: px(cs.scrollPaddingBottom), left: px(cs.scrollPaddingLeft) };
}

/** The part of the pane the layout lays pages out in. */
const inner = (p: Pane): Size => ({ w: Math.max(0, p.w - p.left - p.right), h: Math.max(0, p.h - p.top - p.bottom) });

/** The `count` pages nearest `centre` by page number (ties: the lower page). */
function nearestPages(centre: number, pages: number, count: number): Set<number> {
  const out = new Set<number>();
  for (let d = 0; out.size < Math.min(count, pages) && d <= pages; d++) {
    for (const p of [centre - d, centre + d]) if (p >= 1 && p <= pages && out.size < count) out.add(p);
  }
  return out;
}

/** A reading position: the page at the pane's leading edge (its top; its left when scrolling horizontally), how far into
 *  that page the edge is (`fy`, a fraction along the axis), and `d`, the remainder in px when the edge is outside that
 *  page: in a gap or margin, or inside its row above a shorter first page (along y, also from the row's start when the
 *  edge is at or before it: `Spot`). Along y, `alt` is the same edge measured on the reported page when that page is in
 *  the leading row but is not the anchor's (`readingAt`); `restore` uses it only on a layout that regroups that page's
 *  row, and only while that page is still the one reported (`spotFor`). */
interface Reading extends Spot { axis: "x" | "y"; alt?: AltSpot }

export function PageScroller({ doc, view, labels, gen, queue, onPage, onZoom, onShownZoom, onLink, find, study, over, overDrawn, forms, handle }: PageScrollerProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [pane, setPane] = useState<Pane | null>(null);
  const [sizes, setSizes] = useState<ReadonlyMap<number, Size>>(() => new Map());
  /** The newest sizes, including reports not rendered yet: the one place a reported size is compared with the stored one. */
  const sizesRef = useRef(sizes);
  /** What is mounted, as page numbers (`Shown`), and the document generation they were read in; kept only as often as
   *  the near pages or the centre page change. Page numbers, not a position: a position means something only on the
   *  layout it was measured on, page numbers on every layout, so the first render on a new layout keeps the pages the
   *  reader is on, and `refresh` corrects the set once the layout effect has placed the scroll. */
  const [shown, setShown] = useState<Shown & { gen: number }>(() => ({ gen, near: [], centre: 1 }));
  /** The newest `shown`, including one not rendered yet: what `refresh` compares with. */
  const shownRef = useRef(shown);
  const genRef = useRef(gen); genRef.current = gen;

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
  /** The view as of the last render, for event handlers set up once: the page count, spread and tool. */
  const viewRef = useRef(view); viewRef.current = view;
  /** A `scrollToPage` waiting for a layout that has the page. */
  const pending = useRef<{ page: number; pos?: PagePos; centre?: boolean } | null>(null);
  /** Where the last jump or restore left the pane: at that spot the reported page stands, whatever a fresh measure says. */
  const pin = useRef<{ top: number; left: number } | null>(null);
  /** The reading position on screen, kept by every scroll and every placement; put back whenever the layout changes. */
  const reading = useRef<Reading | null>(null);
  /** A scroll event has arrived and its page report has not run yet. */
  const reportDue = useRef(false);
  const onZoomRef = useRef(onZoom); onZoomRef.current = onZoom;
  const onShownZoomRef = useRef(onShownZoom); onShownZoomRef.current = onShownZoom;
  /** A presentation has its one zoom, fitted to the pane: a pinch or ctrl/⌘+wheel changes nothing there (and the browser's own is kept off). */
  const presentingRef = useRef(view.presenting); presentingRef.current = view.presenting;
  const onLinkRef = useRef(onLink); onLinkRef.current = onLink;
  /** One function for every page's links, so a new `onLink` from the parent does not re-render the pages. */
  const follow = useCallback((t: LinkTarget) => onLinkRef.current(t), []);
  /** The fit and zoom the view has now, for a gesture to tell whether its result changes anything. */
  const fitZoom = useRef({ fit: view.fit, zoom: view.zoom }); fitZoom.current = { fit: view.fit, zoom: view.zoom };
  /** A ctrl-wheel / pinch zoom under way: the pointer (viewport pixel from the pane's border box), the layout point the
   *  preview scales about, the zoom it started from (the size on screen) and the zoom it has reached, and the settle timer. */
  const gesture = useRef<{ vx: number; vy: number; x: number; y: number; base: number; zoom: number; timer?: ReturnType<typeof setTimeout> } | null>(null);
  /** A settled gesture's pointer, waiting for the layout at its zoom. Whatever is under it when that layout lands (the
   *  reader may have scrolled the preview since) is placed back under it. */
  const zoomFocus = useRef<{ vx: number; vy: number } | null>(null);
  /** That pointer's page point, noted when its layout is rendered: the layout effect places it. */
  const zoomPoint = useRef<Focus | null>(null);
  /** A page report held back while a preview is on, to be made once the pages are drawn as laid out. */
  const heldReport = useRef(false);
  /** The preview transform on `.pages` (scale `s` about layout point `x`, `y`) from a gesture until its layout lands. */
  const preview = useRef<{ x: number; y: number; s: number } | null>(null);

  const scrollPane = (): HTMLElement | null => hostRef.current?.parentElement ?? null;

  /** Pins as places, the light on going back (placeLight.ts): a rectangle on one page, in this document generation only. */
  const [lit, setLit] = useState<(PageRect & { out?: boolean; gen: number }) | null>(null);
  /** The words selected last on a page here. A press outside the pages (the More menu) can clear the document's selection
   *  before the place is kept, so it is remembered until the person selects again or clears it on the pages or the stage. */
  const picked = useRef<Range | null>(null);
  useEffect(() => {
    const host = hostRef.current?.ownerDocument;
    if (!host) return;
    const note = () => {
      const sel = host.getSelection?.(), el = hostRef.current, stage = scrollPane();
      if (!sel || !el || sel.rangeCount === 0) return;
      const r = sel.getRangeAt(0);
      if (!sel.isCollapsed && el.contains(r.startContainer)) picked.current = r.cloneRange();
      // A click on the pages or the stage round them clears it; one in the chrome or a menu does not.
      else if (sel.isCollapsed && stage?.contains(r.startContainer)) picked.current = null;
    };
    host.addEventListener("selectionchange", note);
    return () => host.removeEventListener("selectionchange", note);
  }, []);
  useEffect(() => { picked.current = null; setLit(null); }, [gen]);

  /** Layout coordinates of the pane's scroll origin: `.pages` may not start at the pane's own origin. */
  const origin = useCallback((): { x: number; y: number } => {
    const host = hostRef.current, el = scrollPane(), p = paneRef.current;
    if (!host || !el || !p) return { x: 0, y: 0 };
    const hr = host.getBoundingClientRect(), er = el.getBoundingClientRect();
    // A gesture's preview scale moves the box's rect by (1 − s) × its origin; where it is laid out is what counts here.
    const t = preview.current, tx = t ? t.x * (1 - t.s) : 0, ty = t ? t.y * (1 - t.s) : 0;
    // Offset of `.pages` from the pane's scrolled content origin, less the covered strip the layout does not see.
    return { x: hr.left - tx - er.left - el.clientLeft + el.scrollLeft - p.left, y: hr.top - ty - er.top - el.clientTop + el.scrollTop - p.top };
  }, []);

  /** Show `.pages` scaled by `s` about layout point (`x`, `y`), or (null) as laid out. */
  const setPreview = useCallback((t: { x: number; y: number; s: number } | null) => {
    const host = hostRef.current;
    preview.current = t;
    if (!host) return;
    host.style.transformOrigin = t ? `${t.x}px ${t.y}px` : "";
    host.style.transform = t ? `scale(${t.s})` : "";
  }, []);
  /** The layout point drawn at `seen`, a coordinate of `.pages` as on screen: under a preview scale they differ. */
  const unscaled = (seen: number, axis: "x" | "y"): number => {
    const t = preview.current;
    return t ? t[axis] + (seen - t[axis]) / t.s : seen;
  };
  // The layout point at the pane's top-left (inside its insets): what a reading, a report or the live window is measured from.
  const layoutTop = useCallback((el: HTMLElement): number => unscaled(el.scrollTop - origin().y, "y"), [origin]);
  const layoutLeft = useCallback((el: HTMLElement): number => unscaled(el.scrollLeft - origin().x, "x"), [origin]);
  /** The page point under viewport pixel (`vx`, `vy`) (from the pane's border box) on the layout and preview on screen. */
  const focusAt = useCallback((el: HTMLElement, l: Layout, vx: number, vy: number): Focus | null => {
    const p = paneRef.current, o = origin();
    if (!p || l.boxes.length === 0) return null;
    const x = unscaled(el.scrollLeft - o.x - p.left + vx, "x"), y = unscaled(el.scrollTop - o.y - p.top + vy, "y");
    const box = boxAt(l, x, y);
    return { page: box.page, fx: (x - box.x) / box.w, fy: (y - box.y) / box.h, vx, vy };
  }, [origin]);

  /** The reading position against the layout on screen. */
  const capture = useCallback((): Reading | null => {
    const el = scrollPane(), l = layoutRef.current;
    if (!el || !l || l.boxes.length === 0) return null;
    if (modeRef.current === "horizontal") return { axis: "x", ...spotAt(l, layoutLeft(el), "x") };
    return { axis: "y", ...readingAt(l, layoutTop(el), pageRef.current) };
  }, [layoutTop, layoutLeft]);

  // The layout is about to change: note the reading position exactly, against the layout still on screen. A pane resize
  // has already happened by now and may have clamped the scroll, so it keeps the position noted at the last scroll or placement.
  if (layout && layout !== layoutRef.current && pane === paneRef.current) reading.current = capture() ?? reading.current;
  // Note a settled gesture's point here too: what is under its pointer now, on the layout and preview still on screen (the reader
  // may have scrolled the preview since the gesture began). Once the new layout is committed it is too late: under the
  // preview's scale a shorter layout can end above the scroll position, and the browser clamps it before anything reads it.
  if (layout && layout !== layoutRef.current) {
    const el = scrollPane(), l = layoutRef.current, z = zoomFocus.current;
    zoomPoint.current = el && l && z ? focusAt(el, l, z.vx, z.vy) : null;
  }

  /** Re-derive the mounted pages and the centre page (live window, draw order) from where the pane is scrolled, on the
   *  layout on screen; re-render only when they change. */
  const refresh = useCallback(() => {
    const el = scrollPane(), l = layoutRef.current, p = paneRef.current;
    if (!el || !l || !p) return;
    const next = { gen: genRef.current, ...shownAt(l, layoutTop(el), layoutLeft(el), inner(p)) };
    if (next.gen === shownRef.current.gen && sameShown(next, shownRef.current)) return;
    shownRef.current = next;
    setShown(next);
  }, [layoutTop, layoutLeft]);

  /** Apply a waiting jump if the current layout has its page. */
  const applyPending = useCallback((): boolean => {
    const want = pending.current, el = scrollPane(), l = layoutRef.current;
    if (!want || !el || !l) return false;
    const box = l.boxes.find((b) => b.page === want.page);
    if (!box) return false;
    pending.current = null;
    const o = origin();
    const p = paneRef.current;
    const to = jumpOffsets(box, want.pos, modeRef.current, want.centre && p ? inner(p) : undefined);
    el.scrollTop = to.top + o.y;
    if (to.left !== undefined) el.scrollLeft = to.left + o.x;
    pin.current = { top: el.scrollTop, left: el.scrollLeft };
    // The jump supersedes any scroll not yet reported; its own scroll event lands on the pin and leaves this false.
    reportDue.current = false;
    reading.current = capture();
    return true;
  }, [origin, capture]);

  /** After a placement that is not a jump (a restore, a zoom gesture's): keep the reported page while it is on screen and
   *  pin the spot, so the placement's own scroll event changes nothing; otherwise report the page shown now. */
  const keepPage = useCallback((el: HTMLElement, l: Layout) => {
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
  }, [layoutTop, layoutLeft]);

  /** Put the reading position back after a layout change, keeping the reported page. */
  const restore = useCallback((el: HTMLElement, l: Layout, r: Reading) => {
    const to = restoredEdge(l, r, r.alt, pageRef.current, r.axis), axis = modeRef.current === "horizontal" ? "x" : "y";
    // A fraction along one axis means nothing along the other: a change of axis puts the page reported now at the
    // leading edge, or, when the new layout lacks it, the anchor's page.
    const at = (n: number) => l.boxes.find((b) => b.page === n);
    const box = (r.axis !== axis ? at(pageRef.current) : undefined) ?? at(to.page);
    // Page mode now showing another page: the jump that changed the page places the pane.
    if (!box) return;
    // Under a gesture's preview (a relayout while it is under way) the pane scrolls to where the point is drawn.
    const o = origin(), t = preview.current, drawn = (v: number, c: number) => (t ? c + (v - c) * t.s : v);
    if (axis === "x") el.scrollLeft = drawn(r.axis === "x" ? to.edge : box.x - PAD, t?.x ?? 0) + o.x;
    else el.scrollTop = drawn(r.axis === "y" ? to.edge : box.y - PAD, t?.y ?? 0) + o.y;
    keepPage(el, l);
  }, [origin, keepPage]);

  /** The one relayout that moves the reader on purpose: a settled zoom gesture's, which puts its point back under the
   *  pointer instead of the pane's top edge back where it was. False when the layout lacks the point's page (page mode
   *  has moved on), so the reading position is restored instead. The reported page is kept as after a restore. */
  const placeFocus = useCallback((el: HTMLElement, l: Layout, f: Focus): boolean => {
    const box = l.boxes.find((b) => b.page === f.page), p = paneRef.current;
    if (!box || !p) return false;
    // A layout point lies `origin() + inset + point` into the pane's scrolled content; scroll so it is `vx`, `vy` in.
    const o = origin();
    el.scrollTop = o.y + p.top + box.y + f.fy * box.h - f.vy;
    el.scrollLeft = o.x + p.left + box.x + f.fx * box.w - f.vx;
    keepPage(el, l);
    return true;
  }, [origin, keepPage]);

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

  // A `showMark` whose page had no mark drawn yet: it watches the pages until the mark is in, for a while. A move
  // of the reader's own (a scroll off the pin, a drag-pan, a ctrl/⌘+wheel or pinch zoom) drops it: the view is theirs now.
  const markWatch = useRef<{ stop(): void } | null>(null);
  const stopMarkWatch = () => { markWatch.current?.stop(); markWatch.current = null; };

  /** Report the page the pane shows now, unpinned: the reader has moved, so a waiting centre is dropped too. */
  const report = useCallback((el: HTMLElement) => {
    stopMarkWatch();
    const l = layoutRef.current, p = paneRef.current;
    if (!l || !p) return;
    pin.current = null;
    onPageRef.current(reportedPage(l, layoutTop(el), layoutLeft(el), inner(p), pageRef.current));
  }, [layoutTop, layoutLeft]);

  /** Make a report held back by a preview, now that the pages are drawn as laid out. */
  const releaseReport = useCallback(() => {
    const el = scrollPane();
    if (!heldReport.current || !el) return;
    heldReport.current = false;
    report(el);
  }, [report]);

  // Scrolling: note the reading position, report the current page and keep the mounted pages near the viewport. Under a
  // preview the reading is measured through its scale, but the report waits for the sharp layout: the page that counts
  // is the one the reader is left looking at.
  useEffect(() => {
    const el = scrollPane();
    if (!el) return;
    let raf = 0;
    const onScroll = () => {
      // Noted at once, not in the frame callback: a layout change before then must restore from where the pane is now.
      reading.current = capture() ?? reading.current;
      // The scroll a jump or restore causes lands on the pin; only a move away from it is the reader's to report.
      if (!atSpot(el, pin.current)) {
        reportDue.current = true;
        // A jump still waiting for its layout will set a pin of its own as it lands.
        if (!pending.current) stopMarkWatch();
      }
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        reportDue.current = false;
        refresh();
        if (atSpot(el, pin.current)) return;
        if (preview.current) heldReport.current = true;
        else report(el);
      });
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => { el.removeEventListener("scroll", onScroll); cancelAnimationFrame(raf); reportDue.current = false; };
  }, [refresh, capture, report]);

  /** Drop a zoom gesture, whether under way or settled and waiting for its layout, and its preview transform. */
  const dropGesture = useCallback(() => {
    clearTimeout(gesture.current?.timer);
    gesture.current = null;
    zoomFocus.current = null;
    heldReport.current = false;
    setPreview(null);
  }, [setPreview]);

  /** Settle a zoom gesture now: its zoom goes to `onZoom`. With `follow`, the layout at that zoom puts what is under the
   *  pointer then back under it. Without (a jump has taken over the position), the gesture, settled or not, gives up its
   *  point and preview at once and its layout keeps the reading position like any other. */
  const settleGesture = useCallback((follow: boolean) => {
    const g = gesture.current;
    clearTimeout(g?.timer);
    gesture.current = null;
    const zoom = g ? zoomStep(g.zoom) : null, now = fitZoom.current;
    // At the view's size already no layout will come (the preview is within rounding of it), so nothing waits for one.
    const relayout = zoom !== null && !(now.fit === "actual" && now.zoom === zoom);
    if (g && follow && relayout) zoomFocus.current = { vx: g.vx, vy: g.vy };
    else { zoomFocus.current = null; setPreview(null); releaseReport(); }
    if (zoom !== null && relayout) onZoomRef.current(zoom);
  }, [setPreview, releaseReport]);

  /** Jump to `page` (at `pos` on it, or its top): the one path for `scrollToPage` and the one-page wheel turn. A jump wins
   *  over a zoom gesture: the zoom reached so far is kept, but not its point, and the pages are drawn as laid out again
   *  before the jump measures them. It lands now if the layout has the page, else when the layout that has it comes, and
   *  that layout keeps the jump's page like any relayout. */
  const jump = useCallback((page: number, pos?: PagePos, centre?: boolean) => {
    stopMarkWatch();
    heldReport.current = false;
    settleGesture(false);
    pending.current = { page, pos, centre };
    applyPending();
  }, [settleGesture, applyPending]);

  /** Where the current find mark on `page` is, as fractions of the page's box, or null while none is drawn. */
  const markAt = (page: number, kind: MarkKind): PagePos | null => {
    const el = hostRef.current?.querySelector(`.page[data-page="${page}"]`), mark = el?.querySelector(MARK_OF[kind]);
    if (!el || !mark) return null;
    const pr = el.getBoundingClientRect(), mr = mark.getBoundingClientRect();
    if (!(pr.width > 0 && pr.height > 0)) return null;
    return { x: (mr.left + mr.width / 2 - pr.left) / pr.width, y: (mr.top + mr.height / 2 - pr.top) / pr.height };
  };
  const showMark = useCallback((page: number, kind: MarkKind = "find") => {
    const at = markAt(page, kind);
    if (at) { jump(page, at, true); return; }
    jump(page);
    const host = hostRef.current;
    if (!host || typeof MutationObserver === "undefined") return;
    const watch = new MutationObserver(() => {
      // Checked here too, not only on `scroll`: the mark can be drawn after the reader's move but before its scroll event.
      const el = scrollPane();
      if (el && !pending.current && !atSpot(el, pin.current)) { stopMarkWatch(); return; }
      const now = markAt(page, kind);
      if (now) jump(page, now, true); // which stops the watch
    });
    const timer = setTimeout(stopMarkWatch, MARK_WAIT_MS);
    watch.observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "data-current"] });
    markWatch.current = { stop: () => { watch.disconnect(); clearTimeout(timer); } };
  }, [jump]);
  useEffect(() => stopMarkWatch, []);

  // Ctrl/⌘+wheel, which is also how browsers report a trackpad pinch, zooms around the pointer. The pages scale at once by a
  // CSS transform about the point under the pointer, which so stays put; once the wheel has rested for ZOOM_SETTLE_MS the
  // zoom goes to `onZoom`, and the layout at that zoom drops the transform and places what is then under the pointer back
  // under it. Not passive, so it can keep the browser from zooming the whole app. A wheel without the modifier scrolls; in
  // one-page mode, pushed on past the end of the row shown, it turns to the neighbouring row instead.
  useEffect(() => {
    const el = scrollPane();
    if (!el) return;
    /** The swipe under way, for `wheelTurn`. */
    let swipe: WheelTurn | null = null;
    const turnRow = (e: WheelEvent) => {
      const v = viewRef.current;
      // Shift-wheel and mostly horizontal trackpad input are for panning the current page.
      if (modeRef.current !== "page" || e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
      const dir = e.deltaY > 0 ? 1 : -1;
      const to = stepPage(pageRef.current, dir, v.pages, "page", v.spread);
      // The first or last row has no neighbour that way: never at the limit, so the wheel only scrolls there.
      const atLimit = to !== pageRef.current && (dir > 0 ? el.scrollTop + el.clientHeight >= el.scrollHeight - 1 : el.scrollTop <= 1);
      const r = wheelTurn(swipe, { time: e.timeStamp, dir, atLimit });
      swipe = r.state;
      if (r.act === "pass") return;
      e.preventDefault();
      if (r.act === "hold") return;
      // A jump, as `scrollToPage` makes, reported as the page now: the new row's layout places it top first going on and
      // bottom first going back, so the wheel reads on from where it was.
      jump(to, dir > 0 ? undefined : { y: 1 });
      onPageRef.current(to);
    };
    const onWheel = (e: WheelEvent) => {
      // Only a plain wheel can turn a row: a ctrl/⌘+wheel returns into the zoom path below and never reaches `turnRow`.
      if (!e.ctrlKey && !e.metaKey) { turnRow(e); return; }
      e.preventDefault();
      if (presentingRef.current) return;
      stopMarkWatch();
      const l = layoutRef.current;
      if (!l || l.boxes.length === 0) return;
      let g = gesture.current;
      if (!g) {
        const er = el.getBoundingClientRect(), vx = e.clientX - er.left - el.clientLeft, vy = e.clientY - er.top - el.clientTop;
        const f = focusAt(el, l, vx, vy), box = f && l.boxes.find((b) => b.page === f.page);
        if (!f || !box) return;
        // The base is the size on screen, whatever fit made it: the page under the pointer's, as that is what is seen to scale.
        const shown = box.scale / CSS_PER_PT;
        g = gesture.current = { vx, vy, x: box.x + f.fx * box.w, y: box.y + f.fy * box.h, base: shown, zoom: shown };
      }
      // A line or page step (Firefox) counts as its height in pixels, so one notch scales about as much as a pixel wheel's.
      const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1);
      g.zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, g.zoom * Math.exp(-dy / 300)));
      const zoom = zoomStep(g.zoom);
      setPreview({ x: g.x, y: g.y, s: zoom / g.base });
      onShownZoomRef.current(zoom);
      clearTimeout(g.timer);
      g.timer = setTimeout(() => settleGesture(true), ZOOM_SETTLE_MS);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => { el.removeEventListener("wheel", onWheel); dropGesture(); };
  }, [setPreview, dropGesture, focusAt, settleGesture, jump]);

  // Drag to pan: the hand tool with the primary button, or the middle button with either tool (`shouldPan`). The pointer is
  // captured only once the press has gone past `DRAG_SLOP`, so a press that stays within it is an ordinary click: it reaches
  // links and the page as it would without the tool. The pan only scrolls the pane, so the scroll listener notes the
  // reading position and reports the page as for any scroll.
  // Every press ends: the release is heard on the window, not the pane, because a press still within the slop holds no
  // capture, and released outside the pane it would never reach it. A move with no button down (a release the page missed,
  // say over a frame or outside the browser) and a lost capture end it too, so no later hover pans and no later press is
  // turned away.
  useEffect(() => {
    const el = scrollPane();
    if (!el) return;
    let s: PanState | null = null, id = -1, swallow = false;
    const finish = (dragged: boolean) => {
      s = null;
      window.removeEventListener("pointerup", end, true);
      window.removeEventListener("pointercancel", end, true);
      el.classList.remove("panning");
      if (el.hasPointerCapture(id)) el.releasePointerCapture(id);
      // A drag is not a click: the click the release may fire in this task is dropped, and nothing after it.
      if (dragged) { swallow = true; setTimeout(() => { swallow = false; }, 0); }
    };
    const end = (e: PointerEvent) => { if (s && e.pointerId === id) finish(s.dragging); };
    const lost = (e: PointerEvent) => { if (s?.dragging && e.pointerId === id) finish(true); };
    const down = (e: PointerEvent) => {
      if (s || !shouldPan(viewRef.current.tool, e)) return;
      s = panStart(e, { left: el.scrollLeft, top: el.scrollTop });
      id = e.pointerId;
      window.addEventListener("pointerup", end, true);
      window.addEventListener("pointercancel", end, true);
    };
    const move = (e: PointerEvent) => {
      if (!s || e.pointerId !== id) return;
      if (e.buttons === 0) { finish(s.dragging); return; }
      const r = panMove(s, e);
      if (r.state.dragging && !s.dragging) { stopMarkWatch(); el.setPointerCapture(id); el.classList.add("panning"); }
      s = r.state;
      if (!s.dragging) return;
      el.scrollLeft = r.left;
      el.scrollTop = r.top;
    };
    // Cancelling `pointerdown` does not reliably stop the middle button's autoscroll; cancelling its `mousedown` does. The
    // primary button's press is left alone (a click must stay a click); the hand tool's CSS keeps text from selecting.
    const middle = (e: MouseEvent) => { if (e.button === 1) e.preventDefault(); };
    // A link or picture pressed under a pan would start a native drag-and-drop once the press moves; the pan has it instead.
    const dragStart = (e: DragEvent) => { if (s) e.preventDefault(); };
    const click = (e: MouseEvent) => { if (swallow) { swallow = false; e.preventDefault(); e.stopPropagation(); } };
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("lostpointercapture", lost);
    el.addEventListener("mousedown", middle);
    el.addEventListener("dragstart", dragStart);
    el.addEventListener("click", click, true);
    el.addEventListener("auxclick", click, true);
    return () => {
      if (s) finish(false);
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("lostpointercapture", lost);
      el.removeEventListener("mousedown", middle);
      el.removeEventListener("dragstart", dragStart);
      el.removeEventListener("click", click, true);
      el.removeEventListener("auxclick", click, true);
    };
  }, []);

  // A new document generation: forget the old sizes and position and start at the top, unless a jump is already waiting.
  const firstGen = useRef(gen);
  useLayoutEffect(() => {
    if (gen === firstGen.current) return;
    firstGen.current = gen;
    dropGesture();
    reading.current = null;
    pin.current = null;
    sizesRef.current = new Map();
    setSizes(sizesRef.current);
    const el = scrollPane();
    if (el && !pending.current) { el.scrollTop = 0; el.scrollLeft = 0; }
  }, [gen, dropGesture]);

  // After every layout: make it the one on screen, then apply a waiting jump or else put the reading position back (a
  // relayout from sizes, pane, zoom, fit, rotation, spread or scroll mode never moves the reader) — except the layout a
  // settled zoom gesture asked for, which puts the gesture's point back under the pointer; then note the position and
  // re-derive what is mounted.
  useLayoutEffect(() => {
    const el = scrollPane();
    if (!el || !layout || !pane) return;
    const changed = layoutRef.current !== null && layoutRef.current !== layout;
    // A settled gesture's point, as noted while this layout was rendered: from here on `.pages` has the new layout's size
    // under the old preview's scale, and the scroll position may already have been clamped to it.
    const settled = zoomFocus.current, focus = settled ? zoomPoint.current : null;
    zoomPoint.current = null;
    layoutRef.current = layout;
    paneRef.current = pane;
    modeRef.current = view.scroll;
    // The sharp layout replaces the gesture's preview in this same frame, before anything measures `.pages` again.
    if (settled) { zoomFocus.current = null; setPreview(null); }
    // A reader's scroll whose event has not come yet leaves the pane off the pin (a shrinking layout's clamp aside): the
    // restore below must not pin it as a spot of its own, or the move would go unreported and a waiting centre kept.
    const spot = pin.current;
    if (spot && !pending.current && !atSpot(el, spot) && !clampedFrom(el, spot)) { reportDue.current = true; stopMarkWatch(); }
    if (!applyPending() && changed && !(focus && placeFocus(el, layout, focus)) && reading.current) restore(el, layout, reading.current);
    reading.current = capture();
    if (settled) releaseReport();
    refresh();
  }, [layout, pane, view.scroll, applyPending, restore, placeFocus, setPreview, releaseReport, capture, refresh]);

  // The bar's percent: the reported page's size against actual size, after every layout or page change. A gesture under
  // way reports its own as it goes.
  useEffect(() => {
    const b = layout?.boxes.find((x) => x.page === view.page);
    if (b && !gesture.current) onShownZoomRef.current(b.scale / CSS_PER_PT);
  }, [layout, view.page]);

  const onSize = useCallback((page: number, s: Size) => {
    // A page mounting again reports the size it had: nothing changes. A new size changes the layout, and every layout
    // change keeps the reading position.
    const prev = sizesRef.current.get(page);
    if (prev && Math.abs(prev.w - s.w) < 0.5 && Math.abs(prev.h - s.h) < 0.5) return;
    sizesRef.current = new Map(sizesRef.current).set(page, s);
    setSizes(sizesRef.current);
  }, []);

  const where = useCallback((): { page: number; y: number; x?: number } | null => {
    const el = scrollPane(), l = layoutRef.current, p = paneRef.current;
    if (!el || !l || !p) return null;
    return viewPointAt(l, layoutTop(el), layoutLeft(el), inner(p), modeRef.current === "horizontal");
  }, [layoutTop, layoutLeft]);

  const selected = useCallback((): PageRect | null => {
    const r = picked.current, host = hostRef.current, el = scrollPane();
    if (!r || !host || !el || r.collapsed) return null;
    const start = r.startContainer, at = (start instanceof Element ? start : start.parentElement)?.closest<HTMLElement>(".page[data-page]");
    const page = Number(at?.dataset.page);
    if (!at || !host.contains(at) || !Number.isInteger(page) || page < 1) return null;
    const box = (b: DOMRect) => ({ left: b.left, top: b.top, width: b.width, height: b.height });
    return rectOnPage(Array.from(r.getClientRects(), box), box(at.getBoundingClientRect()), page, viewRef.current.rotation, box(el.getBoundingClientRect()));
  }, []);
  const light = useCallback((next: (PageRect & { out?: boolean }) | null) => { setLit(next ? { ...next, gen: genRef.current } : null); }, []);
  // The live selection on a page, as a Range: the last one picked, if the page still holds it.
  const pickedOnPage = useCallback((): { r: Range; at: HTMLElement; page: number } | null => {
    const r = picked.current, host = hostRef.current;
    if (!r || !host || r.collapsed) return null;
    const start = r.startContainer, at = (start instanceof Element ? start : start.parentElement)?.closest<HTMLElement>(".page[data-page]");
    const page = Number(at?.dataset.page);
    if (!at || !host.contains(at) || !Number.isInteger(page) || page < 1) return null;
    return { r, at, page };
  }, []);
  const excerpt = useCallback((): { page: number; rects: Box[]; quote: string } | null => {
    const on = pickedOnPage();
    if (!on) return null;
    const box = (b: DOMRect) => ({ left: b.left, top: b.top, width: b.width, height: b.height });
    // Only the boxes on the page the words start on: a selection running on keeps its words, and is lit where it starts.
    const r = wholeWords(on.r), rects = lineBoxes(Array.from(r.getClientRects(), box), box(on.at.getBoundingClientRect()));
    const quote = rangeText(r);
    return quote.trim() ? { page: on.page, rects, quote } : null;
  }, [pickedOnPage]);
  const selectionEnd = useCallback((): { x: number; y: number; top: number } | null => {
    const on = pickedOnPage();
    if (!on) return null;
    const rects = Array.from(on.r.getClientRects()).filter((b) => b.width > 0 && b.height > 0);
    const last = rects.at(-1), first = rects[0];
    return last && first ? { x: last.right, y: last.bottom, top: first.top } : null;
  }, [pickedOnPage]);

  useLayoutEffect(() => {
    handle({ scrollToPage: (page, pos) => jump(page, pos), showMark, where, selected, light, excerpt, selectionEnd });
    return () => handle(null);
  }, [handle, jump, showMark, where, selected, light, excerpt, selectionEnd]);

  // Every page gets the same find object, so a step re-marks only the pages whose current hit changes.
  const fq = find?.query ?? "", fOpts = find?.opts, hitPage = find?.hit?.page ?? 0, hitOrdinal = find?.hit?.ordinal ?? -1;
  const pageFind = useMemo<PageFind | null>(() => (fq && fOpts ? { query: fq, opts: fOpts, current: null } : null), [fq, fOpts]);
  const hitFind = useMemo<PageFind | null>(() => (fq && fOpts && hitOrdinal >= 0 ? { query: fq, opts: fOpts, current: hitOrdinal } : null), [fq, fOpts, hitOrdinal]);
  const passage = find?.passage;
  const litFind = useMemo<PageFind | null>(() => (passage && fOpts ? { query: "", opts: fOpts, current: null, passage } : null), [passage, fOpts]);
  const tail = passage?.tail;
  const tailFind = useMemo<PageFind | null>(() => (tail && fOpts ? { query: "", opts: fOpts, current: null, passage: tail } : null), [tail, fOpts]);

  const p = pane;
  if (!layout || !p) return <div class="pages" ref={hostRef} data-mini-region="off" />;

  // Page numbers, so they hold on this render's layout whichever one they were read on; nothing of another document's.
  const ours = shown.gen === gen ? shown : null;
  const near = new Set(ours?.near);
  // Drawing follows what is on screen, not the reported page: in a window showing many pages they can be far apart.
  const centre = ours?.centre ?? 1;
  const live = nearestPages(centre, view.pages, LIVE_PAGES);
  const labelOf = (n: number): string => labels?.[n - 1] || String(n);
  // The kept place's rectangle over its page, from the layout's own box so it follows zoom; only on the page turned as it was.
  const litBox = lit && lit.gen === gen && lit.rot === view.rotation ? layout.boxes.find((b) => b.page === lit.page) : undefined;
  const empty = (b: PageBox) => (
    <div key={b.page} class="page" data-page={b.page} role="group" aria-label={`Page ${labelOf(b.page)}`} style={boxStyle(b) as never} />
  );

  return (
    <div class="pages" ref={hostRef} data-mini-region="off" data-tool={view.tool}
      style={{ width: `${layout.width}px`, height: `${layout.height}px`, margin: `${p.top}px ${p.right}px ${p.bottom}px ${p.left}px` }}>
      {layout.boxes.map((b) => near.has(b.page)
        ? <PageView key={b.page} doc={doc} box={b} rotation={view.rotation} live={live.has(b.page)} label={labelOf(b.page)}
            queue={queue} gen={gen} priority={Math.abs(b.page - centre)} onSize={onSize} onLink={follow}
            find={litFind && b.page === passage?.page ? litFind : tailFind && b.page === tail?.page ? tailFind : b.page === hitPage ? hitFind : pageFind} over={overDrawn} forms={forms} />
        : empty(b))}
      {study && study.marks.length > 0 && <StudyLayer layout={layout} near={near} study={study} rotation={view.rotation} />}
      {over && layout.boxes.map((b) => (near.has(b.page) ? over(b) : null))}
      {lit && litBox && (
        <div class="placeLit" aria-hidden="true" data-place-lit={lit.out ? "out" : "on"}
          style={{ left: `${litBox.x + lit.x * litBox.w}px`, top: `${litBox.y + lit.y * litBox.h}px`, width: `${lit.w * litBox.w}px`, height: `${lit.h * litBox.h}px` }} />
      )}
    </div>
  );
}

/**
 * Study (Labs): each kept excerpt's lines, softly tinted over its page (they take no press, so the words stay selectable),
 * and a dot in the page's margin at the start of its first line (a teammate's: at its end) that opens its card. Drawn from the layout's own boxes, so they
 * follow zoom; only on pages near the view.
 */
function StudyLayer({ layout, near, study, rotation }: { layout: Layout; near: ReadonlySet<number>; study: ScrollerStudy; rotation: Rotation }) {
  const boxes = new Map(layout.boxes.map((b) => [b.page, b]));
  return (
    <>
      {study.marks.map((m) => {
        const b = boxes.get(m.page);
        const first = m.rects[0];
        if (!b || !near.has(m.page) || !first) return null;
        const dot = dotAt(first, b, rotation, m.peer?.slot, m.rects);
        return (
          <div key={m.id} class="studyMarks" data-hue={m.peer ? undefined : m.hue} data-peer-hue={m.peer?.hue} data-turned={m.peer && rotation ? rotation : undefined} data-focused={m.focused ? "" : undefined} data-covered={m.covered ? "" : undefined}>
            {m.rects.map((r, i) => (
              <div key={i} class="studyMark" aria-hidden="true"
                style={{ left: `${b.x + r.x * b.w}px`, top: `${b.y + r.y * b.h}px`, width: `${r.w * b.w}px`, height: `${r.h * b.h}px` }} />
            ))}
            <button type="button" class="studyDot" aria-label={m.label} title={m.label} data-strength={m.strength}
              style={{ left: `${b.x + dot.x}px`, top: `${b.y + dot.y}px` }}
              onClick={(e) => { e.stopPropagation(); study.onPick(m.id); }}>{m.peer && <span class="peer-glyph" aria-hidden="true">{m.peer.glyph}</span>}</button>
          </div>
        );
      })}
    </>
  );
}
