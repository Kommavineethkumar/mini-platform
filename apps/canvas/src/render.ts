// Canvas 2D drawing of one frame: only the shapes the viewport can see (through the grid index), in paint order, then
// selection, peers' selections, the marquee and the shape being drawn. Colours come from the theme's tokens.
import { FILLS, type Doc, type Fill, type Rect, type Shape, type ShapeId, type ShapeKind, type Tree } from "./model";
import { bounds, handlePoints, intersects, type GridIndex } from "./spatial";
import type { Viewport } from "./tools";

export interface Palette {
  ground: string; ink: string; muted: string; accent: string; sel: string; font: string;
  fills: Record<Fill, { fill: string; stroke: string }>;
  peers: string[];
}

const FILL_TOKENS: Record<Fill, [string, string]> = {
  neutral: ["--raised", "--hair3"], accent: ["--sel", "--accent"], ok: ["--ok-wash", "--ok"], progress: ["--progress-wash", "--progress"],
  danger: ["--danger-wash", "--danger"], private: ["--private-wash", "--private"], none: ["", ""],
};

/** The theme's colours as the canvas needs them. Read again whenever the theme changes. */
export function readPalette(el: Element): Palette {
  const css = getComputedStyle(el);
  const v = (name: string) => (name ? css.getPropertyValue(name).trim() : "") || "transparent";
  const fills = {} as Palette["fills"];
  for (const f of FILLS) fills[f] = { fill: v(FILL_TOKENS[f][0]), stroke: v(FILL_TOKENS[f][1]) };
  return {
    ground: v("--ground"), ink: v("--ink"), muted: v("--muted"), accent: v("--accent"), sel: v("--sel"),
    font: css.getPropertyValue("--font").trim() || "system-ui, sans-serif",
    fills, peers: Array.from({ length: 8 }, (_, i) => v(`--peer-${i}`)),
  };
}

export interface PeerMarks { hue: number; name: string; selection: readonly ShapeId[] }

export interface Scene {
  doc: Doc; tree: Tree; index: GridIndex;
  /** Shapes drawn away from where the doc has them: my drag or resize in progress, a peer's live drag. */
  moved: ReadonlyMap<ShapeId, Shape>;
  selection: readonly ShapeId[];
  peers: readonly PeerMarks[];
  marquee: Rect | null;
  draft: { kind: ShapeKind; rect: Rect } | null;
  /** The text shape under the text field: the field draws its text. */
  editing: ShapeId | null;
  handles: boolean;
}

export const TEXT_SIZE = 16;
const LINE = 1.3;
const layouts = new Map<string, string[]>();

/** Lines of a text shape, wrapped to its width. Cached: text is laid out once and drawn every frame. */
function layout(g: CanvasRenderingContext2D, text: string, width: number): string[] {
  const key = `${g.font}|${Math.round(width)}|${text}`;
  const hit = layouts.get(key);
  if (hit) return hit;
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/(\s+)/)) {
      const next = line + word;
      if (line && g.measureText(next).width > width) { lines.push(line.trimEnd()); line = word.trimStart(); } else line = next;
    }
    lines.push(line);
  }
  if (layouts.size > 2000) layouts.clear();
  layouts.set(key, lines);
  return lines;
}

function path(g: CanvasRenderingContext2D, s: Pick<Shape, "kind" | "x" | "y" | "w" | "h">) {
  g.beginPath();
  if (s.kind === "ellipse") g.ellipse(s.x + s.w / 2, s.y + s.h / 2, s.w / 2, s.h / 2, 0, 0, Math.PI * 2);
  else g.rect(s.x, s.y, s.w, s.h);
}

function drawShape(g: CanvasRenderingContext2D, s: Shape, pal: Palette, zoom: number, editing: boolean) {
  g.save();
  if (s.rot) { const cx = s.x + s.w / 2, cy = s.y + s.h / 2; g.translate(cx, cy); g.rotate(s.rot); g.translate(-cx, -cy); }
  const { fill } = pal.fills[s.fill], { stroke } = pal.fills[s.stroke];
  path(g, s);
  if (s.fill !== "none") { g.fillStyle = fill; g.fill(); }
  if (s.stroke !== "none") { g.lineWidth = 1 / zoom; g.strokeStyle = stroke; g.stroke(); }
  if (s.kind === "text" && s.text && !editing) {
    g.fillStyle = pal.ink;
    g.font = `${TEXT_SIZE}px ${pal.font}`;
    g.textBaseline = "top";
    g.save();
    g.beginPath(); g.rect(s.x, s.y, s.w, s.h); g.clip();
    layout(g, s.text, s.w).forEach((line, i) => g.fillText(line, s.x, s.y + i * TEXT_SIZE * LINE));
    g.restore();
  }
  if (s.kind === "frame") {
    g.fillStyle = pal.muted;
    g.font = `${12 / zoom}px ${pal.font}`;
    g.textBaseline = "bottom";
    g.fillText(s.text || "Frame", s.x, s.y - 4 / zoom);
  }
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

function tag(g: CanvasRenderingContext2D, x: number, y: number, text: string, color: string, pal: Palette, zoom: number) {
  g.save();
  g.font = `600 ${11 / zoom}px ${pal.font}`;
  const w = g.measureText(text).width + 10 / zoom, h = 16 / zoom;
  g.fillStyle = color;
  g.fillRect(x, y - h - 4 / zoom, w, h);
  g.fillStyle = pal.ground;
  g.textBaseline = "middle";
  g.fillText(text, x + 5 / zoom, y - h / 2 - 4 / zoom);
  g.restore();
}

/** Draw a frame. Returns how many shapes were drawn (what culling let through). */
export function draw(g: CanvasRenderingContext2D, scene: Scene, vp: Viewport, size: { w: number; h: number; dpr: number }, pal: Palette): number {
  const { doc, tree, moved } = scene, zoom = vp.zoom;
  g.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
  g.fillStyle = pal.ground;
  g.fillRect(0, 0, size.w, size.h);
  const view: Rect = { x: vp.x, y: vp.y, w: size.w / zoom, h: size.h / zoom };
  const at = (id: ShapeId) => moved.get(id) ?? doc.get(id);
  const visible = new Set<ShapeId>();
  for (const id of scene.index.query(view)) if (!moved.has(id)) visible.add(id);
  for (const id of moved.keys()) visible.add(id);
  const list = [...visible].filter((id) => { const s = at(id); return s && intersects(bounds(s), view); }).sort((a, b) => (tree.rank.get(a) ?? 0) - (tree.rank.get(b) ?? 0));

  g.setTransform(size.dpr * zoom, 0, 0, size.dpr * zoom, -vp.x * zoom * size.dpr, -vp.y * zoom * size.dpr);
  for (const id of list) drawShape(g, at(id)!, pal, zoom, id === scene.editing);

  for (const p of scene.peers) {
    const color = pal.peers[p.hue % 8]!;
    let first = true;
    for (const id of p.selection) {
      const s = at(id);
      if (!s) continue;
      const b = bounds(s);
      outline(g, b, color, zoom, true);
      if (first) { tag(g, b.x - 4 / zoom, b.y - 4 / zoom, p.name, color, pal, zoom); first = false; }
    }
  }
  for (const id of scene.selection) {
    const s = at(id);
    if (!s) continue;
    const b = bounds(s);
    outline(g, b, pal.accent, zoom, false);
    if (scene.handles && scene.selection.length === 1) {
      const r = 4 / zoom;
      for (const [, x, y] of handlePoints(b)) {
        g.fillStyle = pal.ground; g.fillRect(x - r, y - r, r * 2, r * 2);
        g.lineWidth = 1 / zoom; g.strokeStyle = pal.accent; g.strokeRect(x - r, y - r, r * 2, r * 2);
      }
    }
  }
  if (scene.draft) {
    g.save(); g.setLineDash([4 / zoom, 4 / zoom]);
    path(g, { kind: scene.draft.kind, ...scene.draft.rect });
    g.lineWidth = 1 / zoom; g.strokeStyle = pal.accent; g.stroke();
    g.restore();
  }
  if (scene.marquee) {
    const m = scene.marquee;
    g.fillStyle = pal.sel; g.fillRect(m.x, m.y, m.w, m.h);
    g.lineWidth = 1 / zoom; g.strokeStyle = pal.accent; g.strokeRect(m.x, m.y, m.w, m.h);
  }
  return list.length;
}
