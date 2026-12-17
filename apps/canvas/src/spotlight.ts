// Spotlight (Labs, `labsSpotlight`, off by default): ask everyone on the board to follow you. Nobody is moved without
// saying so: each person sees a note with your name and chooses Follow or Not now. Following then works as Follow
// along does (follow.ts): their view rides with yours until they move the board, and it ends when you stop the spotlight.
// While it is on, the middle of your view and your zoom go out with your presence. Nothing is stored.
import type { CollabPeer } from "@mini/types";

/** The Canvas app's own Labs switch (manifest setting `labsSpotlight`): only an explicit `true` turns it on. */
export const spotlightLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsSpotlight === true;

/** What travels in presence while my spotlight is on: when it started, so an answer to one spotlight is not taken for
 * the next. */
export type LiveSpot = { s: number };

/** A teammate's spotlight, if their presence carries a sound one. */
export function liveSpot(peer: { id?: string; live?: unknown }): LiveSpot | null {
  const v = (peer.live as Record<string, unknown> | null | undefined)?.spot as Record<string, unknown> | undefined;
  if (!v || typeof v !== "object") return null;
  const s = v.s;
  return typeof s === "number" && Number.isFinite(s) && s > 0 ? { s } : null;
}

type Peer = Pick<CollabPeer, "id" | "name" | "hue"> & { live?: unknown; session?: string | undefined };

/** The key one spotlight is answered under: the person, and when their spotlight started. */
export const spotKey = (key: string, spot: LiveSpot): string => `${key}@${spot.s}`;

/** Whose spotlight to ask me about: the earliest one I have not answered and am not already following. */
export function invite(peers: readonly Peer[], answered: ReadonlySet<string>, followingKey: string | null):
  { key: string; name: string; hue: number; spot: LiveSpot } | null {
  let best: { key: string; name: string; hue: number; spot: LiveSpot } | null = null;
  for (const p of peers) {
    const spot = liveSpot(p);
    if (!spot) continue;
    const key = p.session ?? p.id;
    if (key === followingKey || answered.has(spotKey(key, spot))) continue;
    if (!best || spot.s < best.spot.s) best = { key, name: p.name, hue: p.hue, spot };
  }
  return best;
}

/** How many of the people here are riding along with me now: those whose shared view sits on mine. */
export function riders(peers: readonly { id?: string; live?: unknown }[], mine: { cx: number; cy: number; zoom: number } | null): number {
  if (!mine) return 0;
  let n = 0;
  for (const p of peers) {
    const v = (p.live as Record<string, unknown> | null | undefined)?.view as { cx?: unknown; cy?: unknown; zoom?: unknown } | undefined;
    if (!v || typeof v.cx !== "number" || typeof v.cy !== "number" || typeof v.zoom !== "number") continue;
    if (Math.abs(v.cx - mine.cx) * mine.zoom < 24 && Math.abs(v.cy - mine.cy) * mine.zoom < 24 && Math.abs(v.zoom - mine.zoom) < 0.01) n++;
  }
  return n;
}
