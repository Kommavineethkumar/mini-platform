// Follow along (Labs, `labsFollow`, off by default): ride along with a teammate. After Edge marks takes you to someone,
// a note offers "Follow"; from then on your view moves with theirs until you pan, zoom, press the board or Escape.
// While the switch is on your own view (its middle and zoom) rides along in presence, so a follower sees what you see;
// a teammate without it is followed by their pointer instead. Nothing is stored.
import type { CollabPeer } from "@mini/types";

/** The Canvas app's own Labs switch (manifest setting `labsFollow`): only an explicit `true` turns it on. */
export const followLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsFollow === true;

/** How long each step of the ride eases, in ms: short, so the view keeps up with a moving teammate. */
export const FOLLOW_EASE_MS = 240;

/** How long the "Follow" offer stays after you arrive at someone, in ms. */
export const FOLLOW_OFFER_MS = 6000;

/** Who I ride along with: their presence key (session, or id), name and colour. */
export type FollowWho = { key: string; name: string; hue: number };

/** What travels in presence: the board point in the middle of my view, and my zoom. */
export type LiveView = { cx: number; cy: number; zoom: number };

type Vp = { x: number; y: number; zoom: number };

/** My view as it travels: rounded so a still view is not sent again for a sub-pixel change. */
export function viewOf(vp: Vp, w: number, h: number): LiveView | null {
  if (!(w > 0) || !(h > 0) || !(vp.zoom > 0) || !Number.isFinite(vp.x) || !Number.isFinite(vp.y)) return null;
  const px = 1 / vp.zoom;
  return {
    cx: Math.round((vp.x + w / 2 / vp.zoom) / px) * px,
    cy: Math.round((vp.y + h / 2 / vp.zoom) / px) * px,
    zoom: Math.round(vp.zoom * 1000) / 1000,
  };
}

/** Whether two views would draw the board the same way (so the second need not be sent or followed). */
export function sameView(a: LiveView | null, b: LiveView | null): boolean {
  if (!a || !b) return a === b;
  return a.zoom === b.zoom && Math.abs(a.cx - b.cx) * a.zoom < 0.5 && Math.abs(a.cy - b.cy) * a.zoom < 0.5;
}

/** A teammate's shared view, if their presence carries a sound one. */
export function liveView(peer: Pick<CollabPeer, "live">): LiveView | null {
  const v = (peer.live as Record<string, unknown> | null | undefined)?.view as Record<string, unknown> | undefined;
  if (!v || typeof v !== "object") return null;
  const { cx, cy, zoom } = v;
  if (typeof cx !== "number" || typeof cy !== "number" || typeof zoom !== "number") return null;
  if (!Number.isFinite(cx) || !Number.isFinite(cy) || !(zoom > 0) || !Number.isFinite(zoom)) return null;
  return { cx, cy, zoom };
}

/** Where to look to follow someone: their view when they share one (at their zoom, within mine's limits), otherwise
 * their pointer at the zoom I have. Null when neither is known. */
export function followTarget(
  peer: Pick<CollabPeer, "live" | "cursor">, mine: Vp, w: number, h: number, limits: { min: number; max: number },
): { view: Vp; by: "view" | "pointer" } | null {
  if (!(w > 0) || !(h > 0)) return null;
  const v = liveView(peer);
  if (v) {
    const zoom = Math.min(limits.max, Math.max(limits.min, v.zoom));
    return { view: { x: v.cx - w / 2 / zoom, y: v.cy - h / 2 / zoom, zoom }, by: "view" };
  }
  const cx = peer.cursor?.x, cy = peer.cursor?.y;
  if (typeof cx !== "number" || typeof cy !== "number" || !Number.isFinite(cx) || !Number.isFinite(cy)) return null;
  return { view: { x: cx - w / 2 / mine.zoom, y: cy - h / 2 / mine.zoom, zoom: mine.zoom }, by: "pointer" };
}

/** Whether a key pressed on the board takes me off the ride: anything that moves my view or my work does. */
export function stopsFollowing(e: Pick<KeyboardEvent, "key">): boolean {
  return !["Shift", "Control", "Alt", "Meta", "CapsLock", "Tab"].includes(e.key);
}
