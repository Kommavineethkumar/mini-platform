// Edge marks (Labs, edgeMarks.ts; EdgeTabs.tsx draws them): a tab on the edge of the view for each teammate whose pointer is out of it.
import type { JSX } from "preact";
import type { CollabPeer } from "@mini/types";
import { busy, edgeSpot, initialOf, spread } from "./edgeMarks";

type Peer = Pick<CollabPeer, "id" | "name" | "hue" | "cursor" | "live"> & { session?: string | undefined };

export function EdgeMarks(p: {
  peers: readonly Peer[];
  vp: { x: number; y: number; zoom: number };
  /** The stage's size in screen pixels. */
  w: number;
  h: number;
  /** Takes the view to a board point: whose pointer it is, and whether Shift was held (Follow along rides with them). */
  go(at: { x: number; y: number }, who: { key: string; name: string; hue: number }, shift: boolean): void;
}): JSX.Element | null {
  const { vp, w, h } = p;
  const spots: { key: string; peer: Peer; at: { x: number; y: number }; x: number; y: number; angle: number }[] = [];
  for (const peer of p.peers) {
    const cx = peer.cursor?.x, cy = peer.cursor?.y;
    if (typeof cx !== "number" || typeof cy !== "number" || !Number.isFinite(cx) || !Number.isFinite(cy)) continue;
    const s = edgeSpot({ x: (cx - vp.x) * vp.zoom, y: (cy - vp.y) * vp.zoom }, w, h);
    if (s) spots.push({ key: peer.session ?? peer.id, peer, at: { x: cx, y: cy }, ...s });
  }
  if (!spots.length) return null;
  return (
    <div class="edge-marks">
      {spread(spots, w, h).map((s) => (
        <button key={s.key} type="button" class="edge-mark" data-peer-hue={s.peer.hue % 8} data-busy={busy(s.peer) ? "" : undefined}
          style={{ transform: `translate(${Math.round(s.x)}px, ${Math.round(s.y)}px) translate(-50%, -50%)` }}
          aria-label={`Go to ${s.peer.name}`} title={`Go to ${s.peer.name}`} onClick={(e) => p.go(s.at, { key: s.key, name: s.peer.name, hue: s.peer.hue }, e.shiftKey)}>
          <span class="edge-mark-arrow" aria-hidden="true" style={{ transform: `rotate(${Math.round(s.angle)}deg)` }} />
          <span aria-hidden="true">{initialOf(s.peer.name)}</span>
        </button>
      ))}
    </div>
  );
}
