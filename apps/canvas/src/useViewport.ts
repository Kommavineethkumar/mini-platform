// Where the board is scrolled to and how far it is zoomed. The painter reads the ref on every
// frame; the rendered copy (`vp`) follows it after a short debounce, so a wheel gesture repaints
// the canvas at once without re-rendering the whole app on every tick.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Layout } from "./spatial";
import type { Pt, Viewport } from "./tools";

export const ZOOM_MIN = 0.1, ZOOM_MAX = 8, VP_DEBOUNCE_MS = 100;
export const HOME: Viewport = { x: -40, y: -40, zoom: 1 };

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
  /** The viewport as painted, always current. */
  vpRef: { current: Viewport };
  setViewport(v: Viewport, immediate?: boolean): void;
  /** Zoom by `factor`, keeping the canvas point under stage point `p` where it is. */
  zoomAt(p: Pt, factor: number, immediate?: boolean): void;
  /** Zoom by `factor` about the middle of the stage. */
  zoomBy(factor: number): void;
  /** Show the whole board, never zoomed in past 1; an empty board goes HOME. */
  fit(): void;
  onWheel(e: WheelEvent): void;
}

export function useViewport(host: ViewportHost): ViewportApi {
  const [vp, setVp] = useState<Viewport>(HOME);
  const vpRef = useRef<Viewport>(HOME);
  const vpTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (vpTimer.current !== null) { clearTimeout(vpTimer.current); vpTimer.current = null; }
  }, []);

  const setViewport = (v: Viewport, immediate = false) => {
    const zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, v.zoom));
    vpRef.current = { ...v, zoom };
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
  const zoomBy = (factor: number) => { const s = host.stageRef.current; zoomAt({ x: (s?.clientWidth ?? 0) / 2, y: (s?.clientHeight ?? 0) / 2 }, factor, true); };
  const fit = () => {
    const s = host.stageRef.current, layout = host.layout();
    const w = s?.clientWidth ?? 0, h = s?.clientHeight ?? 0;
    if (!layout.doc.size || !w || !h) { setViewport(HOME, true); return; }
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const id of layout.doc.keys()) { const b = layout.bounds(id); if (!b) continue; x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
    // A teammate's newer shapes may be kept in the document without anything this build can draw.
    if (x0 === Infinity) { setViewport(HOME, true); return; }
    const zoom = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.min((w - 80) / Math.max(1, x1 - x0), (h - 80) / Math.max(1, y1 - y0), 1)));
    setViewport({ zoom, x: (x0 + x1) / 2 - w / 2 / zoom, y: (y0 + y1) / 2 - h / 2 / zoom }, true);
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const v = vpRef.current;
    if (e.ctrlKey || e.metaKey) { zoomAt(host.local(e), Math.exp(-e.deltaY * 0.01)); return; }
    // Like Mini's Shell, map a line to 16 CSS pixels. A page moves by the visible span of that axis.
    const mode = e.deltaMode;
    const line = mode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
    const page = mode === WheelEvent.DOM_DELTA_PAGE ? host.stageRef.current : null;
    const dx = e.deltaX * (page?.clientWidth || line), dy = e.deltaY * (page?.clientHeight || line);
    setViewport({ ...v, x: v.x + dx / v.zoom, y: v.y + dy / v.zoom });
  };
  return { vp, vpRef, setViewport, zoomAt, zoomBy, fit, onWheel };
}
