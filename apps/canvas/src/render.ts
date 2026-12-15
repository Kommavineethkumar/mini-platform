// Canvas 2D drawing of one frame: only the shapes the viewport can see (through the grid index), in paint order, then
// selection, peers' selections, the marquee and the shape being drawn. Colours come from the theme's tokens.
import { NO_CLIP, cornersOf, sameClips, type Clip } from "./clip";
import { arrowhead, type ConnectorPath } from "./connector";
import { kindName } from "./kinds";
import { isConnector, isOpaque, type BoxKind, type BoxShape, type Connector, type Fill, type Rect, type ShapeId } from "./model";
import type { Guide } from "./snap";
import { HEX_INSET, boxed, handlePoints, intersects, ownBox, placedBounds, type Layout, type Placed } from "./spatial";
import { FRAME_LABEL, LINE, TEXT_SIZE, wrapLines } from "./textLayout";
import type { Viewport } from "./tools";
import { isTranslation, type Mat, type Pt } from "./transform";

export interface Palette {
  ground: string; ink: string; muted: string; accent: string; sel: string; font: string;
  fills: Record<Fill, { fill: string; stroke: string }>;
  peers: string[];
}

export const FILL_TOKENS: Record<Fill, [string, string]> = {
  neutral: ["--raised", "--faint"], accent: ["--sel", "--accent"], ok: ["--ok-wash", "--ok"], progress: ["--progress-wash", "--progress"],
  danger: ["--danger-wash", "--danger"], private: ["--private-wash", "--private"], none: ["", ""],
};

export interface PeerMarks { hue: number; name: string; selection: readonly ShapeId[] }

export interface Scene {
  layout: Layout;
  /** Shapes drawn away from where the doc has them: my drag or resize in progress, a peer's live drag, and what they hold. */
  moved: ReadonlyMap<ShapeId, Placed>;
  selection: readonly ShapeId[];
  peers: readonly PeerMarks[];
  marquee: Rect | null;
  draft: { kind: BoxKind; rect: Rect } | null;
  /** A connector being drawn, not in the doc yet: its line so far, and the shape its loose end would attach to. */
  link?: { path: ConnectorPath | null; over: ShapeId | null } | null;
  /** The text shape under the text field: the field draws its text. */
  editing: ShapeId | null;
  handles: boolean;
  /** Snap guides for the drag or resize in progress (snap.ts), in canvas coordinates. */
  guides?: readonly Guide[];
}

export { TEXT_SIZE };
const layouts = new Map<string, string[]>();

/** Lines of a text shape, wrapped to its width. Cached: text is laid out once and drawn every frame. */
function layout(g: CanvasRenderingContext2D, text: string, width: number): string[] {
  const key = `${g.font}|${Math.round(width)}|${text}`;
  const hit = layouts.get(key);
  if (hit) {
    layouts.delete(key);
    layouts.set(key, hit);
    return hit;
  }
  const lines = wrapLines(text, width, (t) => g.measureText(t).width);
  if (layouts.size >= 2000) {
    let drop = Math.max(1, Math.floor(layouts.size * 0.25));
    for (const k of layouts.keys()) {
      layouts.delete(k);
      if (--drop <= 0) break;
    }
  }
  layouts.set(key, lines);
  return lines;
}

/** How tall the caps of a cylinder are, as a share of its height (and never taller than half its width). */
export const capOf = (r: Rect) => Math.min(r.h * 0.15, r.w / 2);

/** Adds one kind's outline to the current path. */
export type Outline = (g: CanvasRenderingContext2D, r: Rect) => void;
const box: Outline = (g, r) => g.rect(r.x, r.y, r.w, r.h);
/** The outline of each kind of box. `spatial.ts` `contains` hit-tests the same outlines. */
export const OUTLINES: Record<BoxKind, Outline> = {
  rect: box, text: box, frame: box, sticky: box,
  ellipse: (g, r) => g.ellipse(r.x + r.w / 2, r.y + r.h / 2, r.w / 2, r.h / 2, 0, 0, Math.PI * 2),
  diamond: (g, r) => {
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2, x1 = r.x + r.w, y1 = r.y + r.h;
    g.moveTo(cx, r.y); g.lineTo(x1, cy); g.lineTo(cx, y1); g.lineTo(r.x, cy); g.closePath();
  },
  hexagon: (g, r) => {
    const cy = r.y + r.h / 2, x1 = r.x + r.w, y1 = r.y + r.h, inset = (r.w / 2) * HEX_INSET;
    g.moveTo(r.x + inset, r.y); g.lineTo(x1 - inset, r.y); g.lineTo(x1, cy); g.lineTo(x1 - inset, y1); g.lineTo(r.x + inset, y1); g.lineTo(r.x, cy); g.closePath();
  },
  pill: (g, r) => {
    const x1 = r.x + r.w, y1 = r.y + r.h, rad = Math.min(r.w, r.h) / 2;
    g.moveTo(r.x + rad, r.y); g.lineTo(x1 - rad, r.y); g.arc(x1 - rad, r.y + rad, rad, -Math.PI / 2, 0);
    g.lineTo(x1, y1 - rad); g.arc(x1 - rad, y1 - rad, rad, 0, Math.PI / 2);
    g.lineTo(r.x + rad, y1); g.arc(r.x + rad, y1 - rad, rad, Math.PI / 2, Math.PI);
    g.lineTo(r.x, r.y + rad); g.arc(r.x + rad, r.y + rad, rad, Math.PI, Math.PI * 1.5); g.closePath();
  },
  cylinder: (g, r) => {
    const cx = r.x + r.w / 2, x1 = r.x + r.w, y1 = r.y + r.h, cap = capOf(r);
    g.moveTo(r.x, r.y + cap); g.ellipse(cx, r.y + cap, r.w / 2, cap, 0, Math.PI, 0);
    g.lineTo(x1, y1 - cap); g.ellipse(cx, y1 - cap, r.w / 2, cap, 0, 0, Math.PI); g.closePath();
  },
};

/** Starts a path with the kind's outline; a kind this build does not know is outlined as a rectangle. */
function path(g: CanvasRenderingContext2D, kind: BoxKind, r: Rect) {
  g.beginPath();
  (Object.hasOwn(OUTLINES, kind) ? OUTLINES[kind] : OUTLINES.rect)(g, r);
}

/** Text in the middle of a shape, wrapped to its width less a margin, cut off at its box. */
function label(g: CanvasRenderingContext2D, text: string, box: Rect, pal: Palette) {
  const pad = Math.min(12, box.w / 8), lines = layout(g, text, Math.max(1, box.w - pad * 2)), step = TEXT_SIZE * LINE;
  g.save();
  g.beginPath(); g.rect(box.x, box.y, box.w, box.h); g.clip();
  g.fillStyle = pal.ink; g.textAlign = "center"; g.textBaseline = "middle";
  const top = box.y + box.h / 2 - ((lines.length - 1) * step) / 2;
  lines.forEach((line, i) => { g.fillText(line, box.x + box.w / 2, top + i * step); });
  g.restore();
}

/** A line through these points, added to the current path. */
function trace(g: CanvasRenderingContext2D, pts: readonly { x: number; y: number }[]) {
  for (const [i, p] of pts.entries()) { if (i) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y); }
}

/** How many plain widths a connector's line is drawn at: a thick one is twice a plain one. */
export const lineWeight = (line: Connector["line"]): number => (line === "thick" ? 2 : 1);
/** A dashed connector's dash and gap, in line widths, on the canvas and in an exported SVG alike. */
export const LINE_DASH: readonly number[] = [4, 3];

const textWidths = new Map<string, number>();
const TEXT_WIDTH_CACHE_MAX = 2000;
function cachedTextWidth(g: CanvasRenderingContext2D, text: string): number {
  const key = `${g.font}|${text}`;
  const hit = textWidths.get(key);
  if (hit !== undefined) return hit;
  const w = g.measureText(text).width;
  if (textWidths.size >= TEXT_WIDTH_CACHE_MAX) {
    let drop = TEXT_WIDTH_CACHE_MAX >> 2;
    for (const k of textWidths.keys()) { textWidths.delete(k); if (--drop <= 0) break; }
  }
  textWidths.set(key, w);
  return w;
}

/** A connector along its line: the stroke, an arrowhead at each end that has one, and its label on a patch of ground at the middle. */
function drawConnector(g: CanvasRenderingContext2D, c: Pick<Connector, "stroke" | "fromHead" | "toHead" | "text" | "line">, line: ConnectorPath, pal: Palette, zoom: number, editing: boolean) {
  const { stroke } = pal.fills[c.stroke], pts = line.points, width = Math.max(1.5, 1 / zoom) * lineWeight(c.line);
  const lowDetail = zoom < 0.2;
  if (lowDetail) {
    // Low-LOD fast path: skip save/restore, arrowheads, dashes, and illegible sub-3px labels.
    g.strokeStyle = stroke; g.lineWidth = width;
    g.beginPath();
    trace(g, pts);
    g.stroke();
    return;
  }
  g.save();
  g.strokeStyle = stroke; g.fillStyle = stroke; g.lineWidth = width; g.lineJoin = "round"; g.lineCap = "round";
  g.beginPath();
  trace(g, pts);
  if (c.line === "dashed") g.setLineDash(LINE_DASH.map((n) => n * width));
  g.stroke();
  if (c.line === "dashed") g.setLineDash([]);
  for (const end of ["from", "to"] as const) {
    const barbs = c[`${end}Head`] === "arrow" ? arrowhead(pts, end) : null, tip: Pt | undefined = end === "to" ? pts[pts.length - 1] : pts[0];
    if (!barbs || !tip) continue;
    g.beginPath(); g.moveTo(tip.x, tip.y); g.lineTo(barbs[0].x, barbs[0].y); g.lineTo(barbs[1].x, barbs[1].y); g.closePath(); g.fill();
  }
  if (c.text && !editing) {
    g.font = `${TEXT_SIZE}px ${pal.font}`;
    const w = cachedTextWidth(g, c.text) + 8, h = TEXT_SIZE * LINE;
    g.fillStyle = pal.ground; g.fillRect(line.mid.x - w / 2, line.mid.y - h / 2, w, h);
    g.fillStyle = pal.ink; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(c.text, line.mid.x, line.mid.y);
  }
  g.restore();
}

const FRAME_TITLE_ZOOM = 0.15;

/** Draw `s` placed by its world transform `m`. An unturned shape is drawn straight at its world position. */
function drawShape(g: CanvasRenderingContext2D, s: BoxShape, m: Mat, pal: Palette, zoom: number, editing: boolean) {
  const plain = isTranslation(m);
  const pxW = s.w * zoom, pxH = s.h * zoom, maxPx = Math.max(pxW, pxH);
  const { fill } = pal.fills[s.fill], { stroke } = pal.fills[s.stroke];
  // Tiny-LOD fast path: when an unrotated shape is < 16px on screen, skip save/restore, rounded paths, clipping, and illegible text.
  if (plain && !editing && maxPx < 16) {
    if (maxPx < 0.75) return;
    if (s.fill !== "none") { g.fillStyle = fill; g.fillRect(m[4], m[5], s.w, s.h); }
    if (s.stroke !== "none" && maxPx >= 6) { g.lineWidth = 1 / zoom; g.strokeStyle = stroke; g.strokeRect(m[4], m[5], s.w, s.h); }
    return;
  }
  const showText = !editing && zoom >= 0.22 && pxH >= 14;
  if (!plain) {
    g.save();
    g.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
  }
  const box: Rect = { x: plain ? m[4] : 0, y: plain ? m[5] : 0, w: s.w, h: s.h };
  path(g, s.kind, box);
  if (s.fill !== "none") { g.fillStyle = fill; g.fill(); }
  if (s.stroke !== "none") { g.lineWidth = 1 / zoom; g.strokeStyle = stroke; g.stroke(); }
  if (s.kind === "text" && s.text && showText) {
    g.fillStyle = pal.ink;
    g.font = `${TEXT_SIZE}px ${pal.font}`;
    g.textBaseline = "top";
    g.save();
    g.beginPath(); g.rect(box.x, box.y, box.w, box.h); g.clip();
    layout(g, s.text, s.w).forEach((line, i) => g.fillText(line, box.x, box.y + i * TEXT_SIZE * LINE));
    g.restore();
  }
  if (s.kind === "frame" && zoom >= FRAME_TITLE_ZOOM) {
    g.fillStyle = pal.muted;
    g.font = `${FRAME_LABEL.size / zoom}px ${pal.font}`;
    g.textBaseline = "bottom";
    g.fillText(s.text || FRAME_LABEL.fallback, box.x, box.y - FRAME_LABEL.gap / zoom);
  }
  if (s.kind === "cylinder" && s.stroke !== "none") {
    // The front half of the top cap: what makes it read as a cylinder and not a rounded box.
    const cap = capOf(box);
    g.beginPath(); g.ellipse(box.x + box.w / 2, box.y + cap, box.w / 2, cap, 0, 0, Math.PI); g.stroke();
  }
  if (s.kind !== "text" && s.kind !== "frame" && s.text && showText) {
    g.font = `${TEXT_SIZE}px ${pal.font}`;
    label(g, s.text, box, pal);
  }
  if (!plain) g.restore();
}

/** How far inside its top-left corner a placeholder's label starts. */
const PLACEHOLDER_PAD = 6;
/** How long a placeholder's label may be before it is cut. */
const PLACEHOLDER_LABEL_MAX = 40;
/** The label on a placeholder: the kind as it was stored, on one line (white space and control characters become single spaces) and cut short. */
export function placeholderLabel(kind: string): string {
  const name = kindName(kind).replace(/[\s\p{Cc}]+/gu, " ").trim();
  return name.length > PLACEHOLDER_LABEL_MAX ? `${name.slice(0, PLACEHOLDER_LABEL_MAX)}…` : name;
}

/**
 * Draw an element of a kind this build does not know, by the one thing it can read of it: its box. A dashed outline in
 * the muted colour with the kind's name inside, and no fill, text or style of its own: none of those fields are ours.
 */
function drawPlaceholder(g: CanvasRenderingContext2D, kind: string, w: number, h: number, m: Mat, pal: Palette, zoom: number) {
  g.save();
  g.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
  g.beginPath(); g.rect(0, 0, w, h);
  g.setLineDash(LINE_DASH);
  g.lineWidth = 1 / zoom; g.strokeStyle = pal.muted; g.stroke();
  g.clip();
  g.fillStyle = pal.muted;
  g.font = `${TEXT_SIZE}px ${pal.font}`;
  g.textAlign = "left"; g.textBaseline = "top";
  g.fillText(placeholderLabel(kind), PLACEHOLDER_PAD, PLACEHOLDER_PAD);
  g.restore();
}

function outline(g: CanvasRenderingContext2D, r: Rect, color: string, zoom: number, dashed: boolean) {
  g.save();
  g.strokeStyle = color;
  g.lineWidth = (dashed ? 2 : 1.5) / zoom;
  if (dashed) g.setLineDash([3 / zoom, 3 / zoom]);
  const pad = (dashed ? 4 : 0) / zoom;
  g.strokeRect(r.x - pad, r.y - pad, r.w + pad * 2, r.h + pad * 2);
  g.restore();
}

/** The eight resize handles of `r`, in the space the context is drawing in (spatial.ts `handleAt` hit-tests the same squares). */
function handles(g: CanvasRenderingContext2D, r: Rect, pal: Palette, zoom: number) {
  const half = 4 / zoom;
  for (const [, x, y] of handlePoints(r)) {
    g.fillStyle = pal.ground; g.fillRect(x - half, y - half, half * 2, half * 2);
    g.lineWidth = 1 / zoom; g.strokeStyle = pal.accent; g.strokeRect(x - half, y - half, half * 2, half * 2);
  }
}

function grip(g: CanvasRenderingContext2D, p: Pt, pal: Palette, zoom: number) {
  g.beginPath(); g.arc(p.x, p.y, 5 / zoom, 0, Math.PI * 2);
  g.fillStyle = pal.ground; g.fill();
  g.lineWidth = 1.5 / zoom; g.strokeStyle = pal.accent; g.stroke();
}

/** Frame tags share one row above the title, or below the frame if the top of the stage cuts the row off. */
function tags(g: CanvasRenderingContext2D, box: Rect, peers: readonly PeerMarks[], pal: Palette, zoom: number, frameView?: Rect) {
  g.save();
  g.font = `600 ${11 / zoom}px ${pal.font}`;
  const h = 16 / zoom, slot = frameView ? frameView.w / peers.length : Infinity;
  const gap = Math.min(2 / zoom, slot / 2), pad = Math.min(5 / zoom, slot / 8);
  const maxText = slot - gap - 2 * pad;
  const widths = peers.map(p => Math.min(g.measureText(p.name).width, maxText) + 2 * pad);
  let x = box.x - 4 / zoom, y = box.y - h - 8 / zoom;
  if (frameView) {
    const width = widths.reduce((sum, w) => sum + w + gap, -gap);
    x = Math.max(frameView.x, Math.min(x, frameView.x + frameView.w - width));
    if (zoom >= FRAME_TITLE_ZOOM) y -= (FRAME_LABEL.size + FRAME_LABEL.gap) / zoom;
    if (y < frameView.y) y = Math.min(box.y + box.h + 8 / zoom, frameView.y + frameView.h - h);
  }
  g.textBaseline = "middle";
  peers.forEach((p, i) => {
    const w = widths[i];
    g.fillStyle = pal.peers[p.hue % 8]!;
    g.fillRect(x, y, w, h);
    g.fillStyle = pal.ground;
    if (frameView) g.fillText(p.name, x + pad, y + h / 2, maxText);
    else g.fillText(p.name, x + pad, y + h / 2);
    x += w + gap;
  });
  g.restore();
}

/** Outline every visible selection, but label only the first shape per peer. Co-selected frames share one row. */
function drawPeers(g: CanvasRenderingContext2D, scene: Scene, pal: Palette, zoom: number, view: Rect) {
  const frames = new Map<ShapeId, { box: Rect; peers: PeerMarks[] }>();
  for (const peer of scene.peers) {
    let first = true;
    for (const id of peer.selection) {
      // A teammate's stale selection must not outline the parts a frame hides from this view.
      const moved = scene.moved.get(id), b = moved ? placedBounds(moved) : scene.layout.visible(id);
      if (!b || scene.layout.hidden.has(id)) continue;
      outline(g, b, pal.peers[peer.hue % 8]!, zoom, true);
      if (!first) continue;
      first = false;
      const shape = moved?.shape ?? scene.layout.doc.get(id);
      if (shape?.kind !== "frame") tags(g, b, [peer], pal, zoom);
      else if (intersects(b, view)) {
        const group = frames.get(id);
        if (group) group.peers.push(peer);
        else frames.set(id, { box: b, peers: [peer] });
      }
    }
  }
  for (const { box, peers } of frames.values()) tags(g, box, peers, pal, zoom, view);
}

/** Draw a frame. Returns how many shapes were drawn (what culling let through). */
export function draw(g: CanvasRenderingContext2D, scene: Scene, vp: Viewport, size: { w: number; h: number; dpr: number }, pal: Palette): number {
  const { layout, moved } = scene, { doc, tree } = layout, zoom = vp.zoom;
  // Liquid Glass uses a transparent ground, so filling alone leaves the previous frame visible.
  g.resetTransform();
  g.clearRect(0, 0, g.canvas.width, g.canvas.height);
  g.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
  g.fillStyle = pal.ground;
  g.fillRect(0, 0, size.w, size.h);
  const view: Rect = { x: vp.x, y: vp.y, w: size.w / zoom, h: size.h / zoom };
  const hasMoved = moved.size > 0;
  const hidden = layout.hidden;
  const hasHidden = hidden.size > 0;
  const boundsOf = (id: ShapeId): Rect | undefined => { const p = hasMoved ? moved.get(id) : undefined; return p ? placedBounds(p) : layout.bounds(id); };
  const lineOf = (id: ShapeId): ConnectorPath | null | undefined => { const p = hasMoved ? moved.get(id) : undefined; return p ? ("path" in p ? p.path : null) : layout.path(id); };
  const list: ShapeId[] = [];
  if (layout.index.isFullView(view)) {
    // Zoomed out over the whole board: walk tree.order directly in exact paint order (zero grid scan, zero O(N log N) sort).
    const order = tree.order;
    for (const id of order) {
      if (hasHidden && hidden.has(id)) continue;
      const b = hasMoved && moved.has(id) ? boundsOf(id) : layout.visible(id);
      if (b && intersects(b, view)) list.push(id);
    }
  } else {
    // By the part that shows: a shape a clipping frame hides altogether is not drawn at all.
    const seen = layout.seen(view);
    for (const id of seen) {
      if (hasMoved && moved.has(id)) continue;
      const b = layout.visible(id);
      if (b && intersects(b, view)) list.push(id);
    }
    if (hasMoved) {
      for (const id of moved.keys()) {
        if (!doc.has(id) || (hasHidden && hidden.has(id))) continue;
        const b = boundsOf(id);
        if (b && intersects(b, view)) list.push(id);
      }
    }
    if (list.length > 1) list.sort((a, b) => (tree.rank.get(a) ?? 0) - (tree.rank.get(b) ?? 0));
  }

  g.setTransform(size.dpr * zoom, 0, 0, size.dpr * zoom, -vp.x * zoom * size.dpr, -vp.y * zoom * size.dpr);
  // Shapes under the same clipping frames follow one another in paint order, so the canvas is cut once for each run
  // of them and not once a shape. A shape drawn away from the doc brings its own list: none while it is in a hand.
  let under: readonly Clip[] = NO_CLIP;
  const cutTo = (want: readonly Clip[]) => {
    if (sameClips(under, want)) return;
    if (under.length) g.restore();
    if (want.length) {
      g.save();
      for (const c of want) {
        g.beginPath();
        trace(g, cornersOf(c.m, c.w, c.h));
        g.closePath();
        g.clip();
      }
    }
    under = want;
  };
  const editing = scene.editing;
  for (const id of list) {
    const p = hasMoved ? moved.get(id) : undefined, s = p ? p.shape : doc.get(id)!;
    cutTo(p ? p.clips : layout.clipOf(id));
    if (isConnector(s)) { const line = lineOf(id); if (line) drawConnector(g, s, line, pal, zoom, id === editing); continue; }
    const m = p ? p.m : layout.transform(id)!;
    if (isOpaque(s)) { const b = boxed(s); if (b) drawPlaceholder(g, s.kind, b.w, b.h, m, pal, zoom); continue; }
    drawShape(g, s, m, pal, zoom, id === editing);
  }
  cutTo(NO_CLIP);

  if (scene.peers.length) drawPeers(g, scene, pal, zoom, view);
  for (const id of scene.selection) {
    const b = boundsOf(id), line = lineOf(id);
    if (!b || layout.hidden.has(id)) continue;
    if (line) {
      // A selected connector: its line again in the selection colour, and a round grip on each end to drag it elsewhere.
      g.save(); g.strokeStyle = pal.accent; g.lineWidth = 3 / zoom; g.globalAlpha = 0.5; g.beginPath();
      trace(g, line.points);
      g.stroke(); g.restore();
      if (scene.handles && scene.selection.length === 1) for (const p of [line.from.p, line.to.p]) grip(g, p, pal, zoom);
      continue;
    }
    const p = moved.get(id), at = p ? p.shape : doc.get(id), s = boxed(at), m = p ? p.m : layout.transform(id);
    // A placeholder is selected, moved and deleted, never resized: its size is its own build's to set.
    const resizable = scene.handles && scene.selection.length === 1 && !isOpaque(at);
    if (s && m && !isTranslation(m)) {
      // A turned shape (or one in a turned frame): its own outline and handles, turned with it, so each handle is on the side or corner it resizes.
      g.save();
      g.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
      outline(g, ownBox(s), pal.accent, zoom, false);
      if (resizable) handles(g, ownBox(s), pal, zoom);
      g.restore();
      continue;
    }
    outline(g, b, pal.accent, zoom, false);
    if (resizable) handles(g, b, pal, zoom);
  }
  if (scene.guides?.length) {
    g.save();
    g.lineWidth = 1 / zoom; g.strokeStyle = pal.accent;
    g.beginPath();
    for (const l of scene.guides) { g.moveTo(l.x1, l.y1); g.lineTo(l.x2, l.y2); }
    g.stroke();
    g.restore();
  }
  if (scene.draft) {
    g.save(); g.setLineDash([4 / zoom, 4 / zoom]);
    path(g, scene.draft.kind, scene.draft.rect);
    g.lineWidth = 1 / zoom; g.strokeStyle = pal.accent; g.stroke();
    g.restore();
  }
  if (scene.link) {
    const over = scene.link.over ? boundsOf(scene.link.over) : undefined, line = scene.link.path;
    if (over) outline(g, over, pal.accent, zoom, true);
    if (line) {
      g.save(); g.setLineDash([4 / zoom, 4 / zoom]);
      drawConnector(g, { stroke: "accent", fromHead: "none", toHead: "arrow" }, line, pal, zoom, false);
      g.restore();
    }
  }
  if (scene.marquee) {
    const m = scene.marquee;
    g.fillStyle = pal.sel; g.fillRect(m.x, m.y, m.w, m.h);
    g.lineWidth = 1 / zoom; g.strokeStyle = pal.accent; g.strokeRect(m.x, m.y, m.w, m.h);
  }
  return list.length;
}
