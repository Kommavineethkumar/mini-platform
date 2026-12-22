// Edge marks (Labs, edgeMarks.ts; EdgeTabs.tsx draws them): a tab on the edge of the view for each teammate whose pointer is out of it.
import type { JSX, RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { frameHidden } from "@mini/kit";
import type { CollabPeer } from "@mini/types";
import { busy, edgeSpot, initialOf, spread } from "./edgeMarks";

type Peer = Pick<CollabPeer, "id" | "name" | "hue" | "cursor" | "live"> & { session?: string | undefined };
type Spot = { key: string; peer: Peer; at: { x: number; y: number }; x: number; y: number; angle: number };

function EdgeTab({ spot: s, go, board }: { spot: Spot; go: (at: Spot["at"]) => void; board?: RefObject<HTMLCanvasElement> }) {
  const ref = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const button = ref.current;
    if (!button || !board) return;
    return () => {
      const doc = button.ownerDocument, canvas = board.current;
      if (!canvas || doc.activeElement !== button) return;
      // The view can glide past a focused marker or a peer can move away. Only restore lost focus once it is gone.
      queueMicrotask(() => {
        if (button.isConnected || board.current !== canvas || !canvas.isConnected || canvas.hidden || frameHidden(doc) || !doc.hasFocus()) return;
        const focused = doc.activeElement;
        if (!focused || focused === doc.body || focused === button) canvas.focus({ preventScroll: true });
      });
    };
  }, [board]);
  return (
    <button ref={ref} type="button" class="edge-mark" data-peer-hue={s.peer.hue % 8} data-busy={busy(s.peer) ? "" : undefined}
      style={{ transform: `translate(${Math.round(s.x)}px, ${Math.round(s.y)}px) translate(-50%, -50%)` }}
      aria-label={`Go to ${s.peer.name}`} title={`Go to ${s.peer.name}`} onClick={() => go(s.at)}>
      <span class="edge-mark-arrow" aria-hidden="true" style={{ transform: `rotate(${Math.round(s.angle)}deg)` }} />
      <span aria-hidden="true">{initialOf(s.peer.name)}</span>
    </button>
  );
}

export function EdgeMarks(p: {
  peers: readonly Peer[];
  vp: { x: number; y: number; zoom: number };
  /** The stage's size in screen pixels. */
  w: number;
  h: number;
  /** Takes the view to a board point. */
  go(at: { x: number; y: number }): void;
  /** Receives focus if a focused marker goes away. */
  board?: RefObject<HTMLCanvasElement>;
}): JSX.Element | null {
  const { vp, w, h } = p;
  const spots: Spot[] = [];
  for (const peer of p.peers) {
    const cx = peer.cursor?.x, cy = peer.cursor?.y;
    if (typeof cx !== "number" || typeof cy !== "number" || !Number.isFinite(cx) || !Number.isFinite(cy)) continue;
    const s = edgeSpot({ x: (cx - vp.x) * vp.zoom, y: (cy - vp.y) * vp.zoom }, w, h);
    if (s) spots.push({ key: peer.session ?? peer.id, peer, at: { x: cx, y: cy }, ...s });
  }
  if (!spots.length) return null;
  return (
    <div class="edge-marks">
      {spread(spots, w, h).map((s) => <EdgeTab key={s.key} spot={s} go={p.go} {...(p.board ? { board: p.board } : {})} />)}
    </div>
  );
}
