// Laser (Labs, laser.ts): draws everyone's laser trail and the shapes their loops ring, over the board. It takes no
// pointer, so the board under it stays in reach; it runs a frame loop only while something is still fading.
import { useEffect, useRef, useState } from "preact/hooks";
import type { CollabPeer } from "@mini/types";
import { RING_MS, emptyTrail, glow, ingest, liveLaser, prune, release, segments, type LiveLaser, type Trail } from "./laser";

type Rect = { x: number; y: number; w: number; h: number };
/** Lets the board show my own trail the moment I draw it, from what my presence sends. */
export interface LaserHandle { mine(l: LiveLaser | null): void }

const SELF = "\u0000me";
/** Room round a ringed shape, in screen pixels, so the ring sits clear of its outline. */
const RING_GAP = 6;

export function LaserLayer(p: {
  peers: readonly (Pick<CollabPeer, "id" | "hue" | "live"> & { session?: string | undefined })[];
  selfHue: number;
  vp: { x: number; y: number; zoom: number };
  boundsOf(id: string): Rect | undefined;
  handle: { current: LaserHandle | null };
  /** For tests: the clock. */
  now?: () => number;
}) {
  const clock = p.now ?? (() => performance.now());
  const trails = useRef(new Map<string, { trail: Trail; hue: number }>());
  const [, setTick] = useState(0);
  const frame = useRef<number | null>(null);
  const alive = useRef(true);

  const run = () => {
    if (frame.current !== null || !alive.current) return;
    const step = () => {
      frame.current = null;
      if (!alive.current) return;
      const now = clock();
      let any = false;
      for (const v of trails.current.values()) if (prune(v.trail, now)) any = true;
      setTick((n) => n + 1);
      if (any) frame.current = requestAnimationFrame(step);
    };
    frame.current = requestAnimationFrame(step);
  };

  const take = (key: string, hue: number, l: LiveLaser) => {
    let v = trails.current.get(key);
    if (!v) { v = { trail: emptyTrail(), hue }; trails.current.set(key, v); }
    v.hue = hue;
    if (ingest(v.trail, l, clock())) run();
  };

  p.handle.current = { mine: (l) => { if (l) take(SELF, p.selfHue, l); } };

  // What the peers' presence says now, taken in on each render (presence changes render the board). A trail is kept,
  // faded or not, for as long as its person is here, so points already shown are not shown again; it goes when they do.
  const here = new Set<string>([SELF]);
  for (const peer of p.peers) {
    const key = peer.session ?? peer.id, l = liveLaser(peer);
    here.add(key);
    if (l) take(key, peer.hue % 8, l);
    else { const v = trails.current.get(key); if (v && release(v.trail, clock())) run(); }
  }
  for (const k of trails.current.keys()) if (!here.has(k)) trails.current.delete(k);

  useEffect(() => () => { alive.current = false; if (frame.current !== null) cancelAnimationFrame(frame.current); }, []);

  const now = clock(), { vp } = p;
  const sx = (x: number) => (x - vp.x) * vp.zoom, sy = (y: number) => (y - vp.y) * vp.zoom;
  const shown = [...trails.current.entries()].filter(([, v]) => v.trail.pts.length || v.trail.rings.length || v.trail.kept.length);
  if (!shown.length) return null;
  return (
    <svg class="laser-layer" aria-hidden="true">
      {shown.map(([key, { trail, hue }]) => (
        <g key={key} data-peer-hue={hue}>
          {trail.rings.map((r) => {
            const o = Math.max(0, 1 - (now - r.t) / RING_MS);
            return r.ids.map((id) => {
              const b = p.boundsOf(id);
              return b ? <rect key={`${r.s}:${id}`} class="laser-ring" x={sx(b.x) - RING_GAP} y={sy(b.y) - RING_GAP} width={b.w * vp.zoom + 2 * RING_GAP} height={b.h * vp.zoom + 2 * RING_GAP} rx={RING_GAP} opacity={o} /> : null;
            });
          })}
          {trail.kept.map((k) => (
            <path key={k.s} class="laser-line" fill="none" stroke-linejoin="round" d={k.pts.map((q, i) => `${i ? "L" : "M"}${sx(q.x)} ${sy(q.y)}`).join("")} opacity={k.t === null ? 1 : glow(now - k.t)} />
          ))}
          {segments(trail, now).map((s, i) => (
            <line key={i} class="laser-line" x1={sx(s.a.x)} y1={sy(s.a.y)} x2={sx(s.b.x)} y2={sy(s.b.y)} opacity={s.o} />
          ))}
        </g>
      ))}
    </svg>
  );
}
