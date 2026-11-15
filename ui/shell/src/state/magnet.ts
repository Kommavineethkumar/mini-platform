// Window-to-window magnetism (docs/design/magnetic-layout-and-runtimes.md § 2.7). The desktop (crates/mini-desktop
// magnet.rs) or, in `mini serve`, the browser bus (runtimeBus.ts) says when this window is near another one; the shell
// shows it (frame/MagnetOverlay.tsx). The geometry below is the same as the desktop's, for the browser.
import { signal } from "@preact/signals";

/** Logical px between facing edges. */
export const REACH = 28;
/** Hysteresis: stay "near" until farther than this. */
export const RELEASE = 44;
/** Share of the shorter facing edge that must overlap. */
export const MIN_OVERLAP = 0.35;
/** How long a let-go window used to wait before merging on its own. Nothing merges on a timer any more (the person
 * presses Merge); the constant stays for the code that imports it. */
export const ARM_MS = 1200;

export type MagnetSide = "left" | "right" | "bottom";
export interface MagnetState { role: "source" | "target"; peer: string; peerTitle: string; side: MagnetSide; gap: number; armed?: boolean }

export const magnet = signal<MagnetState | null>(null);
/** Core setting `layout.magneticAttach` (default on). Off: no offer is ever shown. */
export const magneticAttach = signal(true);

let titleOf: (windowId: string) => string | undefined = () => undefined;
/** How a peer window is named in the banner (the bus knows the titles). */
export function setPeerTitles(f: (windowId: string) => string | undefined) { titleOf = f; }

const WIN = /^[A-Za-z0-9_:-]{1,80}$/;
/** Validate a magnet message. `undefined`: malformed. `null`: the offer is over. */
export function parseMagnet(raw: unknown): MagnetState | null | undefined {
  if (raw === null) return null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  if (r.role !== "source" && r.role !== "target") return undefined;
  if (typeof r.peer !== "string" || !WIN.test(r.peer)) return undefined;
  if (r.side !== "left" && r.side !== "right" && r.side !== "bottom") return undefined;
  if (typeof r.gap !== "number" || !Number.isFinite(r.gap)) return undefined;
  const given = typeof r.peerTitle === "string" && r.peerTitle.trim() ? r.peerTitle.slice(0, 120) : undefined;
  const peerTitle = given ?? titleOf(r.peer) ?? (r.peer === "main" ? "Main" : "the other window");
  // Only the window being dragged can be "let go": a target is never armed.
  return { role: r.role, peer: r.peer, peerTitle, side: r.side, gap: Math.max(0, r.gap), ...(r.armed === true && r.role === "source" ? { armed: true } : {}) };
}

/** Installed as `__MINI_SHELL__.magnet`. */
export function receiveMagnet(raw: unknown): boolean {
  const m = parseMagnet(raw);
  if (m === undefined) return false;
  magnet.value = m && magneticAttach.value ? m : null;
  return true;
}

/** The other end of an offer: what "Switch side" turns this window into. */
export const otherRole = (r: MagnetState["role"]): MagnetState["role"] => (r === "source" ? "target" : "source");
/** How strongly the edge glows: 1 touching, 0 at the reach. */
export const pull = (gap: number) => Math.max(0, Math.min(1, 1 - gap / REACH));
/** The edge views arrive at in the *target* window, given the target's facing side. */
export const edgeFor = (side: MagnetSide): "left" | "right" | "dock" => (side === "bottom" ? "dock" : side);

// ---------------------------------------------------------------- geometry (the browser's copy of magnet.rs)
export interface Rect { x: number; y: number; w: number; h: number }
export type Side = "left" | "right" | "top" | "bottom";
export interface Near { peer: string; /** The moving window's side that faces the peer. */ side: Side; gap: number }
export const opposite = (s: Side): Side => (s === "left" ? "right" : s === "right" ? "left" : s === "top" ? "bottom" : "top");

const overlap = (a0: number, a1: number, b0: number, b1: number) => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

/** The closest window `moving` could attach to, or null. `was` gives hysteresis. `top` is never offered. */
export function nearest(moving: { id: string; rect: Rect }, others: readonly { id: string; rect: Rect }[], was: Near | null = null): Near | null {
  const m = moving.rect;
  let best: Near | null = null;
  for (const o of others) {
    if (o.id === moving.id) continue;
    const r = o.rect;
    const v = overlap(m.y, m.y + m.h, r.y, r.y + r.h), h = overlap(m.x, m.x + m.w, r.x, r.x + r.w);
    const cands: [Side, number, number][] = [
      ["right", r.x - (m.x + m.w), v / Math.min(m.h, r.h)],
      ["left", m.x - (r.x + r.w), v / Math.min(m.h, r.h)],
      ["bottom", r.y - (m.y + m.h), h / Math.min(m.w, r.w)],
    ];
    for (const [side, gap, share] of cands) {
      if (!(gap >= 0) || !(share >= MIN_OVERLAP)) continue; // overlapping windows and diagonal neighbours: no offer
      const reach = was && was.peer === o.id && was.side === side ? RELEASE : REACH;
      if (gap <= reach && (!best || gap < best.gap)) best = { peer: o.id, side, gap };
    }
  }
  return best;
}
