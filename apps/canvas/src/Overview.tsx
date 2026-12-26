// The overview: a small picture of the whole board in the bottom corner, with the part on screen outlined, so a person
// who has panned or zoomed in knows where they are. It shows only while some of the board is out of view: an empty or
// small board stays clean. A click in it glides the view there (as Zoom to fit does); a drag moves the view with the hand.
//
// It is painted on its own small canvas right after the board is (useDrawLoop.ts `afterPaint`), and only when the
// picture it shows changed: the view, the board, the stage's size or the theme. The board's hit-testing, exports and
// pictures never see it. Turned off in More, or with "Hide overview" in the command menu; the choice stays on this device.
import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { keepChoice, onChoices, readChoice } from "./deviceChoices";
import { worldBounds } from "./fit";
import { faceAt, facesBounds, facesKey, union, type Face } from "./mapFaces";
import { FILLS, isBox, isConnector, type Doc, type Fill, type Rect } from "./model";
import type { Palette } from "./render";
import type { Layout } from "./spatial";
import type { Pt, Viewport } from "./tools";

/** Where the choice is kept on this device. Absent means on. */
export const OVERVIEW_KEY = "canvas.overview";
/** The overview's size in CSS pixels, and the room left around the board inside it. */
export const OVERVIEW_W = 168, OVERVIEW_H = 112, OVERVIEW_PAD = 6;
/**
 * On a narrow screen (a phone) the overview is smaller, so it takes less of the board. It is still well over 44 px each
 * way, so a finger hits it without an extra target. The width matches the app's narrow breakpoint in styles.css.
 */
export const OVERVIEW_NARROW = { w: 112, h: 76 } as const;
export const OVERVIEW_NARROW_QUERY = "(max-width: 560px)";
export interface OverviewSize { w: number; h: number }
/** The overview's size for the screen it is on now. */
export function overviewSize(): OverviewSize {
  let narrow = false;
  try { narrow = globalThis.matchMedia?.(OVERVIEW_NARROW_QUERY).matches ?? false; } catch { /* no media queries: the full size */ }
  return narrow ? { ...OVERVIEW_NARROW } : { w: OVERVIEW_W, h: OVERVIEW_H };
}
/** A press that moves less than this is a click, not a drag. */
const CLICK_SLOP = 3;

export const readOverviewOn = (): boolean => readChoice(OVERVIEW_KEY) !== "off";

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

/** The colours a shape keeps on the overview, so a coloured note can be told from the rest; everything else is grey. */
const COLOURED: readonly Fill[] = ["ok", "progress", "danger", "private"];
const COLOURED_SET: ReadonlySet<Fill> = new Set(COLOURED);
const OVERVIEW_PYRAMID_THRESHOLD = 4_000;
/** What the overview draws of a board: each shape's box (frames outlined) on small boards, or the SpatialPyramid on huge boards. */
interface Content { doc: Doc; version: number; boxes: { r: Rect; frame: boolean; fill: Fill | null }[] | null; all: Rect | null }
function contentOf(layout: Layout): Content {
  const { doc, tree } = layout;
  if (layout.placedCount > OVERVIEW_PYRAMID_THRESHOLD) {
    return { doc, version: layout.version, boxes: null, all: layout.totalBounds() };
  }
  const hidden = layout.hidden, boxes: NonNullable<Content["boxes"]> = [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const id of tree.order) {
    const s = doc.get(id);
    if (!s || isConnector(s) || hidden.has(id)) continue;
    const r = worldBounds(layout, id);
    if (!r) continue;
    boxes.push({ r, frame: s.kind === "frame", fill: isBox(s) && COLOURED_SET.has(s.fill) ? s.fill : null });
    x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h);
  }
  return { doc, version: layout.version, boxes, all: boxes.length ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null };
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
  /** People on the overview (Labs, mapFaces.ts): everyone placed on the board now. Absent, or empty: the board alone. */
  faces?: () => readonly Face[];
}

export interface OverviewApi {
  /** The person wants it (More, or the command menu). It still shows only when some of the board is out of view. */
  on: boolean;
  set(on: boolean): void;
  /** Some of the board has been out of view: the overview is on screen (faded out while the board fits). */
  needed: boolean;
  /** Its size in CSS pixels on this screen: smaller on a narrow one. */
  size: OverviewSize;
  /** Paint it if what it shows changed. The draw loop calls this after each paint of the board. */
  paint(): void;
  /** For `BoardOverview`. */
  canvasRef: { current: HTMLCanvasElement | null };
  boxRef: { current: HTMLDivElement | null };
  /** The box's ref: paints the first picture once it is on screen. */
  mounted: (el: HTMLDivElement | null) => void;
  handlers: Pick<JSX.HTMLAttributes<HTMLCanvasElement>, "onPointerDown" | "onPointerMove" | "onPointerUp" | "onPointerCancel" | "onLostPointerCapture" | "onPointerLeave">;
}

interface Painted { layout: Layout; doc: Doc; v: Viewport; w: number; h: number; dpr: number; pal: Palette; forced: boolean; canvas: HTMLCanvasElement | null; size: OverviewSize; faces: string }
interface Drag { id: number; map: OverviewMap; from: Pt; grab: Pt; inside: boolean; moved: boolean; face: Face | null; faceRetired?: boolean }
/** What the overview says when pointed at; pointing at a person's dot says where a click goes instead. */
export const OVERVIEW_TITLE = "Overview: click or drag to move around the board";
/** What the overview's shapes were drawn from: the same key, the same pixels. */
interface BoxesKey { content: Content; scale: number; x: number; y: number; ox: number; oy: number; bw: number; bh: number; dpr: number; ink: string }
const sameBoxes = (a: BoxesKey, b: BoxesKey) => a.content === b.content && a.scale === b.scale && a.x === b.x && a.y === b.y && a.ox === b.ox && a.oy === b.oy
  && a.bw === b.bw && a.bh === b.bh && a.dpr === b.dpr && a.ink === b.ink;

export function useOverview(host: OverviewHost): OverviewApi {
  const [on, setOn] = useState(readOverviewOn);
  useEffect(() => {
    const follow = () => setOn(readOverviewOn());
    follow(); // the choice may have come in since the first render
    return onChoices(follow);
  }, []);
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
  const boxes = useRef<{ last: BoxesKey | null; held: BoxesKey | null; canvas: OffscreenCanvas | null }>({ last: null, held: null, canvas: null });
  /** The people painted last, and the one pointed at. */
  const faces = useRef<readonly Face[]>([]);
  const hover = useRef<string | null>(null);
  const [size, setSize] = useState(overviewSize);
  const sizeRef = useRef(size);
  sizeRef.current = size;
  // Follow the screen across the narrow breakpoint (a window resized, a phone turned).
  useEffect(() => {
    let mq: MediaQueryList | undefined;
    try { mq = globalThis.matchMedia?.(OVERVIEW_NARROW_QUERY); } catch { return; }
    if (!mq?.addEventListener) return;
    const follow = () => setSize((was) => { const now = overviewSize(); return now.w === was.w && now.h === was.h ? was : now; });
    mq.addEventListener("change", follow);
    return () => mq?.removeEventListener("change", follow);
  }, []);

  const paint = () => {
    const h = live.current, c = canvasRef.current, box = boxRef.current, stage = h.stage(), pal = h.palette();
    if (!stage || !pal) return;
    const layout = h.layout(), v = h.shown(), w = stage.clientWidth, sh = stage.clientHeight;
    const dpr = (typeof window !== "undefined" && window.devicePixelRatio) || 1;
    const forced = forcedColours(), ow = sizeRef.current;
    const people = h.faces?.() ?? [];
    const pointed = hover.current;
    if (pointed && !people.some(f => f.key === pointed)) {
      hover.current = null;
      c?.removeAttribute("title");
    }
    const pressed = drag.current, peer = pressed?.face?.key;
    if (pressed && peer && !people.some(f => f.key === peer)) pressed.faceRetired = true;
    const fk = people.length ? facesKey(people, map.current, hover.current) : "";
    const was = last.current;
    if (was && was.layout === layout && was.doc === layout.doc && was.v.x === v.x && was.v.y === v.y && was.v.zoom === v.zoom
      && was.w === w && was.h === sh && was.dpr === dpr && was.pal === pal && was.forced === forced && was.canvas === c && was.size === ow
      && was.faces === fk) return;
    last.current = { layout, doc: layout.doc, v, w, h: sh, dpr, pal, forced, canvas: c, size: ow, faces: fk };
    faces.current = people;
    if (content.current?.doc !== layout.doc || content.current?.version !== layout.version) content.current = contentOf(layout);
    // Someone out of view counts as board out of view: the overview comes up to show where they are.
    const all = people.length ? union(content.current.all, facesBounds(people)) : content.current.all, view = viewRect(v, w, sh);
    // Where the view is going decides, not where the picture is on its way there: a glide back from a slide does not blink it on.
    const aim = h.viewport();
    // While a drag is under way the overview keeps the map it started with, so the board stays still under the hand.
    const showing = !!drag.current || (!!w && !!sh && contentBeyond(all, viewRect(aim, w, sh), aim.zoom));
    // Not on screen until it is first needed, so a board that fits has nothing extra in it.
    if (!box || !c) { if (showing && !needed) setNeeded(true); return; }
    if (showing) box.setAttribute("data-shown", ""); else box.removeAttribute("data-shown");
    if (!showing || !all) return;
    const m = drag.current?.map ?? overviewMap(all, view, ow.w, ow.h);
    map.current = m;
    // The faces' key is kept against the map just made, so the next paint, with the same map, finds nothing new.
    if (people.length && last.current) last.current.faces = facesKey(people, m, hover.current);
    const bw = Math.round(ow.w * dpr), bh = Math.round(ow.h * dpr);
    if (c.width !== bw || c.height !== bh) { c.width = bw; c.height = bh; }
    const g = c.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, ow.w, ow.h);
    g.lineWidth = 1;
    const ink = overviewInks(pal, forced);
    // The shapes are drawn as they were the last time while the board and the map are the same (a pan that stays
    // inside the board): their picture is kept after two paints in a row drew the same, and copied pixel for pixel.
    const key: BoxesKey = { content: content.current, scale: m.scale, x: m.x, y: m.y, ox: m.ox, oy: m.oy, bw, bh, dpr, ink: ink.shape };
    const kept = boxes.current;
    if (kept.held && sameBoxes(kept.held, key) && kept.canvas) {
      g.resetTransform();
      g.globalAlpha = 1;
      g.drawImage(kept.canvas, 0, 0);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
    } else {
      if (content.current.boxes) {
        for (const b of content.current.boxes) {
          const p = toMini(m, b.r), bw2 = Math.max(1, b.r.w * m.scale), bh2 = Math.max(1, b.r.h * m.scale);
          if (b.frame) { g.globalAlpha = 0.6; g.strokeStyle = ink.shape; g.strokeRect(p.x + 0.5, p.y + 0.5, bw2, bh2); }
          else { g.globalAlpha = b.fill && !forced ? 0.6 : 0.4; g.fillStyle = b.fill && !forced ? pal.fills[b.fill].stroke : ink.shape; g.fillRect(p.x, p.y, bw2, bh2); }
        }
      } else {
        // Massive board (> 4K shapes): paint directly from the multi-scale SpatialPyramid in < 0.5ms.
        const minCell = Math.max(1.5 / Math.max(1e-6, m.scale), Math.sqrt((all.w * all.h) / 3000));
        const res = layout.getPyramid().query(all, minCell, 3000);
        const { level, indices, length } = res;
        const minX = level.minX, minY = level.minY, maxX = level.maxX, maxY = level.maxY;
        const domFill = level.domFill, frameCount = level.frameCount;
        for (let i = 0; i < length; i++) {
          const idx = indices[i];
          const x = minX[idx], y = minY[idx], w2 = maxX[idx] - x, h2 = maxY[idx] - y;
          const px = (x - m.x) * m.scale + m.ox, py = (y - m.y) * m.scale + m.oy;
          const bw2 = Math.max(1, w2 * m.scale), bh2 = Math.max(1, h2 * m.scale);
          const f = FILLS[domFill[idx]];
          const coloured = !forced && f !== undefined && COLOURED_SET.has(f);
          g.globalAlpha = coloured ? 0.6 : 0.4;
          g.fillStyle = coloured ? pal.fills[f].stroke : ink.shape;
          g.fillRect(px, py, bw2, bh2);
          if (frameCount[idx] > 0 && bw2 >= 3 && bh2 >= 3) {
            g.globalAlpha = 0.6; g.strokeStyle = ink.shape; g.strokeRect(px + 0.5, py + 0.5, bw2, bh2);
          }
        }
      }
      kept.held = null;
      if (kept.last && sameBoxes(kept.last, key) && typeof OffscreenCanvas === "function") {
        const pic = kept.canvas && kept.canvas.width === bw && kept.canvas.height === bh ? kept.canvas : new OffscreenCanvas(bw, bh);
        const pg = pic.getContext("2d");
        if (pg) { pg.clearRect(0, 0, bw, bh); pg.drawImage(c, 0, 0); kept.canvas = pic; kept.held = key; }
      }
    }
    kept.last = key;
    const vp = toMini(m, view), vw = view.w * m.scale, vh = view.h * m.scale;
    g.globalAlpha = 0.08; g.fillStyle = ink.view; g.fillRect(vp.x, vp.y, vw, vh);
    g.globalAlpha = 1; g.lineWidth = 1.5; g.strokeStyle = ink.view; g.strokeRect(vp.x, vp.y, vw, vh);
    if (people.length) paintFaces(g, m, people, pal, forced, hover.current, ow);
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
      // A press on a person's dot means them: let go there and the view glides to them.
      const face = faces.current.length ? faceAt(m, faces.current, p) : null;
      const inside = !face && at.x >= view.x && at.x <= view.x + view.w && at.y >= view.y && at.y <= view.y + view.h;
      // Grabbing the outline moves it from where it was taken; a press elsewhere brings its middle there.
      const grab = inside ? { x: at.x - (view.x + view.w / 2), y: at.y - (view.y + view.h / 2) } : { x: 0, y: 0 };
      drag.current = { id: e.pointerId, map: m, from: p, grab, inside, moved: false, face };
    },
    onPointerMove: (e) => {
      const d = drag.current;
      if (!d) { point(e.currentTarget, local(e)); return; }
      if (e.pointerId !== d.id) return;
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
      else if (d.face) {
        const { key, at } = d.face;
        // A departed peer is not a plain map click and an identically named peer is not that press's target.
        if (!d.faceRetired && h.faces?.().some(f => f.key === key)) h.easeTo(centredOn(at, h.viewport(), w, sh));
      }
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
  handlers.onPointerLeave = (e) => { if (!drag.current) point(e.currentTarget, null); };
  /** The pointer over the overview, with no button down: a person's dot under it is named, and ringed. */
  function point(el: HTMLCanvasElement, p: Pt | null): void {
    const m = map.current, f = p && m && faces.current.length ? faceAt(m, faces.current, p) : null, key = f?.key ?? null;
    if (key === hover.current) return;
    hover.current = key;
    if (f) el.title = `Go to ${f.name}`; else el.removeAttribute("title");
    paint();
  }

  const set = (next: boolean) => {
    keepChoice(OVERVIEW_KEY, next ? null : "off");
    if (!next) { drag.current = null; last.current = null; }
    setOn(next);
  };
  return { on, needed, size, set, paint, canvasRef, boxRef, mounted, handlers };
}

/**
 * The overview itself, in the stage's bottom corner. Hidden (faded out) until some of the board is out of view. It is a
 * pointer shortcut only: it takes no focus and screen readers skip it. The keyboard way around the board is Zoom to fit
 * and the zoom keys, from the toolbar or the command menu (which also has Hide overview).
 */
export function BoardOverview({ ov }: { ov: OverviewApi }): JSX.Element {
  return (
    <div ref={ov.mounted} class="canvas-overview" aria-hidden="true" title={OVERVIEW_TITLE}>
      <canvas ref={ov.canvasRef} aria-hidden="true" style={{ width: ov.size.w, height: ov.size.h }} {...ov.handlers} />
    </div>
  );
}

/**
 * People on the overview (Labs, mapFaces.ts): each person's shared view as a thin dashed outline and their place as a dot
 * in their colour, ringed in the board's ground so it reads on any shape. The one pointed at is ringed wider and named.
 * Under forced colours every person takes the highlight colour, like the part on screen.
 */
function paintFaces(g: CanvasRenderingContext2D, m: OverviewMap, people: readonly Face[], pal: Palette, forced: boolean, hover: string | null, ow: OverviewSize): void {
  const colourOf = (f: Face) => (forced ? "Highlight" : pal.peers[f.hue % pal.peers.length] ?? pal.accent);
  g.lineWidth = 1;
  g.setLineDash([3, 2]);
  for (const f of people) {
    if (!f.view) continue;
    const p = toMini(m, f.view);
    g.globalAlpha = 0.85; g.strokeStyle = colourOf(f);
    g.strokeRect(p.x + 0.5, p.y + 0.5, Math.max(2, f.view.w * m.scale), Math.max(2, f.view.h * m.scale));
  }
  g.setLineDash([]);
  let named: { f: Face; p: Pt } | null = null;
  for (const f of people) {
    const p = toMini(m, f.at), on = f.key === hover;
    g.globalAlpha = 1;
    g.beginPath(); g.arc(p.x, p.y, on ? 4.5 : 3.5, 0, Math.PI * 2);
    g.fillStyle = colourOf(f); g.fill();
    g.lineWidth = on ? 2 : 1.5; g.strokeStyle = forced ? "Canvas" : pal.ground; g.stroke();
    if (on) named = { f, p };
  }
  if (!named) return;
  // The name sits beside the dot, on the side with room, and never past the overview's edge.
  g.font = `600 10px ${pal.font}`;
  const text = named.f.name, tw = g.measureText(text).width, pad = 3, bw = tw + pad * 2, bh = 14;
  const right = named.p.x + 8 + bw <= ow.w - 2;
  const x = right ? named.p.x + 8 : Math.max(2, named.p.x - 8 - bw), y = Math.min(ow.h - bh - 2, Math.max(2, named.p.y - bh / 2));
  g.globalAlpha = 0.92; g.fillStyle = forced ? "Canvas" : pal.ground; g.fillRect(x, y, bw, bh);
  g.globalAlpha = 1; g.fillStyle = forced ? "CanvasText" : pal.ink; g.textBaseline = "middle"; g.fillText(text, x + pad, y + bh / 2);
}
