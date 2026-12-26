// Comments to the Agent (Labs): a picture of the board around the shapes a comment is about, drawn the way the canvas draws
// itself, with each shape outlined and, when there are several, marked with the number its comment has in the message. It
// goes to the Agent with the comment, the way Talk and point sends the areas marked while talking, so the Agent sees the
// layout the words point at. Only shapes are drawn: no cursors, selections or names of the people on the board.
// `pictureView` is pure; `boardPicture` needs a 2D canvas and gives nothing where there is none.
import type { Picture } from "./annotate";
import type { Rect, ShapeId } from "./model";
import { draw, type Palette } from "./render";
import type { Layout } from "./spatial";
import type { ThingsNow } from "./thingDraw";
import type { Viewport } from "./tools";

/** The longest side of the picture, in pixels: enough to read a board's text, small enough to send quickly. */
export const PICTURE_MAX = { w: 1200, h: 900 };
const MAX_ZOOM = 2;
const MIN_PAD = 80;

/** One shape to mark: its world bounds and the number its comment has in the message. */
export interface PictureMark { n: number; rect: Rect }

/**
 * The part of the board to draw: the marked shapes' bounds with room around them (a third of their size, at least 80
 * canvas units), at the zoom that fits the picture's size, never above 2×. Null with nothing to mark.
 */
export function pictureView(rects: readonly Rect[], max = PICTURE_MAX): { vp: Viewport; w: number; h: number } | null {
  const ok = rects.filter((r) => [r.x, r.y, r.w, r.h].every(Number.isFinite));
  if (!ok.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of ok) { x0 = Math.min(x0, r.x); y0 = Math.min(y0, r.y); x1 = Math.max(x1, r.x + r.w); y1 = Math.max(y1, r.y + r.h); }
  const pad = Math.max(MIN_PAD, Math.max(x1 - x0, y1 - y0) / 3);
  const rw = x1 - x0 + pad * 2, rh = y1 - y0 + pad * 2;
  const zoom = Math.min(max.w / rw, max.h / rh, MAX_ZOOM);
  return { vp: { x: x0 - pad, y: y0 - pad, zoom }, w: Math.max(1, Math.round(rw * zoom)), h: Math.max(1, Math.round(rh * zoom)) };
}

/** Whether a colour paints solid: a see-through ground (Liquid Glass) would leave the picture transparent. */
function solid(g: CanvasRenderingContext2D, color: string): boolean {
  g.clearRect(0, 0, 1, 1);
  g.fillStyle = color;
  g.fillRect(0, 0, 1, 1);
  const px = g.getImageData?.(0, 0, 1, 1)?.data;
  return !px || px[3] === 255;
}

/** How light a colour is, 0 to 255; 0 when it cannot be read. */
function lightness(g: CanvasRenderingContext2D, color: string): number {
  g.clearRect(0, 0, 1, 1);
  g.fillStyle = color;
  g.fillRect(0, 0, 1, 1);
  const px = g.getImageData?.(0, 0, 1, 1)?.data;
  return px ? 0.299 * (px[0] ?? 0) + 0.587 * (px[1] ?? 0) + 0.114 * (px[2] ?? 0) : 0;
}

/**
 * The ground a picture is painted on: the theme's own when it paints solid; plain white or near-black, whichever the
 * text reads on, when the theme's ground is see-through (Liquid Glass). Uses, and clears, the context's top-left pixel.
 */
export function pictureGround(g: CanvasRenderingContext2D, pal: Palette): string {
  // style-ok: a picture to send or save, not the interface; a see-through theme ground needs a solid one under the shapes.
  return solid(g, pal.ground) ? pal.ground : lightness(g, pal.ink) > 128 ? "#1c1c1e" : "#ffffff";
}

/** What `paintBoard` shows: the board from `vp`, `w` by `h` CSS pixels, each `dpr` pixels of the canvas (1 when left out). */
export interface PictureFrame { vp: Viewport; w: number; h: number; dpr?: number }

/**
 * A new canvas with the board drawn on it the way the canvas draws itself (render.ts `draw`), shapes only: no cursors,
 * selections, handles or shapes in mid-drag. `ground` "solid" paints `pictureGround` under the shapes; "none" leaves
 * the picture see-through where nothing is drawn. Null when this engine has no 2D canvas. Shared by the picture sent to
 * the Agent and by PNG export (exportImage.ts). `things`, how cards of other apps' things are now, is for the person's own export
 * only: the Agent's picture shows what the board itself holds (docs/design/canvas-things.md).
 */
export function paintBoard(layout: Layout, pal: Palette, frame: PictureFrame, ground: "solid" | "none" = "solid", things: ThingsNow | null = null): { canvas: HTMLCanvasElement; g: CanvasRenderingContext2D; ground: string } | null {
  if (typeof document === "undefined") return null;
  const dpr = frame.dpr ?? 1;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(frame.w * dpr));
  canvas.height = Math.max(1, Math.round(frame.h * dpr));
  const g = canvas.getContext("2d");
  if (!g) return null;
  const under = ground === "none" ? "transparent" : pictureGround(g, pal);
  draw(g, { layout, moved: new Map(), selection: [], peers: [], marquee: null, draft: null, editing: null, handles: false, things }, frame.vp, { w: frame.w, h: frame.h, dpr }, { ...pal, stage: under, ground: under });
  return { canvas, g, ground: under };
}

/**
 * The picture, as base64 PNG, or null when this engine has no 2D canvas or cannot export one. Shapes are drawn with the
 * theme's colours; a see-through ground is replaced by plain white or near-black, whichever the text reads on.
 */
export function boardPicture(layout: Layout, pal: Palette, marks: readonly { n: number; shape: ShapeId }[]): Picture | null {
  try {
    const placed: PictureMark[] = [];
    for (const m of marks) { const rect = layout.bounds(m.shape); if (rect) placed.push({ n: m.n, rect }); }
    const view = pictureView(placed.map((m) => m.rect));
    const painted = view && paintBoard(layout, pal, view);
    if (!view || !painted) return null;
    const { canvas, g, ground } = painted;
    const { vp } = view, z = vp.zoom;
    g.setTransform(1, 0, 0, 1, 0, 0);
    // Use the message size, not the number of shapes still visible on the board.
    const numbered = marks.length > 1;
    const seen = new Map<string, number>();
    for (const m of placed) {
      const x = (m.rect.x - vp.x) * z, y = (m.rect.y - vp.y) * z, w = m.rect.w * z, h = m.rect.h * z;
      g.save();
      g.strokeStyle = pal.accent;
      g.lineWidth = 3;
      g.strokeRect(x - 4, y - 4, w + 8, h + 8);
      g.restore();
      if (!numbered) continue;
      // Two comments on one shape: their numbers sit side by side, not on top of each other.
      const key = `${Math.round(x)},${Math.round(y)}`, nth = seen.get(key) ?? 0;
      seen.set(key, nth + 1);
      const cx = x - 4 + nth * 26, cy = y - 4;
      g.save();
      g.beginPath();
      g.arc(cx, cy, 12, 0, Math.PI * 2);
      g.fillStyle = pal.accent;
      g.fill();
      g.fillStyle = ground;
      g.font = `600 13px ${pal.font}`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(String(m.n), cx, cy + 0.5);
      g.restore();
    }
    const url = canvas.toDataURL("image/png");
    const data = typeof url === "string" && url.startsWith("data:image/png;base64,") ? url.slice("data:image/png;base64,".length) : "";
    return data ? { mediaType: "image/png", data } : null;
  } catch {
    return null;
  }
}
