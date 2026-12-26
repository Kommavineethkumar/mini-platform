// Activity "by task": the log as jobs instead of lines (pure, unit tested). Everything one agent run did is one job, however much
// else happened in between; what a person or an app did without a run is one job while it goes on without a long break.
// A job keeps every one of its events, so nothing is hidden: it is the same list, told in another order.
import type { ActivityEvent } from "@mini/types";
import { numbersMasked } from "../../state/stainNumber";

/** Two things done by the same one in the same app with a longer break than this between them are two occasions. */
export const BREAK_MS = 15 * 60_000;
/** The strip of a job draws this many marks at most; a longer job shares them out. */
export const STRIP_MAX = 48;

export type StepTone = "ok" | "asked" | "denied" | "failed";
/** How a step went, for its mark. What was refused or decided against is not a failure. */
export function toneOf(e: Pick<ActivityEvent, "result" | "detail">): StepTone {
  if (e.detail?.decision === "deny" || e.result === "denied") return "denied";
  if (e.result === "error") return "failed";
  return e.result === "pending" ? "asked" : "ok";
}
const WORSE: Record<StepTone, number> = { ok: 0, asked: 1, denied: 2, failed: 3 };

export interface Story {
  /** The run it belongs to, when it is one. */
  task?: string;
  /** Every event of it, newest first, as the log has them. */
  events: ActivityEvent[];
  /** Who did it: the agent of a run, else who did its events. */
  actor: ActivityEvent["actor"];
  /** The app of a job without a run; a run can reach several (`apps`). */
  appId?: string;
  /** The apps it reached, the one with most steps first. */
  apps: string[];
  from: number;
  to: number;
  counts: Record<StepTone, number>;
}

const sameOne = (a: ActivityEvent["actor"]): string => (a.kind === "external" ? `ext ${a.agentId}` : a.kind === "app" ? `app ${a.appId}` : a.kind === "agent" ? `run ${a.runId}` : a.kind);
/** The run an event belongs to: the one the host wrote down, else the agent's own. */
export const taskOf = (e: Pick<ActivityEvent, "task" | "actor">): string | undefined => e.task || (e.actor.kind === "agent" ? e.actor.runId : undefined) || undefined;

/**
 * The events (newest first) as jobs, the one with the newest event first. `asked` and `decided` rows of a run carry the person or
 * Mini as their actor, so a run's own agent is looked for among its events.
 */
export function storiesOf(events: readonly ActivityEvent[]): Story[] {
  const runs = new Map<string, ActivityEvent[]>(), open = new Map<string, ActivityEvent[]>();
  const all: { task?: string; events: ActivityEvent[] }[] = [];
  for (const e of events) {
    const task = taskOf(e);
    if (task) {
      const had = runs.get(task);
      if (had) had.push(e);
      else { const events = [e]; runs.set(task, events); all.push({ task, events }); }
      continue;
    }
    const key = `${sameOne(e.actor)}\0${e.appId ?? ""}`, had = open.get(key), last = had?.[had.length - 1];
    if (had && last && last.at - e.at <= BREAK_MS) had.push(e);
    else { const events = [e]; open.set(key, events); all.push({ events }); }
  }
  return all.map(({ task, events: own }): Story => {
    const first = own[0] as ActivityEvent, last = own[own.length - 1] as ActivityEvent;
    const counts: Story["counts"] = { ok: 0, asked: 0, denied: 0, failed: 0 };
    const reach = new Map<string, number>();
    for (const e of own) {
      counts[toneOf(e)]++;
      if (e.appId) reach.set(e.appId, (reach.get(e.appId) ?? 0) + 1);
    }
    const actor = (task && own.find((e) => e.actor.kind === "agent" || e.actor.kind === "external")?.actor) || first.actor;
    return { ...(task ? { task } : {}), events: own, actor, ...(!task && first.appId ? { appId: first.appId } : {}), apps: [...reach].sort((a, b) => b[1] - a[1]).map(([id]) => id), from: last.at, to: first.at, counts };
  });
}

/** A job is the same job while more of it is read or happens: it is known by its run, else by any of its events. */
export const isOpen = (s: Story, open: ReadonlySet<string>): boolean => (s.task ? open.has(s.task) : s.events.some((e) => open.has(e.id)));
export function withOpen(s: Story, open: ReadonlySet<string>, on: boolean): ReadonlySet<string> {
  const next = new Set(open);
  if (s.task) { if (on) next.add(s.task); else next.delete(s.task); }
  else { for (const e of s.events) next.delete(e.id); const first = s.events[0]; if (on && first) next.add(first.id); }
  return next;
}

/** The job's strip, oldest first: a mark for each step, or, past `max`, one for each stretch with the worst that happened in it. */
export function stripOf(events: readonly ActivityEvent[], max = STRIP_MAX): StepTone[] {
  const n = events.length, tones = events.map(toneOf).reverse();
  if (n <= max) return tones;
  return Array.from({ length: max }, (_, i) => tones.slice(Math.floor((i * n) / max), Math.floor(((i + 1) * n) / max)).reduce((a, b) => (WORSE[b] > WORSE[a] ? b : a), "ok" as StepTone));
}

/** What a job did, in its own lines: each different one once, the one done most first. */
export function didWhat(events: readonly ActivityEvent[], line: (e: ActivityEvent) => string, max = 3): { shown: { line: string; times: number }[]; more: number } {
  const seen = new Map<string, number>();
  for (const e of [...events].reverse()) { const l = line(e); if (l) seen.set(l, (seen.get(l) ?? 0) + 1); }
  const all = [...seen].map(([l, times]) => ({ line: l, times })).sort((a, b) => b.times - a.times);
  return { shown: all.slice(0, max), more: Math.max(0, all.length - max) };
}

/** "12 steps · 1 did not work": how it went, said only where there is something to say. */
export function outcomeWords(c: Story["counts"]): { text: string; tone: Exclude<StepTone, "ok"> }[] {
  return [
    ...(c.failed ? [{ text: `${c.failed} did not work`, tone: "failed" as const }] : []),
    ...(c.denied ? [{ text: `${c.denied} not allowed`, tone: "denied" as const }] : []),
    ...(c.asked ? [{ text: `${c.asked} asked you first`, tone: "asked" as const }] : []),
  ];
}

/** "40 sec", "6 min", "1 h 5 min"; nothing for what took no time worth saying. */
export function lengthOf(ms: number): string | undefined {
  const s = Math.round(ms / 1000);
  if (s < 5) return undefined;
  if (s < 60) return `${s} sec`;
  const min = Math.round(s / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), rest = min % 60;
  return rest ? `${h} h ${rest} min` : `${h} h`;
}

/** Whether a run is still going, waits for the person or is over, where Mini knows. */
export const standing = (s: Story, runs: ReadonlyMap<string, RunMark>): RunMark["state"] | undefined => (s.task ? runs.get(s.task)?.state : undefined);

// ---------------------------------------------------------------- what a run was asked

export interface RunMark { title?: string; state?: "going" | "waits" | "stopped" | "done" }
const TITLE_MAX = 160;

/** The Agent's answer, never trusted: only the ids, a line of title (a card number in it masked) and the state are taken from it. */
export function runMarks(out: unknown): ReadonlyMap<string, RunMark> {
  const runs = out && typeof out === "object" ? (out as { runs?: unknown }).runs : undefined;
  if (!Array.isArray(runs)) return new Map();
  const marks = new Map<string, RunMark>();
  for (const r of runs as Record<string, unknown>[]) {
    if (!r || typeof r !== "object" || typeof r.id !== "string") continue;
    const title = typeof r.title === "string" ? numbersMasked(r.title.replace(/\s+/g, " ").trim()).slice(0, TITLE_MAX) : "";
    const state = r.status === "running" ? "going" as const : r.status === "waiting" ? "waits" as const : r.status === "error" || r.status === "interrupted" || r.status === "stopped" ? "stopped" as const : r.status === "done" ? "done" as const : undefined;
    marks.set(r.id, { ...(title ? { title } : {}), ...(state ? { state } : {}) });
  }
  return marks;
}
