// Doorway: people coming into and leaving a shared room move like people, not like list items. A newcomer pops in at
// the end of the presence stack with a ring blooming once in their colour; the others make room on a spring. Someone who
// leaves stays as a ghost for a moment, then folds away while the rest close the gap. A dropped connection that comes
// back is a return, not a leave and a join. Several arriving together come in as one wave, a beat apart. In a canvas
// their pointer flies out of their chip onto the board, and flies back into it when they go. And what happened while
// you were not looking is told when you look again, and the arrivals replay.
//
// The model (who is arriving, here, leaving, back) is doorwayModel.ts; this file is the motion, on the kit's springs
// (spring.ts). Reduced motion (Settings › General › Motion, else the system): nothing travels or blooms; people appear,
// turn into a ghost and go in place, and every change is still announced. Colours are theme tokens only: a person's
// `--peer-N` hue, `--ground`, `--faint`, and a theme pack's own token `x-arrival`, which, when a pack sets it, colours the
// ring that blooms around a newcomer (each person's own hue otherwise). CSS in doorway.css.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import { Icon } from "./components";
import { peerHue, peerInitials, peerName, peerShape, PeerCursor, type CollabPeerLike } from "./collab";
import { frameHidden, onFrameHidden, reducedMotion } from "./motion";
import { SPRINGS, springAnimator, type SpringAnimator } from "./spring";
import {
  awaySentence, DOOR, doorSentence, nextSettle, settleTrack, trackPresence,
  type DoorEvent, type DoorItem, type DoorOpts, type DoorPeerLike, type DoorPhase, type DoorTrack,
} from "./doorwayModel";
import "./doorway.css";

export * from "./doorwayModel";

// ---------------------------------------------------------------- following a room

export interface Doorway<P extends DoorPeerLike = DoorPeerLike> {
  /** Everyone to draw, in a stable order: people here, arriving, coming back, and ghosts of those who just left. */
  items: DoorItem<P>[];
  /** The last change in words, for a polite live region ("Asha and Ben joined."). */
  said: string;
  /** For a few seconds after you look again: what changed while you were away. */
  away: string | null;
}

const AWAY_MS = 6000;

function sameTrack<P extends DoorPeerLike>(a: DoorTrack<P>, b: DoorTrack<P>): boolean {
  return a.items.length === b.items.length && a.items.every((it, i) => {
    const o = b.items[i];
    return !!o && it.key === o.key && it.phase === o.phase && it.since === o.since && it.peer === o.peer;
  });
}

/**
 * Follow a presence list (a room's `presence()`, a live session's people) and keep the Doorway model of it: who is
 * arriving, here, coming back or just left, what to announce, and what changed while this frame was hidden.
 */
export function useDoorway<P extends DoorPeerLike>(
  peers: readonly P[],
  o?: DoorOpts & { returnSource?: { freshPresence?(): readonly P[] } | null },
): Doorway<P> {
  const [track, setTrack] = useState<DoorTrack<P>>(() => trackPresence<P>(null, peers, Date.now(), o).track);
  const ref = useRef(track);
  ref.current = track;
  const [said, setSaid] = useState("");
  const [away, setAway] = useState<string | null>(null);
  const hidden = useRef(frameHidden());
  const missed = useRef<DoorEvent<P>[]>([]);
  const first = useRef(true);
  const source = useRef(o?.returnSource);
  const opts = useRef(o);
  opts.current = o;

  useEffect(() => {
    // A regular SDK presence event can race the timer that removes another, already expired peer.
    const current = hidden.current ? peers : o?.returnSource?.freshPresence?.() ?? peers;
    if (source.current !== o?.returnSource) {
      source.current = o?.returnSource;
      missed.current = [];
      hidden.current = frameHidden();
      const next = trackPresence<P>(null, current, Date.now(), opts.current).track;
      ref.current = next;
      setTrack(next);
      setSaid("");
      setAway(null);
      return;
    }
    if (first.current) { first.current = false; return; }
    const { track: next, events } = trackPresence(ref.current, current, Date.now(), opts.current);
    if (!events.length && sameTrack(next, ref.current)) return;
    ref.current = next;
    setTrack(next);
    if (!events.length) return;
    if (hidden.current) missed.current.push(...events);
    else { const s = doorSentence(events); if (s) setSaid(s); }
  }, [peers, o?.returnSource]);

  // Arrivals become "here", ghosts fold away, each when it is due.
  useEffect(() => {
    const ms = nextSettle(track, Date.now(), opts.current);
    if (ms === null) return;
    const t = setTimeout(() => {
      const next = settleTrack(ref.current, Date.now(), opts.current);
      if (next !== ref.current) { ref.current = next; setTrack(next); }
    }, ms + 16);
    return () => clearTimeout(t);
  }, [track]);

  // Out of sight, changes are kept, not played. Back in sight, they are told once and the arrivals replay as a wave.
  useEffect(() => onFrameHidden((h) => {
    hidden.current = h;
    if (h) return;
    const src = opts.current?.returnSource;
    if (src !== source.current) return; // Never reconcile an old room's missed events against a new room.
    const events = missed.current;
    missed.current = [];
    const now = Date.now();
    let next = ref.current;
    // The SDK suspends expiry timers offscreen. Reconcile its fresh snapshot before announcing, not after timers restart.
    const peersNow = src?.freshPresence?.();
    if (peersNow) {
      const resumed = trackPresence(next, peersNow, now, opts.current);
      next = resumed.track;
      events.push(...resumed.events);
    }
    const text = awaySentence(events);
    if (text) { setSaid(text); setAway(text); }
    const joined = new Set(events.filter((e) => e.kind === "join").map((e) => e.peer.id));
    if (joined.size) {
      const stagger = opts.current?.staggerMs ?? DOOR.staggerMs;
      let beat = 0;
      next = {
        items: next.items.map((it) => (joined.has(it.id) && it.phase !== "leaving" ? { ...it, phase: "enter" as const, since: now, delay: Math.min(beat++, DOOR.maxBeats) * stagger } : it)),
      };
    }
    if (!sameTrack(next, ref.current)) { ref.current = next; setTrack(next); }
  }), []);

  useEffect(() => {
    if (!away) return;
    const t = setTimeout(() => setAway(null), AWAY_MS);
    return () => clearTimeout(t);
  }, [away]);

  return { items: track.items, said, away };
}

// ---------------------------------------------------------------- motion

/** One place to move: its key, what it is doing and when its move starts. A place with no phase only makes room. */
export interface DoorPlace { key: string; phase?: DoorPhase; since?: number; delay?: number }

export interface DoorMotionOpts {
  /** Where an arrival starts, relative to its place: a pop for a stack (`{ scale: 0.4, y: 6 }`), a slide for a list (`{ x: -14 }`). */
  enter?: { x?: number; y?: number; scale?: number };
  /** How long a ghost stays before it folds (the model's grace), so it can shrink away just before it goes. */
  graceMs?: number;
  /** Jump instead of moving (default: the kit's reduced-motion check). */
  reduced?: () => boolean;
}

/** How faint a ghost is. */
export const GHOST_OPACITY = 0.45;
const FOLD_MS = 280;
const TOL = [0.5, 0.5, 0.5, 0.5, 0.002, 0.004] as const;

// Values per place: [flipX, flipY, enterX, enterY, scale, opacity].
type Vals = readonly number[];
/** The i-th value, 0 when missing. */
const at = (v: Vals, i: number): number => v[i] ?? 0;
interface Mover { el: HTMLElement; anim: SpringAnimator; at: { x: number; y: number } | null; phase: DoorPhase | undefined; since: number | undefined; timers: number[]; fresh: boolean }

function drawOn(el: HTMLElement) {
  return (v: Vals) => {
    const [fx = 0, fy = 0, ex = 0, ey = 0, s = 1, o = 1] = v;
    const x = fx + ex, y = fy + ey;
    el.style.setProperty("translate", x || y ? `${x}px ${y}px` : "");
    el.style.setProperty("scale", s === 1 ? "" : String(s));
    el.style.opacity = o === 1 ? "" : String(o);
  };
}

/**
 * Moves keyed places with springs as people come and go: arrivals pop or slide in a beat apart, the people already
 * there unfold from the first place, ghosts fade and then fold, returns pulse once, and every place that shifts because
 * someone came or went travels to its new spot (a spring FLIP) instead of jumping. Returns a ref per key.
 */
export function useDoorMotion(places: readonly DoorPlace[], o: DoorMotionOpts = {}): (key: string) => (el: HTMLElement | null) => void {
  const movers = useRef(new Map<string, Mover>());
  const refs = useRef(new Map<string, (el: HTMLElement | null) => void>());
  const opts = useRef(o);
  opts.current = o;
  const reduced = () => (opts.current.reduced ?? reducedMotion)();

  const bind = (key: string) => {
    let f = refs.current.get(key);
    if (!f) {
      f = (el: HTMLElement | null) => {
        const had = movers.current.get(key);
        if (had && had.el === el) return;
        if (had) { had.anim.stop(); for (const t of had.timers) clearTimeout(t); movers.current.delete(key); }
        if (!el) { refs.current.delete(key); return; }
        movers.current.set(key, { el, anim: springAnimator([0, 0, 0, 0, 1, 1], SPRINGS.pop, drawOn(el), { tolerance: TOL, reduced: () => reduced() }), at: null, phase: undefined, since: undefined, timers: [], fresh: true });
      };
      refs.current.set(key, f);
    }
    return f;
  };

  useLayoutEffect(() => {
    const ms = movers.current;
    const later = (m: Mover, delay: number, f: () => void) => {
      if (delay <= 0 || reduced()) { f(); return; }
      m.timers.push(window.setTimeout(f, delay));
    };
    let firstAt: { x: number; y: number } | null = null;
    for (const p of places) {
      const m = ms.get(p.key);
      if (!m) continue;
      const here = { x: m.el.offsetLeft, y: m.el.offsetTop };
      firstAt ??= here;
      const v = m.anim.values, t = m.anim.targets;
      // Made room for someone, or someone's leaving closed a gap: travel from the old spot.
      if (m.at && (m.at.x !== here.x || m.at.y !== here.y) && !reduced()) {
        const dx = m.at.x - here.x, dy = m.at.y - here.y;
        m.anim.jump([at(v, 0) + dx, at(v, 1) + dy, at(v, 2), at(v, 3), at(v, 4), at(v, 5)]);
        m.anim.to([0, 0, at(t, 2), at(t, 3), at(t, 4), at(t, 5)]);
      }
      m.at = here;
      const changed = m.fresh || p.phase !== m.phase || p.since !== m.since;
      const fresh = m.fresh;
      m.fresh = false;
      m.phase = p.phase;
      m.since = p.since;
      if (!changed) continue;
      const cur = m.anim.values;
      const e = opts.current.enter ?? { scale: 0.4, y: 6 };
      switch (p.phase) {
        case "enter":
          m.anim.jump([at(cur, 0), at(cur, 1), e.x ?? 0, e.y ?? 0, e.scale ?? 1, 0]);
          later(m, p.delay ?? 0, () => m.anim.to([0, 0, 0, 0, 1, 1]));
          break;
        case "unfold":
          if (fresh && firstAt && (firstAt.x !== here.x || firstAt.y !== here.y) && !reduced()) {
            m.anim.jump([firstAt.x - here.x, firstAt.y - here.y, 0, 0, 1, 1]);
            later(m, p.delay ?? 0, () => m.anim.to([0, 0, 0, 0, 1, 1]));
          }
          break;
        case "leaving": {
          m.anim.to([0, 0, 0, 0, 0.92, GHOST_OPACITY]);
          const grace = opts.current.graceMs ?? DOOR.graceMs;
          later(m, Math.max(0, grace - FOLD_MS), () => m.anim.to([0, 0, 0, 0, 0.6, 0]));
          break;
        }
        case "back":
          for (const x of m.timers) clearTimeout(x);
          m.timers = [];
          m.anim.to([0, 0, 0, 0, 1.14, 1], () => m.anim.to([0, 0, 0, 0, 1, 1]));
          break;
        default:
          if (!fresh) m.anim.to([0, 0, 0, 0, 1, 1]);
      }
    }
  });

  useEffect(() => () => {
    for (const m of movers.current.values()) { m.anim.stop(); for (const t of m.timers) clearTimeout(t); }
  }, []);

  return bind;
}

// ---------------------------------------------------------------- a count that rolls

/** A number that rolls to its new value, up when it grows and down when it shrinks. Still under reduced motion. */
export function RollingCount({ value }: { value: number }): JSX.Element {
  const last = useRef<{ value: number; was: number | null; n: number }>({ value, was: null, n: 0 });
  if (last.current.value !== value) last.current = { value, was: last.current.value, n: last.current.n + 1 };
  const { was, n } = last.current;
  return (
    <span class="door-roll" data-dir={was === null ? undefined : value > was ? "up" : "down"}>
      <span key={`n${n}`} class="door-roll-now">{value}</span>
      {was !== null && <span key={`w${n}`} class="door-roll-was" aria-hidden="true">{was}</span>}
    </span>
  );
}

// ---------------------------------------------------------------- the presence stack

export interface DoorwayStackProps {
  /** From `useDoorway(room peers)`; the caller keeps it, so its pointers can use the same model. */
  door: Doorway<CollabPeerLike>;
  max?: number;
  onOverflow?: () => void;
  /** Filled with each chip's element by key, so a pointer can fly out of its chip (`DoorCursor` `from`). */
  anchors?: Map<string, HTMLElement>;
}

/**
 * The presence stack with a doorway: the same marks as `PresenceStack` (initials and shape glyph, named "Asha
 * (manager)"), with arrivals, ghosts, returns and a rolling "+N", and changes announced politely.
 */
export function DoorwayStack({ door, max = 4, onOverflow, anchors }: DoorwayStackProps): JSX.Element {
  const limit = Math.max(0, Math.floor(max));
  const shown = door.items.slice(0, limit);
  const present = door.items.filter((i) => i.phase !== "leaving").length;
  const more = present - shown.filter((i) => i.phase !== "leaving").length;
  const places: DoorPlace[] = [...shown, ...(more > 0 ? [{ key: "\u0000more" }] : [])];
  const bind = useDoorMotion(places, { enter: { scale: 0.4, y: 6 } });
  const anchor = (key: string) => (el: HTMLElement | null) => { if (!anchors) return; if (el) anchors.set(key, el); else if (anchors.get(key)?.isConnected === false) anchors.delete(key); };
  return (
    <span class="door-wrap">
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul role="list" class="presence-stack door-stack" aria-label="People here">
        {shown.map((it) => {
          const ghost = it.phase === "leaving";
          const p = it.peer;
          return (
            <li key={it.key} ref={bind(it.key)} data-door={it.phase} aria-hidden={ghost ? "true" : undefined}>
              <span ref={anchor(it.key)} class="peer-chip door-chip" data-peer-hue={peerHue(p.hue)} data-ghost={ghost ? "true" : undefined}
                role="img" aria-label={peerName(p)} title={ghost ? `${p.name} left` : peerName(p)}>
                <span class="peer-glyph" aria-hidden="true">{peerShape(p.hue)}</span>
                <span aria-hidden="true">{peerInitials(p.name)}</span>
                {(it.phase === "enter" || it.phase === "back") && <span key={it.since} class="door-bloom" aria-hidden="true" style={{ animationDelay: `${it.delay}ms` }} />}
              </span>
            </li>
          );
        })}
        {more > 0 && (
          <li ref={bind("\u0000more")}>
            <button type="button" class="presence-more" aria-haspopup="dialog" aria-label={`${more} more ${more === 1 ? "person" : "people"}, show everyone here`} onClick={onOverflow}>
              +<RollingCount value={more} />
            </button>
          </li>
        )}
      </ul>
      {door.away && <span class="door-away" aria-hidden="true">{door.away}</span>}
      <span class="sr-only" role="status" aria-live="polite">{door.said}</span>
    </span>
  );
}

/** `DoorwayStack` for a caller that only needs the stack: it follows `peers` itself. */
export function DoorwayPresence({ peers, ...rest }: Omit<DoorwayStackProps, "door"> & { peers: CollabPeerLike[] }): JSX.Element {
  const door = useDoorway(peers);
  return <DoorwayStack door={door} {...rest} />;
}

// ---------------------------------------------------------------- pointers

export interface DoorCursorProps {
  peer: CollabPeerLike;
  /** Where the pointer is, in the positioned parent's pixels (a ghost passes where it last was). */
  x: number;
  y: number;
  /** The element it flies out of on arrival and back into on leaving: the person's chip. */
  from?: () => HTMLElement | null | undefined;
  /** The person left: fly home and fade. */
  leaving?: boolean;
}

/**
 * A teammate's pointer with a doorway: on arrival it flies out of their chip to where they are on the board, between
 * network updates it follows on a quick spring instead of jumping, and when they leave it flies back into their chip
 * and fades. Under reduced motion it is the kit's `PeerCursor` (and a leaving one is simply gone).
 */
export function DoorCursor({ peer, x, y, from, leaving }: DoorCursorProps): JSX.Element | null {
  const reduced = reducedMotion();
  const ref = useRef<HTMLSpanElement>(null);
  const anim = useRef<SpringAnimator | null>(null);
  const home = (): { x: number; y: number } | null => {
    const el = ref.current, src = from?.();
    const parent = el?.offsetParent as HTMLElement | null | undefined;
    if (!el || !src || !parent || typeof src.getBoundingClientRect !== "function") return null;
    const a = src.getBoundingClientRect(), b = parent.getBoundingClientRect();
    return { x: a.left + a.width / 2 - b.left, y: a.top + a.height / 2 - b.top };
  };
  useLayoutEffect(() => {
    if (reduced) return;
    const el = ref.current;
    if (!el) return;
    if (!anim.current) {
      const draw = (v: Vals) => { el.style.transform = `translate(${v[0]}px, ${v[1]}px) scale(${v[3]})`; el.style.opacity = String(v[2]); };
      const start = home();
      anim.current = springAnimator(start ? [start.x, start.y, 0, 0.5] : [x, y, 0, 0.8], SPRINGS.follow, draw, { tolerance: [0.5, 0.5, 0.01, 0.005] });
      draw(anim.current.values);
    }
    if (leaving) { const h = home(); const v = anim.current.values; anim.current.to([h?.x ?? at(v, 0), h?.y ?? at(v, 1), 0, 0.5]); }
    else anim.current.to([x, y, 1, 1]);
  }, [x, y, leaving, reduced]);
  useEffect(() => () => anim.current?.stop(), []);
  if (reduced) return leaving ? null : <PeerCursor peer={peer} x={x} y={y} />;
  return (
    <span ref={ref} class="peer-cursor door-cursor" aria-hidden="true" data-peer-hue={peerHue(peer.hue)}>
      <Icon name="cursor" size={16} />
      <span class="peer-tag"><span class="peer-glyph">{peerShape(peer.hue)}</span>{peer.name}</span>
    </span>
  );
}

// ---------------------------------------------------------------- the Labs switch

/** The app setting each app that offers Doorway reads (Canvas, Creative): Settings › Labs, off by default. */
export const DOORWAY_SETTING = "labsDoorway";

/** Whether an app's settings turn Doorway on: only an explicit `true` does. */
export const doorwayLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>)[DOORWAY_SETTING] === true;
