// Edge marks (Labs, edgeMarks.ts; EdgeTabs.tsx draws them): a tab on the edge of the view for each teammate whose pointer is out of it.
import type { JSX, RefObject } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";
import { frameHidden } from "@mini/kit";
import type { CollabPeer } from "@mini/types";
import { busy, EDGE_INSET, edgeSpot, initialOf, sideEdge, spread } from "./edgeMarks";

type Peer = Pick<CollabPeer, "id" | "name" | "hue" | "cursor" | "live"> & { session?: string | undefined };
type Edge = "left" | "right" | "top" | "bottom";

function edgeOf(spot: { x: number; y: number }, width: number): Edge {
  return sideEdge(spot.x, width) ?? (spot.y === EDGE_INSET ? "top" : "bottom");
}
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
        if (button.isConnected || board.current !== canvas || !canvas.isConnected || canvas.hidden || frameHidden(doc)) return;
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
  /** Takes the view to a board point: whose pointer it is, and whether Shift was held (Follow along rides with them). */
  go(at: { x: number; y: number }, who: { key: string; name: string; hue: number }, shift: boolean): void;
  /** Receives focus if a focused marker goes away. */
  board?: RefObject<HTMLCanvasElement>;
}): JSX.Element | null {
  const { vp, w, h } = p;
  const spots: { key: string; peer: Peer; edge: Edge; at: { x: number; y: number }; x: number; y: number; angle: number }[] = [];
  for (const peer of p.peers) {
    const cx = peer.cursor?.x, cy = peer.cursor?.y;
    if (typeof cx !== "number" || typeof cy !== "number" || !Number.isFinite(cx) || !Number.isFinite(cy)) continue;
    const s = edgeSpot({ x: (cx - vp.x) * vp.zoom, y: (cy - vp.y) * vp.zoom }, w, h);
    if (s) spots.push({ key: peer.session ?? peer.id, peer, edge: edgeOf(s, w), at: { x: cx, y: cy }, ...s });
  }
  if (!spots.length) return null;
  const placed = spread(spots, w, h);
  const byName = new Map<string, Map<Edge, typeof placed>>();
  for (const spot of placed) {
    const edges = byName.get(spot.peer.name) ?? new Map<Edge, typeof placed>();
    const marks = edges.get(spot.edge) ?? [];
    marks.push(spot);
    edges.set(spot.edge, marks);
    byName.set(spot.peer.name, edges);
  }
  const hints = new Map<string, string>();
  for (const edges of byName.values()) {
    for (const [edge, marks] of edges) {
      if (edges.size === 1 && marks.length === 1) continue;
      // Describe visible placement, not join order. Sorting these groups does not move the buttons.
      const vertical = edge === "left" || edge === "right";
      marks.sort(vertical ? (a, b) => a.y - b.y : (a, b) => a.x - b.x);
      marks.forEach((mark, i) => {
        hints.set(mark.key, `, ${edge} edge${marks.length > 1 ? `, ${i + 1} of ${marks.length}` : ""}`);
      });
    }
  }
  return (
    <div class="edge-marks">
      {placed.map((s) => {
        const label = `Go to ${s.peer.name}${hints.get(s.key) ?? ""}`;
        return <button key={s.key} type="button" class="edge-mark" data-peer-hue={s.peer.hue % 8} data-busy={busy(s.peer) ? "" : undefined}
          style={{ transform: `translate(${Math.round(s.x)}px, ${Math.round(s.y)}px) translate(-50%, -50%)` }}
          aria-label={label} title={label} onClick={(e) => p.go(s.at, { key: s.key, name: s.peer.name, hue: s.peer.hue }, e.shiftKey)}>
          <span class="edge-mark-arrow" aria-hidden="true" style={{ transform: `rotate(${Math.round(s.angle)}deg)` }} />
          <span aria-hidden="true">{initialOf(s.peer.name)}</span>
        </button>;
      })}
    </div>
  );
}
