// Where the board is scrolled to and how far it is zoomed. The painter reads the ref on every
// frame; the rendered copy (`vp`) follows it after a short debounce, so a wheel gesture repaints
// the canvas at once without re-rendering the whole app on every tick.
//
// Zoom buttons, zoom keys and Zoom to fit ease the picture to where they send it (motion.ts). The viewport itself
// (`vpRef`, `vp`) is at the destination at once, so everything that reads it (hit-testing, places, labels) sees where
// the board is going; only what is painted (`shownRef`) travels there. A wheel, a pinch, a pan or a press on the board
// ends the easing on the spot, and with reduced motion there is none. A new destination while the picture is still on
// its way starts from where the picture is, and keeps moving rather than stopping first (it eases out from there).
import { platformKind, reducedMotion } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { easeOutCubic, sameView, tweenViewport, ZOOM_EASE_MS } from "./motion";
import { crowdedPart, worldBounds } from "./fit";
import type { Rect } from "./model";
import { intersects, type Layout } from "./spatial";
import type { Pt, Viewport } from "./tools";
import { restAtActual, WHEEL_REST_MS, wheelZoom } from "./wheelZoom";

export const ZOOM_MIN = 0.1, ZOOM_MAX = 8, VP_DEBOUNCE_MS = 100;
export const HOME: Viewport = { x: -40, y: -40, zoom: 1 };

/** How `easeTo` moves: how long it takes, its curve, and whether a press ends it (presenting: a press is Next). */
export interface EaseHow {
  ms?: number;
  curve?: (t: number) => number;
  keepOnPress?: boolean;
  /** How far down the page the stage itself goes with this change, in screen pixels: the picture sets off from where it is seen, not from where the stage carries it. */
  stageBy?: number;
}

/** What the hook needs from the app. All of it is read when a call is made, never at render. */
export interface ViewportHost {
  stageRef: { current: HTMLDivElement | null };
  layout: () => Layout;
  /** Ask for a repaint. */
  invalidate: () => void;
  /** A mouse event's position in stage pixels. */
  local: (e: MouseEvent) => Pt;
}

export interface ViewportApi {
  /** The rendered viewport: up to `VP_DEBOUNCE_MS` behind `vpRef` during a gesture. */
  vp: Viewport;
  /** The viewport as it is, always current: what hit-testing and everything else reads. */
  vpRef: { current: Viewport };
  /** What is painted: `vpRef` itself, except while the view eases to it after a zoom button, key or Zoom to fit. */
  shownRef: { current: Viewport };
  setViewport(v: Viewport, immediate?: boolean): void;
  /** Zoom by `factor`, keeping the canvas point under stage point `p` where it is. */
  zoomAt(p: Pt, factor: number, immediate?: boolean): void;
  /** Zoom by `factor` about the middle of the stage, easing there. */
  zoomBy(factor: number): void;
  /** Go to `v`, easing the picture there as Zoom to fit does (none with reduced motion). */
  easeTo(v: Viewport, how?: EaseHow): void;
  /** Show the whole board, never zoomed in past 1, easing there; an empty board goes HOME. */
  fit(): void;
  onWheel(e: WheelEvent): void;
}

export function useViewport(host: ViewportHost): ViewportApi {
  const [vp, setVp] = useState<Viewport>(HOME);
  const vpRef = useRef<Viewport>(HOME);
  const shownRef = useRef<Viewport>(HOME);
  const vpTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The easing in progress: its animation frame, and what ends it early. */
  const ease = useRef<{ frame: number; stop: () => void } | null>(null);
  /** End the easing where it is going: what is painted is the viewport again. */
  const settle = () => {
    const e = ease.current;
    if (!e) return;
    ease.current = null;
    e.stop();
    shownRef.current = vpRef.current;
    host.invalidate();
  };
  useEffect(() => () => {
    if (vpTimer.current !== null) { clearTimeout(vpTimer.current); vpTimer.current = null; }
    const e = ease.current;
    ease.current = null;
    e?.stop();
  }, []);

  const setViewport = (v: Viewport, immediate = false) => {
    // A view of nowhere (from a shape whose place is no number to work with) could not be panned or zoomed out of.
    if (![v.x, v.y, v.zoom].every(Number.isFinite)) return;
    settle();
    const zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, v.zoom));
    vpRef.current = { ...v, zoom };
    shownRef.current = vpRef.current;
    host.invalidate();
    if (vpTimer.current !== null) {
      clearTimeout(vpTimer.current);
      vpTimer.current = null;
    }
    if (immediate) {
      setVp(vpRef.current);
    } else {
      vpTimer.current = setTimeout(() => {
        vpTimer.current = null;
        setVp(vpRef.current);
      }, VP_DEBOUNCE_MS);
    }
  };
  const zoomAt = (p: Pt, factor: number, immediate = false) => {
    const v = vpRef.current, zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, v.zoom * factor));
    setViewport({ zoom, x: v.x + p.x / v.zoom - p.x / zoom, y: v.y + p.y / v.zoom - p.y / zoom }, immediate);
  };
  /** Go to `v` at once, and let the picture ease there from where it is now. */
  const easeTo = (v: Viewport, how: EaseHow = {}) => {
    const moving = ease.current !== null;
    const was = shownRef.current, from = how.stageBy ? { ...was, y: was.y + how.stageBy / was.zoom } : was, s = host.stageRef.current, w = s?.clientWidth ?? 0, h = s?.clientHeight ?? 0;
    setViewport(v, true);
    const to = vpRef.current;
    const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : null;
    const caf = typeof cancelAnimationFrame === "function" ? cancelAnimationFrame : null;
    if (!raf || !caf || typeof window === "undefined" || !w || !h || reducedMotion() || sameView(from, to)) return;
    const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());
    const start = now(), ms = how.ms ?? ZOOM_EASE_MS;
    // Already on its way: keep going (fast at first) instead of slowing to a stop and starting again.
    const curve = moving ? easeOutCubic : how.curve ?? easeOutCubic;
    // A press anywhere is a new gesture: the picture is where the board is before it lands.
    const onPress = () => settle();
    const press = !how.keepOnPress;
    const step = () => {
      const e = ease.current;
      if (!e) return;
      const t = (now() - start) / ms;
      if (t >= 1 || vpRef.current !== to) { settle(); return; }
      shownRef.current = tweenViewport(from, to, curve(t), w, h);
      host.invalidate();
      e.frame = raf(step);
    };
    const e = { frame: 0, stop: () => { caf(e.frame); if (press) window.removeEventListener("pointerdown", onPress, true); } };
    ease.current = e;
    if (press) window.addEventListener("pointerdown", onPress, true);
    shownRef.current = from;
    host.invalidate();
    e.frame = raf(step);
  };
  const zoomBy = (factor: number) => {
    const s = host.stageRef.current, p = { x: (s?.clientWidth ?? 0) / 2, y: (s?.clientHeight ?? 0) / 2 };
    const v = vpRef.current, zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, v.zoom * factor));
    easeTo({ zoom, x: v.x + p.x / v.zoom - p.x / zoom, y: v.y + p.y / v.zoom - p.y / zoom });
  };
  const fit = () => {
    const s = host.stageRef.current, layout = host.layout();
    const w = s?.clientWidth ?? 0, h = s?.clientHeight ?? 0;
    if (!layout.doc.size || !w || !h) { easeTo(HOME); return; }
    const all = layout.totalBounds();
    // A teammate's newer shapes may be kept in the document without anything this build can draw.
    if (!all) { easeTo(HOME); return; }
    const zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.min((w - 80) / Math.max(1, all.w), (h - 80) / Math.max(1, all.h), 1)));
    const at = (r: Rect) => ({ zoom, x: r.x + r.w / 2 - w / 2 / zoom, y: r.y + r.h / 2 - h / 2 / zoom });
    let to = at(all);
    // Shapes farther apart than the board zooms out: the middle of them can be a view of nothing at all.
    if (w / zoom < all.w || h / zoom < all.h) {
      const view = { x: to.x, y: to.y, w: w / zoom, h: h / zoom };
      if (!layout.seen(view).some((id) => { const b = worldBounds(layout, id); return b && intersects(b, view); })) to = at(crowdedPart(layout, layout.doc.keys()) ?? all);
    }
    easeTo(to);
  };
  /** The zoom under way with the wheel or a pinch on a trackpad: where it began, how far it has really gone while the view rests at 100%, and the view it left. */
  const wheeling = useRef<{ from: number; raw: number; at: number; view: Viewport } | null>(null);
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const v = vpRef.current;
    if (e.ctrlKey || e.metaKey) {
      const was = wheeling.current, at = performance.now(), on = was && was.view === v && at - was.at < WHEEL_REST_MS ? was : null;
      const from = on?.from ?? v.zoom, raw = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, (on?.raw ?? v.zoom) * wheelZoom(e.deltaY, platformKind()))), zoom = restAtActual(raw, from), p = host.local(e);
      // The board point under the pointer stays under it.
      setViewport({ zoom, x: v.x + p.x / v.zoom - p.x / zoom, y: v.y + p.y / v.zoom - p.y / zoom });
      wheeling.current = { from, raw, at, view: vpRef.current };
      return;
    }
    // Like Mini's Shell, map a line to 16 CSS pixels. A page moves by the visible span of that axis.
    const mode = e.deltaMode;
    const line = mode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
    const page = mode === WheelEvent.DOM_DELTA_PAGE ? host.stageRef.current : null;
    const dx = e.deltaX * (page?.clientWidth || line), dy = e.deltaY * (page?.clientHeight || line);
    setViewport({ ...v, x: v.x + dx / v.zoom, y: v.y + dy / v.zoom });
  };
  return { vp, vpRef, shownRef, setViewport, zoomAt, zoomBy, easeTo, fit, onWheel };
}
