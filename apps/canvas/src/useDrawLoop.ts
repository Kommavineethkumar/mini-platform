// The draw loop: the board is painted at most once per animation frame, and only when something changed
// (`invalidate`). What is painted is the doc as it stands plus what is in flight (`moved`): my drag or resize,
// teammates' live drags, a connector end on its way somewhere else. Comment markers follow the same picture.
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import type { CollabPeer } from "@mini/types";
import { liveDrag, type CanvasRoom } from "./collab";
import { connectorPath } from "./connector";
import { connectorBetween, reattachOps } from "./connectorOps";
import { isBox, isConnector, shifted, toLocal, topLevel, type Rect, type Shape, type ShapeId } from "./model";
import { readPalette } from "./palette";
import { draw, type Palette } from "./render";
import type { createSnapper } from "./snap";
import { placedBounds, type Layout, type Placed } from "./spatial";
import { rectFrom, type Mode, type Pt, type Tip, type Viewport } from "./tools";
import { applyLinear, invert } from "./transform";

export const raf = (cb: () => void): number => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(cb) : (setTimeout(cb, 16) as unknown as number));
export const unraf = (n: number) => (typeof cancelAnimationFrame === "function" ? cancelAnimationFrame(n) : clearTimeout(n));

export interface DrawLoopHost {
  roomRef: { current: CanvasRoom | null };
  store: { current: Layout };
  mode: { current: Mode };
  vpRef: { current: Viewport };
  selRef: { current: ShapeId[] };
  snapper: ReturnType<typeof createSnapper>;
  canvasRef: { current: HTMLCanvasElement | null };
  stageRef: { current: HTMLDivElement | null };
  /** Comments to the Agent pins (Labs): placed with the comment markers. */
  annotPinsRef: { current: HTMLDivElement | null };
  /** The theme's colours as last read; null to read them again at the next paint. */
  palette: { current: Palette | null };
  /** Where the canvas is on screen, as last measured; forgotten when the stage or the window moves. */
  canvasRect: { current: DOMRect | null };
  frameReq: { current: number };
  dirty: { current: boolean };
  /** The node a dragged mind map node would hang from if let go at `at`. */
  mindOver: (ids: ShapeId[], at: Pt) => ShapeId | null;
  /** What the markers depend on besides the picture: they are placed again, before they show, when any of it changes. */
  deps: readonly unknown[];
}

export interface DrawLoopApi {
  /** Something changed: paint at the next frame. */
  invalidate(): void;
  /** Where shapes are drawn away from the doc: my drag or resize in progress, teammates' live drags, and what they hold. */
  moved(): Map<ShapeId, Placed>;
  peers(): readonly CollabPeer[];
  /**
   * A shape's box as drawn on the canvas (`Layout.turned`, what a resize works on) as its x, y, w, h in its parent's
   * space. A shape turns about its centre, so the centre is what is carried across: right whatever turns the shape or its frames.
   */
  localRect(id: ShapeId, r: Rect): Rect;
  /** Comment markers sit on their frame's top-right corner as drawn, so they follow a drag or resize as it happens. */
  pinsRef: { current: HTMLDivElement | null };
  placePins(placed: ReadonlyMap<ShapeId, Placed>): void;
}

export function useDrawLoop(host: DrawLoopHost): DrawLoopApi {
  const { roomRef, store, mode, vpRef, selRef, snapper, canvasRef, stageRef, annotPinsRef, palette, canvasRect, frameReq, dirty } = host;

  const peers = (): readonly CollabPeer[] => roomRef.current?.presence() ?? [];
  const localRect = (id: ShapeId, r: Rect): Rect => {
    const layout = store.current, c = toLocal(layout, layout.tree.parents.get(id) ?? "root", { x: r.x + r.w / 2, y: r.y + r.h / 2 });
    return { x: c.x - r.w / 2, y: c.y - r.h / 2, w: r.w, h: r.h };
  };
  const moved = (): Map<ShapeId, Placed> => {
    const layout = store.current, { doc, tree } = layout, changes = new Map<ShapeId, Shape>();
    const shift = (ids: ShapeId[], dx: number, dy: number) => {
      for (const id of topLevel(tree, ids.filter((i) => doc.has(i)))) {
        const s = doc.get(id), parent = tree.parents.get(id);
        if (!s || parent == null) continue;
        const by = applyLinear(invert(layout.space(parent)), { x: dx, y: dy });
        changes.set(id, shifted(s, by));
      }
    };
    for (const p of peers()) { const d = liveDrag(p); if (d && (d.dx || d.dy)) shift(d.ids, d.dx, d.dy); }
    const m = mode.current;
    if (m.kind === "dragging" && m.moved) shift(m.ids, m.dx - m.written.x, m.dy - m.written.y);
    if (m.kind === "resizing") { const s = doc.get(m.id); if (isBox(s)) changes.set(m.id, { ...s, ...localRect(m.id, m.rect) }); }
    // A connector's end being dragged somewhere else: the line as it would be if dropped here.
    if (m.kind === "connecting" && m.id) {
      const s = doc.get(m.id), [op] = reattachOps(layout, m.id, m.end, m.tip);
      if (isConnector(s) && op?.op === "update") changes.set(m.id, { ...s, ...op.patch } as Shape);
    }
    return changes.size ? layout.preview(changes) : new Map();
  };

  const pinsRef = useRef<HTMLDivElement>(null);
  const placePins = (placed: ReadonlyMap<ShapeId, Placed>) => {
    const layout = store.current, v = vpRef.current, hidden = layout.hidden;
    // Comment markers on a frame's top-right corner; Comments to the Agent pins (Labs) on any shape's top-left one.
    for (const [box, right] of [[pinsRef.current, true], [annotPinsRef.current, false]] as const) {
      for (const el of Array.from(box?.children ?? []) as HTMLElement[]) {
        const id = (el.dataset.frame ?? el.dataset.shape) as ShapeId, p = placed.get(id);
        const b = hidden.has(id) ? undefined : p ? placedBounds(p) : layout.bounds(id);
        el.style.visibility = b ? "" : "hidden";
        if (b) el.style.transform = `translate(${(b.x + (right ? b.w : 0) - v.x) * v.zoom}px, ${(b.y - v.y) * v.zoom}px) translate(-50%, -50%)`;
      }
    }
  };

  /** The line of a connector being drawn, before it is in the doc. */
  const draftLine = (from: Tip | null, to: Tip) => {
    const layout = store.current, c = from && connectorBetween(layout, from, to);
    return c ? connectorPath(c, layout.boxAt, layout.space(c.parent.id)) : null;
  };
  const paint = () => {
    frameReq.current = 0;
    if (!dirty.current) return;
    dirty.current = false;
    const canvas = canvasRef.current, stage = stageRef.current;
    if (!canvas || !stage) return;
    const w = stage.clientWidth, h = stage.clientHeight, dpr = window.devicePixelRatio || 1;
    const bw = Math.max(1, Math.round(w * dpr)), bh = Math.max(1, Math.round(h * dpr));
    if (canvas.width !== bw || canvas.height !== bh) { canvas.width = bw; canvas.height = bh; }
    const g = canvas.getContext("2d");
    if (!g) return;
    palette.current ??= readPalette(stage);
    const m = mode.current, layout = store.current, { doc } = layout, placed = moved();
    placePins(placed);
    draw(g, {
      layout, moved: placed, selection: selRef.current,
      peers: peers().map((p) => ({ hue: p.hue, name: p.name, selection: (p.selection ?? []).filter((id): id is ShapeId => doc.has(id as ShapeId)) })),
      marquee: m.kind === "selecting" ? rectFrom(m.from, m.to) : null,
      draft: m.kind === "drawing" ? { kind: m.shape, rect: rectFrom(m.from, m.to) } : null,
      link: m.kind === "connecting" ? { path: m.id ? null : draftLine(m.fixed, m.tip), over: "shape" in m.tip ? m.tip.shape : null }
        // A dragged mind map node: the node it would hang from if let go here.
        : m.kind === "dragging" && m.moved ? { path: null, over: host.mindOver(m.ids, { x: m.from.x + m.dx, y: m.from.y + m.dy }) } : null,
      editing: m.kind === "editingText" ? m.id : null,
      handles: !roomRef.current?.readOnly && m.kind !== "dragging",
      guides: snapper.guides(),
      grid: true,
    }, vpRef.current, { w, h, dpr }, palette.current);
  };
  // The frame runs the latest render's paint, whichever render asked for it.
  const paintRef = useRef(paint);
  paintRef.current = paint;
  const invalidate = () => { dirty.current = true; if (!frameReq.current) frameReq.current = raf(() => paintRef.current()); };

  // A marker just rendered is placed before it is shown, not on the next paint.
  useLayoutEffect(() => placePins(moved()), host.deps);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const clearRect = () => { canvasRect.current = null; };
    const ro = typeof ResizeObserver === "function" ? new ResizeObserver(() => { clearRect(); invalidate(); }) : null;
    ro?.observe(stage);
    window.addEventListener("resize", clearRect);
    window.addEventListener("scroll", clearRect, true);
    // The theme lives in classes and attributes on <html>: read its colours again when they change.
    const mo = new MutationObserver(() => { palette.current = null; invalidate(); });
    mo.observe(document.documentElement, { attributes: true });
    invalidate();
    return () => {
      ro?.disconnect();
      mo.disconnect();
      window.removeEventListener("resize", clearRect);
      window.removeEventListener("scroll", clearRect, true);
      // A frame still waiting would paint a board that is gone.
      if (frameReq.current) { unraf(frameReq.current); frameReq.current = 0; }
    };
  }, []);

  return { invalidate, moved, peers, localRect, pinsRef, placePins };
}
