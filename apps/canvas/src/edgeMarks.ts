// Edge marks (Labs, `labsEdgeMarks`, off by default): a teammate whose pointer is somewhere on the board you cannot
// see shows as a small tab in their colour on the edge of your view, pointing the way to them. Press it and the view
// glides there. A tab wakes up (a soft pulse) while its person is doing something you might want to see: pointing with
// the laser, saying something by their pointer, or moving shapes. Nothing is stored; it reads presence you already get.
import type { CollabPeer } from "@mini/types";

/** The Canvas app's own Labs switch (manifest setting `labsEdgeMarks`): only an explicit `true` turns it on. */
export const edgeLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsEdgeMarks === true;

/** How far in from the edge a tab sits, in screen pixels: clear of the edge, inside the view. */
export const EDGE_INSET = 20;
/** How close two tabs may sit along an edge before the later one moves along to stay apart. */
export const EDGE_GAP = 28;
/** A pointer this far inside the view still counts as out of it: a cursor drawn at the very edge is hard to see. */
const EDGE_SLACK = 4;

type Pt = { x: number; y: number };

/** Where on the edge of a `w` by `h` view a tab for a pointer at screen point `p` goes, and the way it points
 * (degrees, 0 to the right, clockwise); null while the pointer is in view. */
export function edgeSpot(p: Pt, w: number, h: number, inset = EDGE_INSET): { x: number; y: number; angle: number } | null {
  if (w <= 2 * inset || h <= 2 * inset || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
  if (p.x >= EDGE_SLACK && p.x <= w - EDGE_SLACK && p.y >= EDGE_SLACK && p.y <= h - EDGE_SLACK) return null;
  const cx = w / 2, cy = h / 2, dx = p.x - cx, dy = p.y - cy;
  const hx = cx - inset, hy = cy - inset;
  // The ray from the middle of the view to the pointer, cut where it meets the inset box.
  // The side it meets sets that coordinate exactly, so tabs on one edge line up to the pixel.
  const tx = dx === 0 ? Infinity : hx / Math.abs(dx), ty = dy === 0 ? Infinity : hy / Math.abs(dy);
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
  if (tx <= ty) return { x: dx > 0 ? w - inset : inset, y: cy + dy * tx, angle };
  return { x: cx + dx * ty, y: dy > 0 ? h - inset : inset, angle };
}

/** Moves tabs that would sit on top of each other apart, in order, so each can still be seen and pressed. */
export function spread<T extends { x: number; y: number }>(spots: T[], w: number, h: number, gap = EDGE_GAP): T[] {
  const placed: T[] = [];
  for (const s of spots) {
    let { x, y } = s;
    const onSide = x <= EDGE_INSET + 1 || x >= w - EDGE_INSET - 1;
    for (let tries = 0; tries < 8 && placed.some((o) => Math.hypot(o.x - x, o.y - y) < gap); tries++) {
      if (onSide) y = Math.min(h - EDGE_INSET, y + gap); else x = Math.min(w - EDGE_INSET, x + gap);
    }
    placed.push({ ...s, x, y });
  }
  return placed;
}

/** The view that puts board point `at` in the middle of a `w` by `h` stage, at the zoom it has now. */
export function centredOn(at: Pt, vp: { zoom: number }, w: number, h: number): { x: number; y: number; zoom: number } {
  return { x: at.x - w / 2 / vp.zoom, y: at.y - h / 2 / vp.zoom, zoom: vp.zoom };
}

/** Whether a teammate is doing something worth a look: pointing with the laser, saying something, or moving shapes. */
export function busy(peer: Pick<CollabPeer, "live">): boolean {
  const live = peer.live;
  if (!live || typeof live !== "object") return false;
  return !!(live as Record<string, unknown>).laser || !!(live as Record<string, unknown>).say || !!(live as Record<string, unknown>).drag;
}

/** The letter a tab shows: the first letter of the name, as one character (not half of one). */
export function initialOf(name: string): string {
  const first = [...name.trim()][0];
  return first ? first.toLocaleUpperCase() : "?";
}
