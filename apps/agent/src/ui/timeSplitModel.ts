// Labs: Where the time went, the model (app setting `labsTimeSplit`, off by default; Settings › Labs). One strip above a run's trace
// that shows, moment by moment, what the run was doing: thinking (a model turn), using tools (an action, a helper agent),
// waiting for you (a request you had to answer, a question the agent asked), or nothing recorded between steps. Under it
// one sentence: "Took 4m 12s: 1m 50s waiting for you, 1m 30s thinking, 52s using tools." While the run waits on you, the
// waiting stretch grows each second. Idea from affectUI's Agent Time Split and Blocked on You (ideas only). Design note:
// docs/design/agent-time-split.md.
import type { Run, Step } from "../core/types";

export const TIME_SPLIT_SETTING = "labsTimeSplit";
/** Read like the other labs: only `true` turns it on. */
export const timeSplitOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.[TIME_SPLIT_SETTING] === true;

export type TimeKind = "waiting" | "tools" | "thinking" | "between";
/** When two things overlap (a tool waiting while a helper works), the moment counts once, for the first of these. */
export const KIND_ORDER: readonly TimeKind[] = ["waiting", "tools", "thinking", "between"];
export const KIND_WORDS: Record<TimeKind, string> = { waiting: "waiting for you", tools: "using tools", thinking: "thinking", between: "between steps" };

export interface TimeSegment { kind: TimeKind; from: number; to: number }
export interface TimeSplit {
  start: number;
  end: number;
  total: number;
  /** Milliseconds of each kind; they add up to `total`. */
  parts: Record<TimeKind, number>;
  /** The run as a line, left to right, with neighbours of the same kind merged. */
  segments: TimeSegment[];
  /** While the run waits on you now: since when. */
  waitingSince?: number;
  /** The step you kept waiting longest, when you kept it waiting at all. */
  longestWait?: { stepId: string; title: string; ms: number };
}

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const live = (run: Pick<Run, "status">) => run.status === "running" || run.status === "waiting";

/** Where a step's own time ends: its end, or (still going) the run's end. Never before it started. */
function stepEnd(s: Step, end: number): number {
  return finite(s.endedAt) && s.endedAt >= s.startedAt ? Math.min(s.endedAt, end) : end;
}

/** Each stretch in which a step waited on the person: a question it asked waits the whole step; an action, its `waits`. */
function waitsOf(s: Step, end: number): [number, number][] {
  const to = stepEnd(s, end);
  if (s.virtual === "ask") return [[s.startedAt, to]];
  const out: [number, number][] = [];
  for (const w of s.waits ?? []) {
    if (!finite(w?.from)) continue;
    const b = finite(w.to) ? Math.min(w.to, to) : s.status === "waiting" ? end : to;
    if (b > w.from) out.push([Math.max(w.from, s.startedAt), b]);
  }
  return out;
}

/**
 * How the run's time split, from its steps. `now` is the clock for a live run; a finished run ends at its recorded end
 * (or its last step's). Returns null when there is no time to show (nothing recorded, or no length).
 */
export function splitTime(run: Pick<Run, "startedAt" | "endedAt" | "status" | "steps">, now: number): TimeSplit | null {
  const start = run.startedAt;
  if (!finite(start)) return null;
  const steps = (run.steps ?? []).filter((s) => finite(s.startedAt) && s.startedAt >= start);
  const lastSeen = steps.reduce((m, s) => Math.max(m, finite(s.endedAt) ? s.endedAt : s.startedAt), start);
  const end = live(run) ? Math.max(now, lastSeen) : finite(run.endedAt) && run.endedAt >= start ? Math.max(run.endedAt, start) : lastSeen;
  if (end <= start) return null;
  // Intervals by kind; the sweep below gives each moment to the first kind (KIND_ORDER) that covers it.
  const spans: { kind: TimeKind; a: number; b: number }[] = [];
  let longestWait: TimeSplit["longestWait"];
  let waitingSince: number | undefined;
  for (const s of steps) {
    const a = s.startedAt, b = stepEnd(s, end);
    const waits = waitsOf(s, end);
    let waited = 0;
    for (const [wa, wb] of waits) { spans.push({ kind: "waiting", a: wa, b: wb }); waited += wb - wa; }
    if (live(run) && (s.status === "waiting" || (s.virtual === "ask" && !finite(s.endedAt)))) {
      const open = waits.find(([, wb]) => wb === end);
      if (open) waitingSince = Math.min(waitingSince ?? open[0], open[0]);
    }
    if (waited > 0 && (!longestWait || waited > longestWait.ms)) longestWait = { stepId: s.id, title: s.title || s.action || "A step", ms: waited };
    if (b > a && s.virtual !== "ask") spans.push({ kind: s.kind === "model" ? "thinking" : "tools", a, b });
  }
  const cuts = [...new Set([start, end, ...spans.flatMap((x) => [x.a, x.b])])].filter((t) => t >= start && t <= end).sort((x, y) => x - y);
  const parts: Record<TimeKind, number> = { waiting: 0, tools: 0, thinking: 0, between: 0 };
  const segments: TimeSegment[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const a = cuts[i], b = cuts[i + 1];
    if (a === undefined || b === undefined || b <= a) continue;
    const mid = (a + b) / 2;
    const covering = spans.filter((x) => x.a <= mid && mid < x.b).map((x) => KIND_ORDER.indexOf(x.kind));
    const kind: TimeKind = (covering.length ? KIND_ORDER[Math.min(...covering)] : undefined) ?? "between";
    parts[kind] += b - a;
    const last = segments[segments.length - 1];
    if (last && last.kind === kind && last.to === a) last.to = b;
    else segments.push({ kind, from: a, to: b });
  }
  return { start, end, total: end - start, parts, segments, ...(waitingSince !== undefined ? { waitingSince } : {}), ...(longestWait ? { longestWait } : {}) };
}

/** "4m 12s", "52s", "1h 3m"; under a second, "under a second". */
export function spoken(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 1) return "under a second";
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60), r = s % 60;
  if (m < 60) return r ? `${m}m ${r}s` : `${m}m`;
  const h = Math.floor(m / 60), rm = m % 60;
  return rm ? `${h}h ${rm}m` : `${h}h`;
}

/** The kinds worth naming, biggest first: at least a second, and "between steps" only when it is a real share. */
export function namedParts(t: TimeSplit): { kind: TimeKind; ms: number }[] {
  return KIND_ORDER.map((kind) => ({ kind, ms: t.parts[kind] }))
    .filter((p) => p.ms >= 1000 && (p.kind !== "between" || p.ms >= t.total * 0.1))
    .sort((a, b) => b.ms - a.ms);
}

/** The sentence under the strip. Live: "So far 1m 4s: …"; waiting now leads: "Waiting for you for 42s. So far …". */
export function timeWords(t: TimeSplit, isLive: boolean, now: number): string {
  const named = namedParts(t);
  const list = named.map((p) => `${spoken(p.ms)} ${KIND_WORDS[p.kind]}`);
  const joined = list.length > 1 ? `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}` : list[0];
  const head = `${isLive ? "So far" : "Took"} ${spoken(t.total)}`;
  const body = joined ? `${head}: ${joined}.` : `${head}.`;
  return isLive && t.waitingSince !== undefined ? `Waiting for you for ${spoken(now - t.waitingSince)}. ${body}` : body;
}

/**
 * One more line, only when waiting for you was the largest share of a finished run: which step kept it waiting longest.
 * `title` is that step's title as the view shows it (numbers masked); the step's own title when not given.
 */
export function waitNote(t: TimeSplit, isLive: boolean, title?: string): string | null {
  if (isLive || !t.longestWait || t.longestWait.ms < 5000) return null;
  const top = namedParts(t)[0];
  if (top?.kind !== "waiting") return null;
  const lead = t.longestWait.ms > t.parts.waiting / 2 ? "Most of the wait was on" : "The longest total wait was on";
  return `${lead} "${title ?? t.longestWait.title}" (${spoken(t.longestWait.ms)}).`;
}
