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
    // edgeSpot puts the chosen edge exactly on its inset; a near-corner top/bottom tab still slides horizontally.
    const onSide = s.x === EDGE_INSET || s.x === w - EDGE_INSET;
    const start = onSide ? s.y : s.x, min = EDGE_INSET, max = (onSide ? h : w) - EDGE_INSET;
    // Check the CSS pixel centers that EdgeTab actually renders.
    const fixed = Math.round(onSide ? s.x : s.y);
    const others = placed.map((o) => ({
      along: Math.round(onSide ? o.y : o.x),
      across: Math.abs(Math.round(onSide ? o.x : o.y) - fixed),
    }));
    const spaceAt = (v: number) => others.reduce((space, o) => Math.min(space, Math.hypot(Math.round(v) - o.along, o.across)), Infinity);
    let at = start;
    // Keep the usual increasing-axis placement when it can fit.
    for (let tries = 0; tries < 8 && at < max && spaceAt(at) < gap; tries++) at = Math.min(max, at + gap);
    if (spaceAt(at) < gap) {
      // Merge blocked screen-pixel intervals rather than checking every candidate against every neighbor.
      const end = Math.floor(max), target = Math.round(start);
      const blocked: [number, number][] = [];
      for (const o of others) {
        if (o.across >= gap) continue;
        const radius = Math.sqrt(gap * gap - o.across * o.across);
        // Only distances strictly below gap are blocked; tangency is a legal center.
        const low = Math.max(min, Math.floor(o.along - radius) + 1);
        const high = Math.min(end, Math.ceil(o.along + radius) - 1);
        if (low <= high) blocked.push([low, high]);
      }
      blocked.sort((a, b) => a[0] - b[0]);
      let free = min, best: number | null = null;
      const consider = (low: number, high: number) => {
        if (low > high) return;
        const next = Math.max(low, Math.min(target, high));
        if (best === null || Math.abs(next - start) < Math.abs(best - start)) best = next;
      };
      for (const [low, high] of blocked) {
        consider(free, low - 1);
        free = Math.max(free, high + 1);
        if (free > end) break;
      }
      consider(free, end);
      // An overcrowded edge cannot fit a full gap: keep every mark at its deterministic bounded fallback.
      if (best !== null) at = best;
    }
    placed.push({ ...s, x: onSide ? s.x : at, y: onSide ? at : s.y });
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
