// Creative motion (Labs, `labsMotion`, off by default): one feel for everything that moves in a Creative session.
//
// Dozens of things move in a live session now: cards land, pins drop, reactions float up, doors swing, tickets punch,
// the room cheers. Each was tuned on its own, so a card that lands and a pin that drops did not feel like the same room.
// This file names the handful of moments a live room has, and gives each one curve and one time:
//
//   arrive   something new lands (a card, a pin, a face, a ticket): quick, with one soft bounce
//   settle   things make room for each other (a lane reflows, a stack tidies): no bounce
//   leave    something goes: quick, accelerating away, never in the way
//   lift     a card picked up: fast, a touch of give
//   drop     a card put down on the table: a small visible bounce, like paper landing
//   nudge    look here (a pin nudged, a mention): a short wiggle
//   cheer    the room did something together (everyone voted, a chorus): bigger and joyful
//   glide    the view travels (follow the host, go to a card): a smooth camera
//   follow   chasing a moving point (someone's pointer): fast, no bounce
//
// What is Mini's own here: with the lab on, the curves are not hand-picked bezier curves. Each is sampled from a real
// spring (stiffness, damping) into a CSS `linear()` easing, so an animation written in CSS and one driven by the kit's
// spring in code (ui/kit/src/spring.ts) move exactly alike. The CSS in motion.css is checked against this file by a test.
//
// With the lab off, every token equals the kit value Creative used before, so a stream that adopts the tokens changes
// nothing until the lab is turned on. Reduced motion is handled once, in motion.css: travel and scale tokens become
// 0 and 1, so a keyframe written with them turns into a plain fade by itself, and loops pause.
import { useEffect } from "preact/hooks";
import { mini } from "@mini/sdk";
import { type MotionLevel, motionLevel, SPRINGS, type SpringConfig, stepSpring } from "@mini/kit";

/** Creative's own Labs switch, in its manifest (default off). */
export const MOTION_SETTING = "labsMotion";
/** The lab is on only when the setting is exactly `true`. */
export function motionLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[MOTION_SETTING] === true;
}

/** The mark on Creative's document root while the lab is on; motion.css switches its tokens on it. */
export const MOTION_ATTR = "data-cr-motion";

/** The moments of a live room that have a feel of their own. */
export type Moment = "arrive" | "settle" | "leave" | "lift" | "drop" | "nudge" | "cheer" | "glide" | "follow";
export const MOMENTS: readonly Moment[] = ["arrive", "settle", "leave", "lift", "drop", "nudge", "cheer", "glide", "follow"];

/** The spring behind each moment (leave is not a spring: things that go should not bounce or linger). */
export const CR_SPRINGS = {
  /** The kit's pop: one soft bounce (damping ratio about 0.6). */
  arrive: SPRINGS.pop,
  /** Critically damped and quicker than the kit's settle, so a lane making room keeps up with the card that caused it. */
  settle: { stiffness: 520, damping: 2 * Math.sqrt(520) },
  /** Stiff, a touch under critical: the card is in your hand at once. */
  lift: { stiffness: 700, damping: 34 },
  /** Paper landing on a table: one small bounce you can see (ratio about 0.54). */
  drop: { stiffness: 420, damping: 22 },
  /** A wiggle (ratio 0.3), small in distance so it reads as a tap on the shoulder. */
  nudge: { stiffness: 900, damping: 18 },
  /** The room celebrating: a big, slow-ish bounce (ratio about 0.46). */
  cheer: { stiffness: 380, damping: 18 },
  /** The kit's camera spring. */
  glide: SPRINGS.glide,
  /** The kit's pointer spring. */
  follow: SPRINGS.follow,
} as const satisfies Record<Exclude<Moment, "leave">, SpringConfig>;

/** How far from the target (as a share of the whole move) and how slow (per second) counts as still to the eye. */
const SEEN_DELTA = 0.002;
const SEEN_SPEED = 0.05;
/** Points sampled along each curve: enough for a wiggle's turns at 60 frames a second. */
export const CURVE_POINTS = 40;

export interface SpringCurve {
  /** How long until the move is still to the eye, in ms (rounded up to 10). */
  ms: number;
  /** The move's progress at evenly spaced times, from 0 to 1 (above 1 where it overshoots). */
  points: number[];
  /** The same as a CSS easing: `linear(0, 0.12, …, 1)`. */
  css: string;
}

const round3 = (n: number) => {
  const r = Math.round(n * 1000) / 1000;
  return Object.is(r, -0) ? 0 : r;
};

/** A spring from 0 to 1, started still, sampled into a CSS `linear()` easing over the time it takes to look still. */
export function springCurve(cfg: SpringConfig, points = CURVE_POINTS): SpringCurve {
  const dt = 1 / 240;
  const trace: number[] = [0];
  let s = { x: 0, v: 0 };
  let t = 0;
  while (t < 3) {
    s = stepSpring(s, 1, cfg, dt);
    t += dt;
    trace.push(s.x);
    if (Math.abs(s.x - 1) <= SEEN_DELTA && Math.abs(s.v) <= SEEN_SPEED) break;
  }
  const ms = Math.ceil((t * 1000) / 10) * 10;
  const at = (sec: number) => {
    const i = sec / dt;
    const lo = Math.floor(i);
    const hi = Math.min(lo + 1, trace.length - 1);
    const a = trace[Math.min(lo, trace.length - 1)] ?? 1;
    const b = trace[hi] ?? 1;
    return a + (b - a) * (i - lo);
  };
  const out: number[] = [];
  for (let k = 0; k <= points; k++) out.push(k === 0 ? 0 : k === points ? 1 : round3(at((ms / 1000) * (k / points))));
  return { ms, points: out, css: `linear(${out.join(", ")})` };
}

/** The time and curve of each moment with the lab on. Leave is a short accelerating fade-out, the kit's exit curve. */
export const LEAVE = { ms: 160, css: "cubic-bezier(.4, 0, 1, 1)" } as const;

/**
 * The lab-on block of motion.css, generated from the springs above. The test compares it with the file, so a change to a
 * spring here must be copied there (the test prints the new block).
 */
export function motionCss(): string {
  const lines: string[] = [];
  for (const m of MOMENTS) {
    if (m === "leave") { lines.push(`  --cr-leave-dur: calc(${LEAVE.ms}ms * var(--cr-tempo)); --cr-leave-ease: ${LEAVE.css};`); continue; }
    const c = springCurve(CR_SPRINGS[m]);
    lines.push(`  --cr-${m}-dur: calc(${c.ms}ms * var(--cr-tempo)); --cr-${m}-ease: ${c.css};`);
  }
  return lines.join("\n");
}

/** The kit's values each moment had before this lab (what the tokens equal with it off), for code that animates. */
const KIT: Record<Moment, { ms: number; css: string }> = {
  arrive: { ms: 170, css: "cubic-bezier(.3,1.2,.5,1)" },
  settle: { ms: 320, css: "cubic-bezier(.22,1,.36,1)" },
  leave: { ms: 100, css: "cubic-bezier(.4,0,1,1)" },
  lift: { ms: 70, css: "cubic-bezier(.2,.8,.2,1)" },
  drop: { ms: 140, css: "cubic-bezier(.3,1.2,.5,1)" },
  nudge: { ms: 240, css: "cubic-bezier(.3,1.2,.5,1)" },
  cheer: { ms: 240, css: "cubic-bezier(.3,1.2,.5,1)" },
  glide: { ms: 320, css: "cubic-bezier(.22,1,.36,1)" },
  follow: { ms: 140, css: "cubic-bezier(.2,.8,.2,1)" },
};

/** Under reduced motion a moment is a short fade (glide and follow jump: a camera that fades is worse than one that cuts). */
const REDUCED_MS = 90;

let curves: Partial<Record<Moment, { ms: number; css: string }>> = {};
const labCurve = (m: Moment) => {
  if (m === "leave") return LEAVE;
  let c = curves[m];
  if (!c) { const s = springCurve(CR_SPRINGS[m]); c = { ms: s.ms, css: s.css }; curves = { ...curves, [m]: c }; }
  return c;
};

const rootOf = (doc: Document | undefined) => { try { return doc?.documentElement ?? undefined; } catch { return undefined; } };

/** Whether this document has the lab on (motion.css reads the same mark). */
export function motionLabOn(doc: Document | undefined = typeof document === "undefined" ? undefined : document): boolean {
  return rootOf(doc)?.hasAttribute?.(MOTION_ATTR) === true;
}

/** How fast the room moves now: 1 normally, less when the room is busy (see tempo in motion.css). */
export function roomTempo(doc: Document | undefined = typeof document === "undefined" ? undefined : document): number {
  const v = Number.parseFloat(rootOf(doc)?.getAttribute?.(TEMPO_ATTR) ?? "");
  return Number.isFinite(v) && v > 0 && v <= 1 ? v : 1;
}

/**
 * Room tempo: the busier the room, the quicker each moment settles, so a full room
 * of cards, votes and reactions does not leave the board in constant wobble.
 * Up to 4 people the room moves at full tempo; 5 to 8, a little quicker; 9 or more, quicker still.
 * Only the springs' timings change, never their shape, so the feel stays the same.
 */
export const TEMPO_ATTR = "data-cr-tempo";
export function tempoFor(people: number): number {
  if (!Number.isFinite(people) || people <= 4) return 1;
  return people <= 8 ? 0.85 : 0.72;
}

/** Marks the room's tempo on the page (motion.css reads --cr-tempo); 1 clears it. */
export function applyRoomTempo(people: number, doc: Document | undefined = typeof document === "undefined" ? undefined : document): number {
  const root = rootOf(doc);
  const t = tempoFor(people);
  if (!root) return t;
  if (t === 1) {
    root.removeAttribute(TEMPO_ATTR);
    root.style?.removeProperty("--cr-tempo");
  } else {
    root.setAttribute(TEMPO_ATTR, String(t));
    root.style?.setProperty("--cr-tempo", String(t));
  }
  return t;
}

/** Keeps the room tempo in step with how many people are in the session; back to 1 on leaving it. */
export function useRoomTempo(people: number): void {
  useEffect(() => {
    applyRoomTempo(people);
  }, [people]);
  useEffect(() => () => void applyRoomTempo(0), []);
}

export interface MomentTiming { duration: number; easing: string; level: MotionLevel }

/** The time and curve of a moment for code that animates (Web Animations), at the motion level in force now. */
export function crMotion(m: Moment, opts: { level?: MotionLevel; lab?: boolean; tempo?: number } = {}): MomentTiming {
  const level = opts.level ?? motionLevel();
  if (level === "off") return { duration: 1, easing: "linear", level };
  if (level === "reduced") return { duration: m === "glide" || m === "follow" ? 1 : REDUCED_MS, easing: "linear", level };
  const lab = opts.lab ?? motionLabOn();
  const c = lab ? labCurve(m) : KIT[m];
  const tempo = lab ? (opts.tempo ?? roomTempo()) : 1;
  return { duration: Math.round(c.ms * tempo), easing: c.css, level };
}

const MOVING = new Set(["transform", "translate", "scale", "rotate", "offsetDistance", "offset-distance"]);

/** A keyframe list with every travel, scale and turn taken out, so what is left is a fade (and colour). */
export function stillFrames(frames: readonly Keyframe[]): Keyframe[] {
  return frames.map((f) => Object.fromEntries(Object.entries(f).filter(([k]) => !MOVING.has(k))) as Keyframe);
}

/**
 * Animate `el` with a moment's feel. Reduced motion keeps only the fade; off ends at once. `null` when the element
 * cannot animate (an older engine, a test document): the element is simply as it is drawn.
 */
export function crAnimate(el: Element | null | undefined, frames: readonly Keyframe[], m: Moment, opts: KeyframeAnimationOptions & { level?: MotionLevel; lab?: boolean } = {}): Animation | null {
  if (!el || typeof (el as Element & { animate?: unknown }).animate !== "function") return null;
  const { level: lv, lab, ...rest } = opts;
  const t = crMotion(m, { level: lv, lab });
  const kf = t.level === "full" ? [...frames] : stillFrames(frames);
  try { return el.animate(kf, { ...rest, duration: t.duration, easing: rest.easing ?? t.easing }); } catch { return null; }
}

/** Mark the document while the lab is on, so motion.css switches its tokens. */
export function applyMotionLab(on: boolean, doc: Document | undefined = typeof document === "undefined" ? undefined : document): void {
  const el = rootOf(doc);
  if (!el || typeof el.setAttribute !== "function") return;
  if (on) el.setAttribute(MOTION_ATTR, ""); else el.removeAttribute(MOTION_ATTR);
}

/** Follow the setting for the life of the window. Returns an unsubscribe function. */
export function startMotionLab(): () => void {
  try { applyMotionLab(motionLab(mini.settings)); } catch { /* not hosted yet */ }
  try { return mini.on("settings", (s) => applyMotionLab(motionLab(s))); } catch { return () => undefined; }
}
