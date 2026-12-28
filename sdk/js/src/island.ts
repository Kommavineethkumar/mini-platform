// The island mode handshake (CONTRACT § 5, "Island takeover"): an app view in the `topbar-island` slot asks the shell to
// show it as the whole top bar (`bar`), as the full-window voice stage (`stage`), or to step back (`rest`).
//
//   app → shell   { mini:1, type:"island.mode", id, mode }
//   shell → app   { mini:1, type:"island.mode", re?, mode, from, phase:"start"|"end"|"refused", durationMs, … }
//
// This file has no dependency on the rest of the SDK except the bridge environment, so it can be unit-tested with a fake window.
import { MiniApiError } from "./errors";
import { type BridgeEnv, windowEnv } from "./bridge";
import { PROTOCOL, isRecord } from "./protocol";

export type IslandMode = "rest" | "bar" | "stage";
export const ISLAND_MODES: readonly IslandMode[] = ["rest", "bar", "stage"];
export const isIslandMode = (v: unknown): v is IslandMode => typeof v === "string" && (ISLAND_MODES as readonly string[]).includes(v);

export interface IslandRect { x: number; y: number; w: number; h: number }

/** What the shell tells the app about a mode change (and, once, about the state it found the app in). */
export interface IslandModeEvent {
  /** The mode now in force; for `phase: "start"` the one the shell is moving to. */
  mode: IslandMode;
  /** The mode before this change. */
  from: IslandMode;
  /**
   * `start`: the shell has moved the iframe's box and begins its animation now; follow it for `durationMs`.
   * `end`: the animation has finished (or there was none), `mode` is settled.
   * `refused`: the request was not honoured; `mode` is still the current one and `reason` says why.
   */
  phase: "start" | "end" | "refused";
  reason?: string;
  /** How long the shell's own animation takes (0: none). Under Reduce Motion it is a short fade. */
  durationMs: number;
  reduceMotion: boolean;
  /** Window coordinates (CSS px) of the top band and of the stage. The bar is the top strip of the stage's box. */
  bar: IslandRect;
  stage: IslandRect;
  /** Pixels at the bar's left edge that the window's own controls (traffic lights) cover. */
  safeLeft: number;
  /** Pixels at the bar's right edge that the window's own buttons cover (Windows; absent elsewhere). */
  safeRight?: number;
  /** The shell draws "Mic in use" in the bar: keep `[right, right + width]` px from the bar's right edge free. */
  chip: { right: number; width: number };
  /** True when this message was not an answer to a request (`re` absent), e.g. the shell's sync after a reload. */
  unsolicited?: boolean;
}

const finite = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const rect = (v: unknown): IslandRect | null => (isRecord(v) && finite(v.x) && finite(v.y) && finite(v.w) && finite(v.h) ? { x: v.x as number, y: v.y as number, w: v.w as number, h: v.h as number } : null);

/** Validate a shell → app `island.mode` message. Returns null for anything malformed. */
export function parseIslandModeEvent(m: Record<string, unknown>): IslandModeEvent | null {
  if (!isIslandMode(m.mode) || !isIslandMode(m.from)) return null;
  if (m.phase !== "start" && m.phase !== "end" && m.phase !== "refused") return null;
  const bar = rect(m.bar), stage = rect(m.stage);
  if (!bar || !stage || !finite(m.durationMs) || !finite(m.safeLeft)) return null;
  const chip = isRecord(m.chip) && finite(m.chip.right) && finite(m.chip.width) ? { right: m.chip.right as number, width: m.chip.width as number } : { right: 0, width: 0 };
  return {
    mode: m.mode, from: m.from, phase: m.phase, reason: typeof m.reason === "string" ? m.reason : undefined,
    durationMs: Math.max(0, m.durationMs as number), reduceMotion: m.reduceMotion === true, bar, stage, safeLeft: m.safeLeft as number, ...(finite(m.safeRight) && (m.safeRight as number) > 0 ? { safeRight: m.safeRight as number } : {}), chip,
    unsolicited: typeof m.re !== "string",
  };
}

// ---------------------------------------------------------------- the presenter side (activities)
// The Island app is the presenter of the shell's activity registry. The shell owns the list (docs/INTEGRATION.md); the app is
// told what to show and says what the person did.
//
//   shell → app   { mini:1, type:"island.state", v:1, now, items:[PresentedActivity …], reduceMotion }
//   app → shell   { mini:1, type:"island.dock", w, h }          size the app wants in the band's centre (0 = nothing to show)
//   app → shell   { mini:1, type:"island.act", op:"action"|"open"|"dismiss", key, action? }
//   app → shell   { mini:1, type:"island.hold", phase:"start"|"held"|"end" }   a press and hold on the pill (gesture only), sent
//                 only while the shell's last `island.state` said `hold: true` (the shell's lab "One island as a controller")
import type { Activity, ActivityKind } from "./activities";

export interface PresentedActivity extends Activity {
  /** `appId/id`. */
  key: string;
  appId: string;
  appName: string;
  kind: ActivityKind;
  /** Set once the app ended it: the final state is showing. */
  endedAt?: number;
  /** Past its `staleAt`. */
  stale: boolean;
  /** Made from an old `notify/island` call: the old state word (`needs`, `working` …) and the request a "needs you" entry opens. */
  legacy?: { state: string; requestId?: string };
}
/**
 * `hold`: a press and hold on the pill opens the shell's island control centre (the shell's lab `labs.islandcc`); while it is
 * false a press on the pill is only a click, as it always was. `timers`: the shell starts a timer when it is told
 * `act("action", ISLAND_TIMER.key, "<minutes>")`, one of `ISLAND_TIMER.minutes`, and a stopwatch when it is told
 * `ISLAND_TIMER.stopwatch` instead; `act("open", ISLAND_TIMER.key)` shows the reminders. `place`: the shell has a page with
 * everything in progress, and opens it when it is told `act("open", ISLAND_PLACE)`; an older shell does not say it. `add`: the person may add something to an app made in Builder from
 * here, and the shell opens its form when it is told `act("open", ISLAND_ADD)`.
 */
export interface IslandStateEvent { v: 1; now: number; items: PresentedActivity[]; reduceMotion: boolean; hold: boolean; timers: boolean; place?: boolean; add?: boolean }
/** The entry that is not there yet: a timer the person starts from the island while nothing runs. */
export const ISLAND_TIMER = { key: "core.timer/@new", minutes: [5, 10, 25], stopwatch: "stopwatch" } as const;
/** Everything in progress, on a page of its own. */
export const ISLAND_PLACE = "core.progress/@new";
/** Adding something to an app made in Builder, without opening it. */
export const ISLAND_ADD = "core.add/@new";
export const DOCK_LIMITS = { maxW: 560, maxH: 440, pillH: 36 } as const;

/**
 * Press and hold on the island (the shell's own island and the Island app's pill, one rule): held this long, moved no further
 * than `slop` CSS px, it is a hold; let go sooner it is a click; moved further it is neither.
 */
export const ISLAND_HOLD = { ms: 500, slop: 8 } as const;
/** `start`: the pill is pressed (the island keeps its place meanwhile); `held`: held for `ISLAND_HOLD.ms`; `end`: let go or cancelled. */
export type IslandHoldPhase = "start" | "held" | "end";
export const isIslandHoldPhase = (v: unknown): v is IslandHoldPhase => v === "start" || v === "held" || v === "end";

const num = (v: unknown, d = 0) => (typeof v === "number" && Number.isFinite(v) ? v : d);
/** Validate a shell → app `island.state` message. */
export function parseIslandState(m: Record<string, unknown>): IslandStateEvent | null {
  if (m.v !== 1 || !Array.isArray(m.items) || m.items.length > 64) return null;
  const items = m.items.filter((a): a is PresentedActivity => isRecord(a) && typeof a.key === "string" && typeof a.appId === "string" && typeof a.title === "string");
  return { v: 1, now: num(m.now, Date.now()), items, reduceMotion: m.reduceMotion === true, hold: m.hold === true, timers: m.timers === true, place: m.place === true, add: m.add === true };
}

export interface MiniIsland {
  /** Presenter: every `island.state` message from the shell (the ordered activity list). Returns the unsubscribe function. */
  onState(listener: (e: IslandStateEvent) => void): () => void;
  /** Presenter: the size (CSS px) wanted in the middle of the top band while at rest; the shell clamps it. `0, 0` hides it. */
  dock(w: number, h: number): void;
  /** Presenter: the person pressed an action, opened an entry, or dismissed it. The shell routes it to the owning app. */
  act(op: "action" | "open" | "dismiss", key: string, action?: string): void;
  /**
   * Presenter: the pill is being pressed and held (`ISLAND_HOLD`). A gesture only: no position, key or entry. Send it only while
   * the last `island.state` said `hold: true`; the shell then keeps the island where it is while pressed and, once held, opens
   * its control centre. Anything else is ignored.
   */
  hold(phase: IslandHoldPhase): void;
  /** The mode last reported by the shell (`rest` until it says otherwise). */
  readonly mode: IslandMode;
  /** The last message the shell sent, with the rectangles; null before the first. */
  readonly info: IslandModeEvent | null;
  /** Ask for a mode. Resolves with the shell's first answer (`start`, or `end` when nothing had to move, or `refused`). */
  setMode(mode: IslandMode): Promise<IslandModeEvent>;
  /** Every `island.mode` message from the shell (answers and unsolicited ones). Returns the unsubscribe function. */
  on(listener: (e: IslandModeEvent) => void): () => void;
}

/** @param env the bridge environment (defaults to `window`); @param timeoutMs how long to wait for the shell's answer. */
export function makeIsland(env?: BridgeEnv, timeoutMs = 3000): MiniIsland {
  let e: BridgeEnv | null = env ?? null;
  const get = () => (e ??= windowEnv());
  let seq = 0;
  let last: IslandModeEvent | null = null;
  let mode: IslandMode = "rest";
  let off: (() => void) | null = null;
  const pending = new Map<string, { resolve: (v: IslandModeEvent) => void; timer: ReturnType<typeof setTimeout> }>();
  const listeners = new Set<(e: IslandModeEvent) => void>();
  const stateListeners = new Set<(e: IslandStateEvent) => void>();
  let lastState: IslandStateEvent | null = null;

  const attach = () => {
    if (off) return;
    off = get().listen((data, fromParent) => {
      if (!fromParent || !isRecord(data) || data.mini !== PROTOCOL) return;
      if (data.type === "island.state") {
        const st = parseIslandState(data);
        if (st) { lastState = st; for (const l of [...stateListeners]) { try { l(st); } catch (err) { console.error("[mini] island listener failed", err); } } }
        return;
      }
      if (data.type !== "island.mode") return;
      const ev = parseIslandModeEvent(data);
      if (!ev) return;
      if (ev.phase !== "refused") mode = ev.mode;
      last = ev;
      const re = typeof data.re === "string" ? data.re : undefined;
      const p = re ? pending.get(re) : undefined;
      if (re && p) { pending.delete(re); clearTimeout(p.timer); p.resolve(ev); }
      for (const l of [...listeners]) { try { l(ev); } catch (err) { console.error("[mini] island listener failed", err); } }
    });
  };

  return {
    get mode() { return mode; },
    get info() { return last; },
    setMode(m) {
      if (!isIslandMode(m)) return Promise.reject(new MiniApiError("invalid_input", `Unknown island mode "${String(m)}". Use rest, bar or stage.`));
      const env = get();
      if (env.isTop || !env.parent) return Promise.reject(new MiniApiError("not_in_mini", "This page is not running inside Mini, so it cannot take over the top bar."));
      attach();
      const id = `im${++seq}`;
      return new Promise<IslandModeEvent>((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(id); reject(new MiniApiError("timeout", `The shell did not answer island.mode within ${timeoutMs} ms.`)); }, timeoutMs);
        pending.set(id, { resolve, timer });
        env.parent!.postMessage({ mini: PROTOCOL, type: "island.mode", id, mode: m }, "*");
      });
    },
    on(fn) {
      attach();
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    onState(fn) {
      attach();
      stateListeners.add(fn);
      if (lastState) fn(lastState);
      return () => { stateListeners.delete(fn); };
    },
    dock(w, h) {
      const env = get();
      if (env.isTop || !env.parent) return;
      env.parent.postMessage({ mini: PROTOCOL, type: "island.dock", w: Math.max(0, Math.min(DOCK_LIMITS.maxW, Math.round(num(w)))), h: Math.max(0, Math.min(DOCK_LIMITS.maxH, Math.round(num(h)))) }, "*");
    },
    act(op, key, action) {
      const env = get();
      if (env.isTop || !env.parent || typeof key !== "string") return;
      env.parent.postMessage({ mini: PROTOCOL, type: "island.act", op, key: key.slice(0, 160), ...(action ? { action: String(action).slice(0, 64) } : {}) }, "*");
    },
    hold(phase) {
      const env = get();
      if (env.isTop || !env.parent || !isIslandHoldPhase(phase)) return;
      env.parent.postMessage({ mini: PROTOCOL, type: "island.hold", phase }, "*");
    },
  };
}

// ---------------------------------------------------------------- the shared motion curve

/**
 * Critically damped spring step response, normalised so that it is exactly 0 at u = 0 and 1 at u = 1 (u is time over the
 * duration). `k` is how many "time constants" fit into the duration: bigger settles sooner. No overshoot, zero initial velocity.
 */
export function criticallyDamped(u: number, k = 7.5): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  const g = (x: number) => 1 - (1 + k * x) * Math.exp(-k * x);
  return g(u) / g(1);
}

/** The curve as `n + 1` evenly spaced samples, for Web Animations keyframes (linear between samples). */
export function sampleCurve(n = 28, k = 7.5): { offset: number; value: number }[] {
  return Array.from({ length: n + 1 }, (_, i) => ({ offset: i / n, value: criticallyDamped(i / n, k) }));
}

/** 0 below `a`, 1 above `b`, smooth in between (the fold's layer cross-fades are spans of the fold). */
export const span = (p: number, a: number, b: number) => { const t = Math.max(0, Math.min(1, (p - a) / (b - a))); return t * t * (3 - 2 * t); };
