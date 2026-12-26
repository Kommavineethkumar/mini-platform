// What changed, marked on an earlier version of the board: each item outlined in the colour of its kind with a small sign at
// its corner (so the colour is never the only thing that says it), an item that is not on the version shown drawn as a faint
// copy where it stands, and a moved one with a dashed box where it was and a line to where it is. Drawn over the board's own
// picture (render.ts), in screen pixels, so the marks are the same size at every zoom.
import { cornersOf } from "./clip";
import type { Rect, ShapeId } from "./model";
import { draw, type Palette } from "./render";
import { boxed, type Layout } from "./spatial";
import type { Viewport } from "./tools";
import type { Pt } from "./transform";
import type { Change, ChangeKind } from "./versionDiff";

export interface MarkedChanges {
  /** The version on show, and the board it is held against. */
  stage: Layout; other: Layout;
  /** Whether the version on show is the newer of the two, so a line from old to new runs the right way. */
  stageIsNewer: boolean;
  changes: readonly Change[];
  /** The kinds somebody pressed out of sight. */
  hidden: ReadonlySet<ChangeKind>;
  /** The item pointed at in the list: its mark is stronger. */
  lit: ShapeId | null;
  /** The ones ticked to be put back: filled in their colour. */
  picked: ReadonlySet<ShapeId>;
}

/** The theme colour of each kind. */
export const kindColour = (pal: Palette): Record<ChangeKind, string> => ({
  added: pal.fills.ok.stroke, moved: pal.fills.private.stroke, changed: pal.warn?.stroke ?? pal.fills.progress.stroke, removed: pal.fills.danger.stroke,
});
const GHOST_ALPHA = 0.42;
/** Past this many marks the signs at the corners would hide the board. */
const SIGNS_MAX = 160;
const SIGN_R = 8, PAD = 4;

const toScreen = (vp: Viewport) => (p: Pt): Pt => ({ x: (p.x - vp.x) * vp.zoom, y: (p.y - vp.y) * vp.zoom });
const boundsOf = (points: readonly Pt[]): Rect => {
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y), x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
};

/** Where an item is on the screen: its corners, or the points of its line. Null when it has no place there. */
export function outlineOf(layout: Layout, id: ShapeId, vp: Viewport): { points: Pt[]; line: boolean } | null {
  const at = toScreen(vp), path = layout.path(id);
  if (path) return path.points.length ? { points: path.points.map(at), line: true } : null;
  const s = boxed(layout.doc.get(id)), m = layout.transform(id);
  return s && m ? { points: cornersOf(m, s.w, s.h).map(at), line: false } : null;
}

function trace(g: CanvasRenderingContext2D, o: { points: Pt[]; line: boolean }, pad: number) {
  g.beginPath();
  const [a, b] = o.points;
  // An item that stands straight has a rounded box a little outside it; a turned one is outlined as it lies.
  if (!o.line && a && b && Math.abs(a.y - b.y) < 0.5) {
    const r = boundsOf(o.points);
    g.roundRect?.(r.x - pad, r.y - pad, r.w + 2 * pad, r.h + 2 * pad, 6);
    return;
  }
  o.points.forEach((p, i) => { if (i) g.lineTo(p.x, p.y); else g.moveTo(p.x, p.y); });
  if (!o.line) g.closePath();
}

/** A plus, an arrow, a pencil's stroke or a minus, in a round spot at `at`. */
function sign(g: CanvasRenderingContext2D, kind: ChangeKind, at: Pt, colour: string, on: string) {
  g.beginPath(); g.arc(at.x, at.y, SIGN_R + 1.5, 0, Math.PI * 2); g.fillStyle = on; g.fill();
  g.beginPath(); g.arc(at.x, at.y, SIGN_R, 0, Math.PI * 2); g.fillStyle = colour; g.fill();
  g.strokeStyle = on; g.lineWidth = 1.75; g.lineCap = "round"; g.lineJoin = "round";
  g.beginPath();
  const { x, y } = at;
  if (kind === "added" || kind === "removed") { g.moveTo(x - 3.5, y); g.lineTo(x + 3.5, y); }
  if (kind === "added") { g.moveTo(x, y - 3.5); g.lineTo(x, y + 3.5); }
  if (kind === "moved") { g.moveTo(x - 3.5, y); g.lineTo(x + 3.5, y); g.moveTo(x + 0.8, y - 2.8); g.lineTo(x + 3.6, y); g.lineTo(x + 0.8, y + 2.8); }
  if (kind === "changed") { g.moveTo(x - 3.4, y + 3.4); g.lineTo(x - 2.6, y + 0.8); g.lineTo(x + 1.8, y - 3.4); g.lineTo(x + 3.4, y - 1.8); g.lineTo(x - 0.8, y + 2.6); g.closePath(); }
  g.stroke();
}

function arrow(g: CanvasRenderingContext2D, from: Pt, to: Pt, colour: string) {
  const len = Math.hypot(to.x - from.x, to.y - from.y);
  if (len < 14) return;
  const ux = (to.x - from.x) / len, uy = (to.y - from.y) / len, head = 7;
  g.strokeStyle = colour; g.lineWidth = 1.5; g.setLineDash([]);
  g.beginPath(); g.moveTo(from.x, from.y); g.lineTo(to.x - ux * head, to.y - uy * head); g.stroke();
  g.beginPath(); g.moveTo(to.x, to.y); g.lineTo(to.x - ux * head - uy * 4, to.y - uy * head + ux * 4); g.lineTo(to.x - ux * head + uy * 4, to.y - uy * head - ux * 4); g.closePath();
  g.fillStyle = colour; g.fill();
  g.beginPath(); g.arc(from.x, from.y, 2.5, 0, Math.PI * 2); g.fill();
}

/** Draws the marks over the picture of `stage` that `g` already holds. */
export function drawChanges(g: CanvasRenderingContext2D, m: MarkedChanges, vp: Viewport, size: { w: number; h: number; dpr: number }, pal: Palette): void {
  const shown = m.changes.filter((c) => !m.hidden.has(c.kind));
  if (!shown.length) return;
  const colours = kindColour(pal), missing = new Set(shown.filter((c) => !m.stage.doc.has(c.id)).map((c) => c.id));
  if (missing.size && typeof document !== "undefined") {
    const copy = document.createElement("canvas");
    copy.width = Math.max(1, Math.round(size.w * size.dpr)); copy.height = Math.max(1, Math.round(size.h * size.dpr));
    const on = copy.getContext("2d");
    if (on) {
      draw(on, { layout: m.other, moved: new Map(), selection: [], peers: [], marquee: null, draft: null, editing: null, handles: false, focus: { keep: missing, alpha: 0 } }, vp, size, { ...pal, stage: "transparent" });
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = GHOST_ALPHA;
      g.drawImage(copy, 0, 0);
      g.globalAlpha = 1;
    }
  }
  g.save();
  g.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
  const near = (r: Rect) => r.x < size.w + 40 && r.y < size.h + 40 && r.x + r.w > -40 && r.y + r.h > -40;
  const signs: { kind: ChangeKind; at: Pt }[] = [];
  // The one pointed at goes last, over the rest.
  for (const c of [...shown].sort((a, b) => Number(a.id === m.lit) - Number(b.id === m.lit))) {
    const colour = colours[c.kind], gone = missing.has(c.id), here = outlineOf(gone ? m.other : m.stage, c.id, vp);
    if (!here) continue;
    const box = boundsOf(here.points), lit = c.id === m.lit || m.picked.has(c.id);
    const was = c.kind === "moved" || (c.kind === "changed" && c.about.startsWith("Moved")) ? outlineOf(m.other, c.id, vp) : null;
    if (!near(box) && !(was && near(boundsOf(was.points)))) continue;
    if (was) {
      const old = boundsOf(was.points);
      trace(g, was, PAD); g.globalAlpha = 0.8; g.setLineDash([4, 4]); g.strokeStyle = colour; g.lineWidth = 1.25; g.stroke(); g.setLineDash([]); g.globalAlpha = 1;
      if (!was.line) {
        const a = { x: old.x + old.w / 2, y: old.y + old.h / 2 }, b = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
        if (m.stageIsNewer) arrow(g, a, b, colour); else arrow(g, b, a, colour);
      }
    }
    trace(g, here, PAD);
    if (here.line) { g.globalAlpha = lit ? 0.45 : 0.28; g.strokeStyle = colour; g.lineWidth = lit ? 10 : 7; g.lineJoin = "round"; g.lineCap = "round"; g.stroke(); g.globalAlpha = 1; }
    else {
      if (lit || m.picked.has(c.id)) { g.globalAlpha = m.picked.has(c.id) ? 0.24 : 0.12; g.fillStyle = colour; g.fill(); g.globalAlpha = 1; }
      g.setLineDash(gone ? [6, 4] : []); g.strokeStyle = colour; g.lineWidth = lit ? 3 : 2; g.stroke(); g.setLineDash([]);
    }
    const mid = here.points[Math.floor((here.points.length - 1) / 2)], next = here.points[Math.floor((here.points.length - 1) / 2) + 1];
    signs.push({ kind: c.kind, at: here.line && mid && next ? { x: (mid.x + next.x) / 2, y: (mid.y + next.y) / 2 } : { x: box.x - PAD, y: box.y - PAD } });
  }
  if (signs.length <= SIGNS_MAX) for (const s of signs) sign(g, s.kind, s.at, colours[s.kind], pal.ground);
  g.restore();
}
