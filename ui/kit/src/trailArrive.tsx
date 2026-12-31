// Arrive where you were sent (Trail, Labs; docs/design/trail.md): when Trail hands work from one app to another, the thing that
// arrived settles into its new room and, for a few seconds, says where it came from, so a hand-off reads as one piece of work
// moving between rooms and not as a page switch.
//
//   ╭──────────────────────╮
//   │  the arrived thing   │   lifts the last few pixels into place; a ring in the sender's tint lands with it,
//   ╰──────────────────────╯   holds, then breathes out and clears
//   [⌗ From Canvas · Launch board]   one quiet line, the trail's next chip, a beat after the landing; it fades after a few seconds
//
// One moment for the three apps, wired at each app's own Trail arrival point. It plays once per arrival (its key, the
// hand-off's id), never on a re-render; an app's hand-offs are already taken once per device, so a reload brings none back. It
// never takes focus and never takes a pointer (the overlay lets everything through). The line is said once, politely, to
// screen readers. A hidden window skips it (and one hidden while it plays ends it). With reduced motion nothing moves: the
// ring is drawn still and fades, the line fades in and out. Forced colours: a system-colour outline. Tokens only
// (trailArrive.css), on the motion tokens the kit already has (--dur-settle, --ease-settle, --motion-shift, --dur-loop-slow).
//
// Three ways to say where the arrived thing is: `target`, an element (it lifts, and is ringed where it is); `rect`, a box in
// the window's pixels for a thing that is painted (a board's frames), followed while the moment lasts, so the ring rides a pan
// or a zoom; or `edge`, the whole window (a screen that arrived), ringed from the inside of its edge.
import { createPortal } from "preact/compat";
import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon } from "./components";
import { frameHidden, motionLevel, onFrameHidden } from "./motion";
import { TRAIL_APP_ICON, TRAIL_APP_NAME, type TrailApp } from "./trailModel";
import "./trailArrive.css";

/** One arrival of Trail work: which hand-off (or update) it was, the app it came from, and the place's name there, in words. */
export interface TrailArrival {
  /** Plays once per key in this document: the hand-off's id, or one key per update. */
  key: string;
  from: TrailApp;
  /** The name the work had where it came from ("Launch board"), as the hand-off carries it. */
  place: string;
}

/** A box in the window's CSS pixels. */
export interface TrailArriveRect { x: number; y: number; w: number; h: number }

export interface TrailArriveProps {
  /** The arrival to play; a new key plays once. Null, or a key already played: nothing. */
  arrival: TrailArrival | null | undefined;
  /** The element that arrived: it lifts into place and is ringed where it is. With `edge`, only lifted. */
  target?: () => Element | null;
  /** Where a painted thing is drawn now, in window pixels; asked every frame while the moment lasts. Wins over `target`'s box. */
  rect?: () => TrailArriveRect | null;
  /** The whole window arrived (a screen): the ring sits inside the window's edge and the line at its foot. */
  edge?: boolean;
  /** Say the line to screen readers (default). False where the app already says the same words in its own notice. */
  announce?: boolean;
  /** Draw the line (default). False where the app's own note with the same words stands right there: the thing still lands and is ringed. */
  line?: boolean;
}

/** How long the line stays, from the landing to its fade: long enough to read a place's name twice. */
export const TRAIL_ARRIVE_HOLD_MS = 4000;
/** The line's fade out (as the trail's dots leave). */
export const TRAIL_ARRIVE_LEAVE_MS = 280;
/** The thing's lift is --dur-settle long; past this, the mark that plays it is taken off even if no end was heard. */
const LIFT_MS = 400;
/** The attribute that plays the lift on the arrived element (trailArrive.css). */
export const TRAIL_ARRIVING_ATTR = "data-trail-arriving";

// biome-ignore lint/suspicious/noControlCharactersInRegex: the rule is about control characters
const oneLine = (s: string): string => s.replace(/[\u0000-\u001f\u007f\u2028\u2029\s]+/g, " ").trim();

/** The line, as shown: "From Canvas · Launch board". */
export function trailArriveWords(a: Pick<TrailArrival, "from" | "place">): string {
  const place = oneLine(a.place);
  return place ? `From ${TRAIL_APP_NAME[a.from]} · ${place}` : `From ${TRAIL_APP_NAME[a.from]}`;
}
/** The line, as said: "From Canvas: Launch board". */
export function trailArriveSaid(a: Pick<TrailArrival, "from" | "place">): string {
  const place = oneLine(a.place);
  return place ? `From ${TRAIL_APP_NAME[a.from]}: ${place}` : `From ${TRAIL_APP_NAME[a.from]}`;
}

// The arrivals already played in this document, newest last (bounded).
const played: string[] = [];
const PLAYED_MAX = 200;
/** True when this arrival has played (or was skipped) in this document. */
export function trailArrivePlayed(key: string): boolean { return played.includes(key); }
function markPlayed(key: string): void {
  played.push(key);
  if (played.length > PLAYED_MAX) played.splice(0, played.length - PLAYED_MAX);
}

const windowHidden = (): boolean => {
  try { return frameHidden() || (typeof document !== "undefined" && document.visibilityState === "hidden"); } catch { return false; }
};
const raf = (cb: () => void): number => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(cb) : (setTimeout(cb, 16) as unknown as number));
const unraf = (n: number) => (typeof cancelAnimationFrame === "function" ? cancelAnimationFrame(n) : clearTimeout(n));

/** Play the lift on `el` once: the mark is taken off when it ends, or after LIFT_MS. Returns the way to take it off now. */
function lift(el: Element | null | undefined): () => void {
  if (!el || typeof el.setAttribute !== "function") return () => {};
  el.setAttribute(TRAIL_ARRIVING_ATTR, "");
  let done = false;
  const off = () => {
    if (done) return;
    done = true;
    clearTimeout(t);
    el.removeEventListener("animationend", onEnd);
    el.removeAttribute(TRAIL_ARRIVING_ATTR);
  };
  const onEnd = (e: Event) => { if (e.target === el) off(); };
  el.addEventListener("animationend", onEnd);
  const t = setTimeout(off, LIFT_MS);
  return off;
}

interface Playing { a: TrailArrival; still: boolean; leaving: boolean }

/** The moment (see the file comment). Mount it once, near the app's root, and hand it each arrival. */
export function TrailArrive(p: TrailArriveProps): JSX.Element | null {
  const [now, setNow] = useState<Playing | null>(null);
  const [said, setSaid] = useState("");
  const latest = useRef(p);
  latest.current = p;
  /** Ends the moment that plays now, at once. */
  const stop = useRef<() => void>(() => {});
  const key = p.arrival?.key;

  // Started before the first paint, so the arrived thing is never seen in place and then made to lift.
  useLayoutEffect(() => {
    const a = latest.current.arrival;
    if (!a || !key || trailArrivePlayed(key)) return;
    markPlayed(key);
    if (windowHidden()) return;
    stop.current();
    const still = motionLevel() !== "full";
    const timers: ReturnType<typeof setTimeout>[] = [];
    let unlift = () => {};
    let offHidden = () => {};
    const end = () => {
      timers.forEach(clearTimeout);
      unlift();
      offHidden();
      setNow(null);
      setSaid("");
      stop.current = () => {};
    };
    stop.current = end;
    setNow({ a, still, leaving: false });
    if (latest.current.announce !== false) setSaid(trailArriveSaid(a));
    if (!still) { try { unlift = lift(latest.current.target?.()); } catch { unlift = () => {}; } }
    timers.push(setTimeout(() => setNow((n) => (n ? { ...n, leaving: true } : n)), TRAIL_ARRIVE_HOLD_MS));
    timers.push(setTimeout(end, TRAIL_ARRIVE_HOLD_MS + TRAIL_ARRIVE_LEAVE_MS));
    // Nobody is looking at a hidden window: the moment ends there, and does not wait to be seen.
    offHidden = onFrameHidden((hidden) => { if (hidden) end(); });
  }, [key]);
  useEffect(() => () => stop.current(), []);

  // Where the ring is: followed every frame while the moment lasts (a board easing to it, a pan, a scroll), and never while hidden.
  const at = useRef<HTMLDivElement>(null);
  const tag = useRef<HTMLDivElement>(null);
  const edge = !!p.edge;
  useLayoutEffect(() => {
    if (!now || edge) return;
    let frame = 0;
    const place = () => {
      const box = at.current;
      if (!box) return;
      let r: TrailArriveRect | null = null;
      try {
        r = latest.current.rect?.() ?? null;
        if (!r) {
          const el = latest.current.target?.();
          const b = el?.isConnected ? el.getBoundingClientRect() : null;
          r = b && (b.width > 0 || b.height > 0) ? { x: b.left, y: b.top, w: b.width, h: b.height } : null;
        }
      } catch { r = null; }
      if (!r || !(r.w >= 0 && r.h >= 0) || ![r.x, r.y, r.w, r.h].every(Number.isFinite)) { box.style.visibility = "hidden"; return; }
      box.style.visibility = "";
      box.style.transform = `translate(${Math.round(r.x)}px, ${Math.round(r.y)}px)`;
      box.style.width = `${Math.round(r.w)}px`;
      box.style.height = `${Math.round(r.h)}px`;
      // The line sits above the thing, or under it when there is no room above.
      const lh = tag.current?.offsetHeight ?? 0;
      const below = r.y < lh * 2;
      if (tag.current) { if (below) tag.current.setAttribute("data-below", ""); else tag.current.removeAttribute("data-below"); }
    };
    const loop = () => { place(); frame = raf(loop); };
    loop();
    return () => unraf(frame);
  }, [now?.a.key, edge]);

  const region = p.announce === false ? null : <span class="sr-only mini-trail-arrive-said" role="status" aria-live="polite">{said}</span>;
  const overlay = now && (
    <div class="mini-trail-arrive" data-from={now.a.from} data-edge={edge ? "" : undefined} data-still={now.still ? "" : undefined}
      data-leaving={now.leaving ? "" : undefined} aria-hidden="true">
      <div ref={at} class="mini-trail-arrive-at">
        <div class="mini-trail-arrive-ring" />
        {p.line !== false && <div ref={tag} class="mini-trail-arrive-tag">
          <span class="mini-trail-arrive-line" title={trailArriveWords(now.a)}>
            <Icon name={TRAIL_APP_ICON[now.a.from]} size={12} />
            <span class="mini-trail-arrive-app">{`From ${TRAIL_APP_NAME[now.a.from]}`}</span>
            {oneLine(now.a.place) && <span class="mini-trail-arrive-place">{oneLine(now.a.place)}</span>}
          </span>
        </div>}
      </div>
    </div>
  );
  const body = typeof document !== "undefined" ? document.body : null;
  return (
    <>
      {region}
      {overlay && (body ? createPortal(overlay, body) : overlay)}
    </>
  );
}
