// The island mode handshake (CONTRACT § 5, "Island takeover"): an app view in the `topbar-island` slot asks the shell to
// show it as the whole top bar (`bar`), as the full-window voice stage (`stage`), or to step back (`rest`).
//
//   app → shell   { mini:1, type:"island.mode", id, mode }
//   shell → app   { mini:1, type:"island.mode", re?, mode, from, phase:"start"|"end"|"refused", durationMs, … }
//
// This file has no dependency on the rest of the SDK except the bridge environment, so it can be unit-tested with a fake window.
import { MiniApiError } from "./errors";
import { BridgeEnv, windowEnv } from "./bridge";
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
    durationMs: Math.max(0, m.durationMs as number), reduceMotion: m.reduceMotion === true, bar, stage, safeLeft: m.safeLeft as number, chip,
    unsolicited: typeof m.re !== "string",
  };
}

export interface MiniIsland {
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

  const attach = () => {
    if (off) return;
    off = get().listen((data, fromParent) => {
      if (!fromParent || !isRecord(data) || data.mini !== PROTOCOL || data.type !== "island.mode") return;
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
