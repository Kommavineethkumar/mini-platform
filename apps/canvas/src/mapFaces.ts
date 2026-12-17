// People on the overview (Labs, `labsMapFaces`, off by default). The overview in the stage's corner (Overview.tsx) is the
// board in small; with this on it also shows where everyone else is: a dot in each person's colour at their pointer
// (or the middle of their view), and, when they share their view (Follow along), a thin outline of roughly what they
// see. Their outline is drawn the size of your own screen at their zoom, because presence carries only its middle and
// zoom. A teammate out of view brings the overview up even on a board that fits, and its map grows to take them in.
// Pointing at a dot names them; a click on it glides your view to them. Everything is read from presence as it
// arrives; nothing is kept.
import type { Rect } from "./model";
import type { OverviewMap } from "./Overview";
import { pointOf } from "./rollcall";
import { liveView } from "./follow";
import type { CollabPeer } from "@mini/types";
import type { Pt } from "./tools";

/** The Labs switch. Off unless the setting is exactly true. */
export const facesLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as { labsMapFaces?: unknown }).labsMapFaces === true;

/** How near, in overview pixels, a press or the pointer has to be to a dot to mean that person. */
export const FACE_HIT = 9;

type Peer = { id?: string; session?: string; name?: string; hue?: number; live?: unknown; cursor?: { x?: number; y?: number } };

/** One person on the overview. */
export type Face = {
  key: string;
  name: string;
  hue: number;
  /** Their pointer on the board, else the middle of their view. */
  at: Pt;
  /** Roughly what they see, when they share their view. */
  view: Rect | null;
};

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

/**
 * Everyone who can be placed on the board, from presence. `w` and `h` are this stage's size: a shared view is drawn that
 * size at its owner's zoom.
 */
export function facesOf(peers: readonly Peer[], w: number, h: number): Face[] {
  const out: Face[] = [];
  peers.forEach((peer, i) => {
    const at = pointOf(peer);
    if (!at) return;
    const v = liveView(peer as Pick<CollabPeer, "live">);
    const view = v && w > 0 && h > 0 ? { x: v.cx - w / 2 / v.zoom, y: v.cy - h / 2 / v.zoom, w: w / v.zoom, h: h / v.zoom } : null;
    out.push({ key: peer.session ?? peer.id ?? `peer-${i}`, name: peer.name?.trim() || "Someone", hue: finite(peer.hue) ? peer.hue : 0, at, view });
  });
  return out;
}

/** The box around every face: their dots and the views they share. Null for nobody. */
export function facesBounds(faces: readonly Face[]): Rect | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const take = (x: number, y: number) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  for (const f of faces) {
    take(f.at.x, f.at.y);
    if (f.view) { take(f.view.x, f.view.y); take(f.view.x + f.view.w, f.view.y + f.view.h); }
  }
  return faces.length ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/** The smallest box holding both (either may be absent). */
export function union(a: Rect | null, b: Rect | null): Rect | null {
  if (!a) return b;
  if (!b) return a;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/** The face whose dot is nearest overview point `p`, within `r` pixels; null when none is that near. */
export function faceAt(m: OverviewMap, faces: readonly Face[], p: Pt, r = FACE_HIT): Face | null {
  let best: Face | null = null, d = r;
  for (const f of faces) {
    const q = { x: (f.at.x - m.x) * m.scale + m.ox, y: (f.at.y - m.y) * m.scale + m.oy };
    const e = Math.hypot(q.x - p.x, q.y - p.y);
    if (e <= d) { d = e; best = f; }
  }
  return best;
}

/** A short key for what the faces would draw, so the overview paints again only when someone moved by a pixel. */
export function facesKey(faces: readonly Face[], m: OverviewMap | null, hover: string | null): string {
  const s = m?.scale ?? 1, round = (n: number) => Math.round(n * s);
  const one = (f: Face) => {
    const view = f.view ? `:${round(f.view.x)},${round(f.view.y)},${round(f.view.w)}` : "";
    return `${f.key}:${f.hue}:${round(f.at.x)},${round(f.at.y)}${view}`;
  };
  return `${faces.map(one).join("|")}#${hover ?? ""}`;
}
