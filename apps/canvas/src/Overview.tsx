// The overview: a small picture of the whole board in the bottom corner, with the part on screen outlined, so a person
// who has panned or zoomed in knows where they are. It shows only while some of the board is out of view: an empty or
// small board stays clean. A click in it glides the view there (as Zoom to fit does); a drag moves the view with the hand.
//
// It is painted on its own small canvas right after the board is (useDrawLoop.ts `afterPaint`), and only when the
// picture it shows changed: the view, the board, the stage's size or the theme. The board's hit-testing, exports and
// pictures never see it. Turned off in More, or with "Hide overview" in the command menu; the choice stays on this device.
import type { JSX } from "preact";
import { useRef, useState } from "preact/hooks";
import { worldBounds } from "./fit";
import { isConnector, type Doc, type Rect } from "./model";
import type { Palette } from "./render";
import type { Layout } from "./spatial";
import type { Pt, Viewport } from "./tools";

/** Where the choice is kept on this device. Absent means on. */
export const OVERVIEW_KEY = "canvas.overview";
/** The overview's size in CSS pixels, and the room left around the board inside it. */
export const OVERVIEW_W = 168, OVERVIEW_H = 112, OVERVIEW_PAD = 6;
/** A press that moves less than this is a click, not a drag. */
const CLICK_SLOP = 3;

export function readOverviewOn(): boolean {
  try { return globalThis.localStorage?.getItem(OVERVIEW_KEY) !== "off"; } catch { return true; }
}
function keepOverviewOn(on: boolean): void {
  try {
    if (on) globalThis.localStorage?.removeItem(OVERVIEW_KEY);
    else globalThis.localStorage?.setItem(OVERVIEW_KEY, "off");
  } catch { /* kept for this visit only */ }
}

/** The part of the board a `w` by `h` stage shows at `v`. */
export function viewRect(v: Viewport, w: number, h: number): Rect {
  return { x: v.x, y: v.y, w: w / v.zoom, h: h / v.zoom };
}

/** Whether some of `content` is out of `view`, by more than about a screen pixel at `zoom`. */
export function contentBeyond(content: Rect | null, view: Rect, zoom: number): boolean {
  if (!content) return false;
  const e = 1 / Math.max(1e-6, zoom);
  return content.x < view.x - e || content.y < view.y - e || content.x + content.w > view.x + view.w + e || content.y + content.h > view.y + view.h + e;
}

/** From world to overview pixels: `(p - origin) * scale + offset`. */
export interface OverviewMap { scale: number; x: number; y: number; ox: number; oy: number }

/** The map that fits both the board and the part on screen into the overview, centred, with `pad` around. */
export function overviewMap(content: Rect, view: Rect, w = OVERVIEW_W, h = OVERVIEW_H, pad = OVERVIEW_PAD): OverviewMap {
  const x0 = Math.min(content.x, view.x), y0 = Math.min(content.y, view.y);
  const x1 = Math.max(content.x + content.w, view.x + view.w), y1 = Math.max(content.y + content.h, view.y + view.h);
  const ww = Math.max(1, x1 - x0), wh = Math.max(1, y1 - y0);
  const scale = Math.min(Math.max(1, w - pad * 2) / ww, Math.max(1, h - pad * 2) / wh);
  return { scale, x: x0, y: y0, ox: (w - ww * scale) / 2, oy: (h - wh * scale) / 2 };
}
/** Whether the system forces its own colours (a Windows contrast theme). Pixels on a canvas are not adjusted by it. */
export function forcedColours(): boolean {
  try { return globalThis.matchMedia?.("(forced-colors: active)").matches ?? false; } catch { return false; }
}

/**
 * The colours the overview paints with. The theme's muted and accent colours can vanish on the system's background
 * under forced colours, so there the shapes take the text colour and the part on screen the highlight colour.
 */
export function overviewInks(pal: Pick<Palette, "muted" | "accent">, forced: boolean): { shape: string; view: string } {
  return forced ? { shape: "CanvasText", view: "Highlight" } : { shape: pal.muted, view: pal.accent };
}

export const toMini = (m: OverviewMap, p: Pt): Pt => ({ x: (p.x - m.x) * m.scale + m.ox, y: (p.y - m.y) * m.scale + m.oy });
export const toWorld = (m: OverviewMap, p: Pt): Pt => ({ x: (p.x - m.ox) / m.scale + m.x, y: (p.y - m.oy) / m.scale + m.y });

/** The viewport at `v`'s zoom with world point `c` in the middle of a `w` by `h` stage. */
export function centredOn(c: Pt, v: Viewport, w: number, h: number): Viewport {
  return { zoom: v.zoom, x: c.x - w / 2 / v.zoom, y: c.y - h / 2 / v.zoom };
}

/** What the overview draws of a board: each shape's box (frames outlined), and the box around all of them. */
interface Content { doc: Doc; boxes: { r: Rect; frame: boolean }[]; all: Rect | null }
function contentOf(layout: Layout): Content {
  const { doc, tree } = layout, hidden = layout.hidden, boxes: Content["boxes"] = [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const id of tree.order) {
    const s = doc.get(id);
    if (!s || isConnector(s) || hidden.has(id)) continue;
    const r = worldBounds(layout, id);
    if (!r) continue;
    boxes.push({ r, frame: s.kind === "frame" });
    x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h);
  }
  return { doc, boxes, all: boxes.length ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null };
}

export interface OverviewHost {
  layout: () => Layout;
  /** What the board shows now: the view easing somewhere, as painted. */
  shown: () => Viewport;
  /** Where the view is (or is going). */
  viewport: () => Viewport;
  stage: () => HTMLElement | null;
  palette: () => Palette | null;
  setViewport: (v: Viewport, immediate?: boolean) => void;
  easeTo: (v: Viewport) => void;
}

export interface OverviewApi {
  /** The person wants it (More, or the command menu). It still shows only when some of the board is out of view. */
  on: boolean;
  set(on: boolean): void;
  /** Some of the board has been out of view: the overview is on screen (faded out while the board fits). */
  needed: boolean;
  /** Paint it if what it shows changed. The draw loop calls this after each paint of the board. */
  paint(): void;
  /** For `BoardOverview`. */
  canvasRef: { current: HTMLCanvasElement | null };
  boxRef: { current: HTMLDivElement | null };
  /** The box's ref: paints the first picture once it is on screen. */
  mounted: (el: HTMLDivElement | null) => void;
  handlers: Pick<JSX.HTMLAttributes<HTMLCanvasElement>, "onPointerDown" | "onPointerMove" | "onPointerUp" | "onPointerCancel" | "onLostPointerCapture">;
}

interface Painted { layout: Layout; doc: Doc; v: Viewport; w: number; h: number; dpr: number; pal: Palette; forced: boolean; canvas: HTMLCanvasElement | null }
interface Drag { id: number; map: OverviewMap; from: Pt; grab: Pt; inside: boolean; moved: boolean }

export function useOverview(host: OverviewHost): OverviewApi {
  const [on, setOn] = useState(readOverviewOn);
  /** Some of the board has been out of view since this board was opened: the overview is on screen, if only faded out. */
  const [needed, setNeeded] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const live = useRef(host);
  live.current = host;
  const last = useRef<Painted | null>(null);
  const content = useRef<Content | null>(null);
  const map = useRef<OverviewMap | null>(null);
  const drag = useRef<Drag | null>(null);

  const paint = () => {
    const h = live.current, c = canvasRef.current, box = boxRef.current, stage = h.stage(), pal = h.palette();
    if (!stage || !pal) return;
    const layout = h.layout(), v = h.shown(), w = stage.clientWidth, sh = stage.clientHeight;
    const dpr = (typeof window !== "undefined" && window.devicePixelRatio) || 1;
    const forced = forcedColours();
    const was = last.current;
    if (was && was.layout === layout && was.doc === layout.doc && was.v.x === v.x && was.v.y === v.y && was.v.zoom === v.zoom
      && was.w === w && was.h === sh && was.dpr === dpr && was.pal === pal && was.forced === forced && was.canvas === c) return;
    last.current = { layout, doc: layout.doc, v, w, h: sh, dpr, pal, forced, canvas: c };
    if (content.current?.doc !== layout.doc) content.current = contentOf(layout);
    const all = content.current.all, view = viewRect(v, w, sh);
    // While a drag is under way the overview keeps the map it started with, so the board stays still under the hand.
    const showing = !!drag.current || (!!w && !!sh && contentBeyond(all, view, v.zoom));
    // Not on screen until it is first needed, so a board that fits has nothing extra in it.
    if (!box || !c) { if (showing && !needed) setNeeded(true); return; }
    if (showing) box.setAttribute("data-shown", ""); else box.removeAttribute("data-shown");
    if (!showing || !all) return;
    const m = drag.current?.map ?? overviewMap(all, view);
    map.current = m;
    const bw = Math.round(OVERVIEW_W * dpr), bh = Math.round(OVERVIEW_H * dpr);
    if (c.width !== bw || c.height !== bh) { c.width = bw; c.height = bh; }
    const g = c.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, OVERVIEW_W, OVERVIEW_H);
    g.lineWidth = 1;
    const ink = overviewInks(pal, forced);
    for (const b of content.current.boxes) {
      const p = toMini(m, b.r), bw2 = Math.max(1, b.r.w * m.scale), bh2 = Math.max(1, b.r.h * m.scale);
      if (b.frame) { g.globalAlpha = 0.6; g.strokeStyle = ink.shape; g.strokeRect(p.x + 0.5, p.y + 0.5, bw2, bh2); }
      else { g.globalAlpha = 0.4; g.fillStyle = ink.shape; g.fillRect(p.x, p.y, bw2, bh2); }
    }
    const vp = toMini(m, view), vw = view.w * m.scale, vh = view.h * m.scale;
    g.globalAlpha = 0.25; g.fillStyle = ink.view; g.fillRect(vp.x, vp.y, vw, vh);
    g.globalAlpha = 1; g.lineWidth = 1.5; g.strokeStyle = ink.view; g.strokeRect(vp.x, vp.y, vw, vh);
  };
  /** Paint again whatever the last paint saw: the map may change once a drag lets go, or the canvas is new. */
  const repaint = () => { last.current = null; paint(); };

  // Turned on, or shown again after a presentation: the overview is new and needs its first picture. The box's ref is
  // set after its canvas's, so by then both are there.
  const mounted = useRef((el: HTMLDivElement | null) => {
    boxRef.current = el;
    if (!el) return;
    // Read its style once while it is still faded out, so it fades in rather than popping.
    void el.offsetWidth;
    repaintRef.current();
  }).current;
  const repaintRef = useRef(repaint);
  repaintRef.current = repaint;

  const local = (e: PointerEvent): Pt => {
    const r = canvasRef.current?.getBoundingClientRect();
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
  };
  const stageSize = () => { const s = live.current.stage(); return { w: s?.clientWidth ?? 0, h: s?.clientHeight ?? 0 }; };
  const handlers: OverviewApi["handlers"] = {
    onPointerDown: (e) => {
      const m = map.current;
      if (e.button !== 0 || !m) return;
      e.preventDefault();
      e.stopPropagation();
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* a pointer that is already gone */ }
      const p = local(e), at = toWorld(m, p), { w, h } = stageSize(), view = viewRect(live.current.viewport(), w, h);
      const inside = at.x >= view.x && at.x <= view.x + view.w && at.y >= view.y && at.y <= view.y + view.h;
      // Grabbing the outline moves it from where it was taken; a press elsewhere brings its middle there.
      const grab = inside ? { x: at.x - (view.x + view.w / 2), y: at.y - (view.y + view.h / 2) } : { x: 0, y: 0 };
      drag.current = { id: e.pointerId, map: m, from: p, grab, inside, moved: false };
    },
    onPointerMove: (e) => {
      const d = drag.current;
      if (!d || e.pointerId !== d.id) return;
      const p = local(e);
      if (!d.moved && Math.hypot(p.x - d.from.x, p.y - d.from.y) < CLICK_SLOP) return;
      d.moved = true;
      const at = toWorld(d.map, p), { w, h } = stageSize();
      live.current.setViewport(centredOn({ x: at.x - d.grab.x, y: at.y - d.grab.y }, live.current.viewport(), w, h));
    },
    onPointerUp: (e) => {
      const d = drag.current;
      if (!d || e.pointerId !== d.id) return;
      drag.current = null;
      const h = live.current, { w, h: sh } = stageSize();
      if (d.moved) h.setViewport(h.viewport(), true);
      else if (!d.inside) h.easeTo(centredOn(toWorld(d.map, local(e)), h.viewport(), w, sh));
      repaint();
    },
    onPointerCancel: (e) => {
      const d = drag.current;
      if (!d || e.pointerId !== d.id) return;
      drag.current = null;
      repaint();
    },
  };
  handlers.onLostPointerCapture = handlers.onPointerCancel;

  const set = (next: boolean) => {
    keepOverviewOn(next);
    if (!next) { drag.current = null; last.current = null; }
    setOn(next);
  };
  return { on, needed, set, paint, canvasRef, boxRef, mounted, handlers };
}

/**
 * The overview itself, in the stage's bottom corner. Hidden (faded out) until some of the board is out of view. It is a
 * pointer shortcut only: it takes no focus and screen readers skip it. The keyboard way around the board is Zoom to fit
 * and the zoom keys, from the toolbar or the command menu (which also has Hide overview).
 */
export function BoardOverview({ ov }: { ov: OverviewApi }): JSX.Element {
  return (
    <div ref={ov.mounted} class="canvas-overview" aria-hidden="true" title="Overview: click or drag to move around the board">
      <canvas ref={ov.canvasRef} aria-hidden="true" style={{ width: OVERVIEW_W, height: OVERVIEW_H }} {...ov.handlers} />
    </div>
  );
}
