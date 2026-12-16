// Settings › Diagnostics › "Record a slow moment": for 30 seconds the shell asks System Monitor for Mini's own processor and
// memory use every 2 seconds, adds how long app windows took to open meanwhile, and saves one small JSON file the person can
// attach to a support message. Pure: the clock, the timer, the host and the download are handed in (RecorderDeps), so none of
// it needs a page. Nothing is sent anywhere, and every word in the file goes through `plain()`, the rule "Copy diagnostics" uses.
import type { FrameOpen } from "../../state/frameTiming";
import { plain } from "./diagnosticsReport";

/** A recording lasts this long unless the person stops it sooner. */
export const SLOW_MOMENT_MS = 30_000;
/** One sample this often (the host's own pace for System Monitor: it allows no more than one a second). */
export const SLOW_MOMENT_EVERY_MS = 2000;
/** A host that has not answered a snapshot after this long counts as a missed sample, so a silent host cannot stall a recording. */
export const SLOW_MOMENT_ANSWER_MS = 5000;
/** Whatever the timer does, a recording never goes past this. */
export const SLOW_MOMENT_MAX_MS = 60_000;
/** A file needs at least this many samples to say anything. */
export const SLOW_MOMENT_MIN_SAMPLES = 2;
/** The busiest groups kept in each sample. */
const TOP_GROUPS = 5;

export interface SlowGroup { name: string; cpuPercent: number; memoryBytes: number }
export interface SlowSample {
  /** Seconds since the recording began. */
  t: number;
  cpuPercent: number;
  memoryBytes: number;
  processes: number;
  groups: SlowGroup[];
  /** The shell's own script heap in bytes, when the engine says (Chromium only). */
  heapBytes?: number;
  /** App frames this window was running. */
  liveFrames: number;
}

const num = (n: unknown): number | null => (typeof n === "number" && Number.isFinite(n) ? n : null);
const one = (n: number) => Math.round(n * 10) / 10;
const whole = (n: unknown): number => { const v = num(n); return v === null ? 0 : Math.max(0, Math.round(v)); };
const tenth = (n: unknown): number => { const v = num(n); return v === null ? 0 : one(v); };
const maybe = (n: unknown): number | null => { const v = num(n); return v === null ? null : Math.round(v); };

/** One sample from System Monitor's `sysmon.snapshot.v1` answer; null when the answer has no processor and memory numbers. */
export function toSample(output: unknown, t: number, shell: { heapBytes?: number; liveFrames: number }): SlowSample | null {
  if (!output || typeof output !== "object") return null;
  const o = output as Record<string, unknown>;
  if (num(o.cpuPercent) === null || num(o.memoryBytes) === null) return null;
  const groups = (Array.isArray(o.groups) ? o.groups : [])
    .filter((g): g is Record<string, unknown> => !!g && typeof g === "object")
    .map((g) => ({ name: typeof g.name === "string" ? g.name : "", cpuPercent: tenth(g.cpuPercent), memoryBytes: whole(g.memoryBytes) }))
    .filter((g) => g.name)
    .sort((a, b) => b.cpuPercent - a.cpuPercent || b.memoryBytes - a.memoryBytes)
    .slice(0, TOP_GROUPS);
  return {
    t: one(t), cpuPercent: tenth(o.cpuPercent), memoryBytes: whole(o.memoryBytes), processes: whole(o.processes), groups,
    ...(shell.heapBytes !== undefined ? { heapBytes: whole(shell.heapBytes) } : {}),
    liveFrames: whole(shell.liveFrames),
  };
}

export interface SlowMomentInput {
  /** When the recording began (ms since the epoch). */
  startedAt: number;
  /** How long it ran, in seconds. */
  seconds: number;
  /** Samples that could not be taken (the host was busy or did not answer). */
  missedSamples: number;
  mini: { version?: string; platform: string; engine: string };
  samples: readonly SlowSample[];
  frameOpens: readonly FrameOpen[];
}

/**
 * The file's text. Only numbers, app ids and plain words: each string goes through `plain()`, a frame's instance id and
 * anything else it carries are left out, and a number that is not one becomes 0 (or null where "never happened" is a fact).
 */
export function slowMomentReport(i: SlowMomentInput): string {
  const file = {
    kind: "mini-slow-moment",
    version: 1,
    startedAt: new Date(i.startedAt).toISOString(),
    seconds: Math.min(Math.max(0, Math.round(i.seconds)), SLOW_MOMENT_MAX_MS / 1000),
    intervalMs: SLOW_MOMENT_EVERY_MS,
    missedSamples: whole(i.missedSamples),
    mini: { version: plain(i.mini.version, "unknown"), platform: plain(i.mini.platform, "unknown"), engine: plain(i.mini.engine, "unknown") },
    samples: i.samples.map((s) => ({
      t: tenth(s.t), cpuPercent: tenth(s.cpuPercent), memoryBytes: whole(s.memoryBytes), processes: whole(s.processes),
      groups: s.groups.map((g) => ({ name: plain(g.name), cpuPercent: tenth(g.cpuPercent), memoryBytes: whole(g.memoryBytes) })),
      ...(s.heapBytes !== undefined ? { heapBytes: whole(s.heapBytes) } : {}),
      liveFrames: whole(s.liveFrames),
    })),
    frameOpens: i.frameOpens.map((o) => ({
      app: plain(o.app), prewarmed: o.prewarmed === true,
      askToShownMs: maybe(o.askToShownMs), askToReadyMs: maybe(o.askToReadyMs), loadMs: maybe(o.loadMs), readyMs: maybe(o.readyMs), shownToReadyMs: maybe(o.shownToReadyMs),
    })),
    note: "This file describes Mini only.",
  };
  return JSON.stringify(file, null, 2);
}

/** `mini-slow-moment-2026-12-16-1430.json`: the person's own clock, digits and hyphens only, so any system accepts it. */
export function slowMomentFileName(now: number): string {
  const d = new Date(now);
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `mini-slow-moment-${p(d.getFullYear(), 4)}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`;
}

// ---------------------------------------------------------------- what the host said

/** One answer from the host, sorted for the recorder. */
export type SnapshotOutcome =
  | { kind: "ok"; output: unknown }
  /** System Monitor is not allowed to read Mini's resource use (the grant was taken back or never given). */
  | { kind: "denied" }
  /** The host is waiting for the person to approve (Requests). */
  | { kind: "pending" }
  /** The host asked us to slow down; this tick is skipped. */
  | { kind: "limited" }
  /** The host did not answer, or the action failed. */
  | { kind: "failed" };

const REFUSALS = new Set(["capability_not_granted", "capability_not_declared", "forbidden", "denied_by_rule", "request_denied"]);

function limited(detail: unknown): boolean {
  const d = detail as { reason?: unknown; retryAfterMs?: unknown } | null | undefined;
  return d?.reason === "rate_limited" || typeof d?.retryAfterMs === "number";
}

/** Runs one call to the host and says what came of it. Never throws. */
export async function snapshotOutcome(call: () => Promise<{ status: string; output?: unknown; error?: { code?: string; detail?: unknown } }>, waitMs = SLOW_MOMENT_ANSWER_MS): Promise<SnapshotOutcome> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const silent = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), waitMs); });
    const r = await Promise.race([call(), silent]);
    if (r === null) return { kind: "failed" };
    if (r.status === "ok") return { kind: "ok", output: r.output };
    if (r.status === "pending") return { kind: "pending" };
    if (r.status === "denied") return limited(r.error?.detail) ? { kind: "limited" } : { kind: "denied" };
    return { kind: "failed" };
  } catch (e) {
    const err = e as { code?: unknown; status?: unknown; detail?: unknown } | null;
    if (limited(err?.detail) || err?.status === 429) return { kind: "limited" };
    if (typeof err?.code === "string" && REFUSALS.has(err.code)) return { kind: "denied" };
    return { kind: "failed" };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------- the recorder

export type RecorderPhase = "idle" | "recording" | "saving" | "done" | "failed";
/** Why a recording ended without a file (or, for "blocked", with one waiting to be saved). */
export type FailReason = "denied" | "pending" | "unreachable" | "short" | "blocked";

export interface RecorderState {
  phase: RecorderPhase;
  /** When the recording began (ms since the epoch); 0 while idle. */
  startedAt: number;
  /** Samples taken so far. */
  samples: number;
  reason?: FailReason;
  /** The saved file's name once done. */
  file?: string;
}

export interface RecorderDeps {
  now(): number;
  /** Runs `fn` once after `ms`; the returned function cancels it. */
  setTimer(fn: () => void, ms: number): () => void;
  /** One look at Mini's resource use. */
  snapshot(): Promise<SnapshotOutcome>;
  frameOpens(): readonly FrameOpen[];
  env(): { mini: SlowMomentInput["mini"]; heapBytes?: number; liveFrames: number };
  /** Hands the file to the person's downloads. Throws when the system does not allow it. */
  save(name: string, text: string): void;
}

export interface Recorder {
  state(): RecorderState;
  subscribe(fn: () => void): () => void;
  /** Begin. Ignored while a recording is already running or being saved. */
  start(): void;
  /** Stop and save what exists (needs at least two samples). Ignored unless recording. */
  stop(): void;
  /** Try the download again after the system blocked it; the samples were kept. */
  retrySave(): void;
  /** Clear a result and go back to the start. */
  dismiss(): void;
}

export function createRecorder(deps: RecorderDeps): Recorder {
  let st: RecorderState = { phase: "idle", startedAt: 0, samples: 0 };
  const watchers = new Set<() => void>();
  let run = 0;
  let cancel: (() => void) | null = null;
  let samples: SlowSample[] = [];
  let missed = 0;
  let limits = 0;
  let before = new Set<FrameOpen>();
  let kept: { name: string; text: string } | null = null;

  const set = (next: Partial<RecorderState> & { phase: RecorderPhase }) => {
    st = { startedAt: st.startedAt, samples: samples.length, ...next };
    for (const w of [...watchers]) w();
  };
  const stopTimer = () => { cancel?.(); cancel = null; };
  const give = (reason: FailReason) => { run++; stopTimer(); set({ phase: "failed", reason }); };

  const trySave = (k: { name: string; text: string }) => {
    try { deps.save(k.name, k.text); } catch { kept = k; set({ phase: "failed", reason: "blocked" }); return; }
    kept = null;
    set({ phase: "done", file: k.name });
  };

  const finish = () => {
    run++; stopTimer();
    if (samples.length < SLOW_MOMENT_MIN_SAMPLES) { set({ phase: "failed", reason: samples.length === 0 && missed > limits ? "unreachable" : "short" }); return; }
    set({ phase: "saving" });
    const now = deps.now();
    const env = deps.env();
    const text = slowMomentReport({
      startedAt: st.startedAt, seconds: (now - st.startedAt) / 1000, missedSamples: missed, mini: env.mini, samples,
      frameOpens: deps.frameOpens().filter((o) => !before.has(o)),
    });
    trySave({ name: slowMomentFileName(st.startedAt), text });
  };

  const tick = async (id: number) => {
    if (id !== run) return;
    const elapsed = deps.now() - st.startedAt;
    if (elapsed >= SLOW_MOMENT_MAX_MS) { finish(); return; }
    const outcome = await deps.snapshot();
    if (id !== run) return; // stopped while the host was answering
    if (outcome.kind === "denied" || outcome.kind === "pending") { give(outcome.kind); return; }
    if (outcome.kind === "ok") {
      const env = deps.env();
      const s = toSample(outcome.output, elapsed / 1000, env);
      if (s) samples.push(s); else missed++;
    } else {
      missed++;
      if (outcome.kind === "limited") limits++;
    }
    const now = deps.now();
    if (now - st.startedAt >= SLOW_MOMENT_MS) { finish(); return; }
    set({ phase: "recording" });
    const next = Math.floor((now - st.startedAt) / SLOW_MOMENT_EVERY_MS) + 1;
    cancel = deps.setTimer(() => { void tick(id); }, Math.max(0, st.startedAt + next * SLOW_MOMENT_EVERY_MS - now));
  };

  return {
    state: () => st,
    subscribe(fn) { watchers.add(fn); return () => { watchers.delete(fn); }; },
    start() {
      if (st.phase === "recording" || st.phase === "saving") return;
      run++; stopTimer();
      samples = []; missed = 0; limits = 0; kept = null;
      before = new Set(deps.frameOpens());
      st = { phase: "recording", startedAt: deps.now(), samples: 0 };
      for (const w of [...watchers]) w();
      void tick(run);
    },
    stop() { if (st.phase === "recording") finish(); },
    retrySave() { if (st.phase === "failed" && st.reason === "blocked" && kept) { set({ phase: "saving" }); trySave(kept); } },
    dismiss() {
      if (st.phase === "recording" || st.phase === "saving") return;
      kept = null; samples = [];
      st = { phase: "idle", startedAt: 0, samples: 0 };
      for (const w of [...watchers]) w();
    },
  };
}
