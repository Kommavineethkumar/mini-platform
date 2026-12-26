// What command insights say about the runs in the record: totals, activity, and the lists of commands. Pure: no DOM, no SDK.
import { pathName, tidyPath } from "@mini/kit/src/nativePath";
import { worthSaving, type Snippet } from "../profiles";
import type { Run } from "./record";

export type Period = "today" | "7" | "30" | "90";
export type Result = "any" | "ok" | "failed" | "stopped";
export type Outcome = Exclude<Result, "any">;
export interface Span { from: number; to: number }
export interface Filter {
  period: Period;
  /** "" for every folder. */
  folder: string;
  result: Result;
  /** One bar of the chart by day. */
  span: Span | null;
  /** One bar of the chart by hour, 0 to 23. */
  hour: number | null;
}
export const FIRST: Filter = { period: "30", folder: "", result: "any", span: null, hour: null };
export const isNarrowed = (f: Filter) => !!f.folder || f.result !== "any" || !!f.span || f.hour !== null;

/** Ctrl+C (130) is the person stopping it, not the command failing. */
export const outcome = (r: Pick<Run, "exit">): Outcome => (r.exit === 0 ? "ok" : r.exit === null || r.exit === 130 ? "stopped" : "failed");

/** Programs a person stays in: how long they were open says nothing about how fast they are. */
const STAY = /^(?:(?:\w+=\S*|sudo|time|command|exec)\s+)*(?:\S*\/)?(?:vim?|nvim|nano|emacs|micro|hx|less|more|man|top|htop|btop|watch|ssh|mosh|tmux|screen|claude|codex|gemini|aider|opencode|lazygit|tig|fg|bash|zsh|fish|sh|python3?|node|irb|psql|mysql|sqlite3|redis-cli)(?=\s|$)/;
/** ... but one of those with a file or a script to run is a command like any other. */
const RUNS_A_FILE = /(?:^|\s)(?:\S*\/)?(?:bash|zsh|fish|sh|python3?|node)\s+(?!-i\b)\S/;
export const staysOpen = (command: string): boolean => STAY.test(command) && !RUNS_A_FILE.test(command);
/** How long it took, when that says something about the command: it ended by itself (a server is stopped after hours), and it is not a program one stays in. */
export const timeOf = (r: Run): number | null => (r.ms === null || outcome(r) === "stopped" || staysOpen(r.command) ? null : r.ms);

// ------------------------------------------------------------------ which runs

const dayStart = (ms: number, back = 0): number => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime(); };
export const periodStart = (p: Period, now: number): number => dayStart(now, p === "today" ? 0 : Number(p) - 1);

/** The runs a filter lets through. `skip`: a chart shows every one of its own bars, whichever is pressed. */
export function pick(runs: readonly Run[], f: Filter, now: number, skip?: "span" | "hour"): Run[] {
  const from = periodStart(f.period, now), span = skip === "span" ? null : f.span, hour = skip === "hour" ? null : f.hour;
  return runs.filter((r) => r.at >= from && (!f.folder || r.folder === f.folder) && (f.result === "any" || outcome(r) === f.result)
    && (!span || (r.at >= span.from && r.at < span.to)) && (hour === null || new Date(r.at).getHours() === hour));
}

export interface Folder { path: string; name: string; count: number }
/** The folders commands ran in, the busiest first. Two with the same name say which folder they are in. */
export function folders(runs: readonly Run[], max = 30): Folder[] {
  const count = new Map<string, number>();
  for (const r of runs) if (r.folder) count.set(r.folder, (count.get(r.folder) ?? 0) + 1);
  const all = [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, max);
  const names = new Map<string, number>();
  for (const [p] of all) names.set(pathName(p), (names.get(pathName(p)) ?? 0) + 1);
  return all.map(([path, n]) => ({ path, name: (names.get(pathName(path)) ?? 0) > 1 ? twoNames(path) : pathName(path), count: n }));
}
const twoNames = (path: string) => tidyPath(path).split(/[\\/]+/).filter(Boolean).slice(-2).join("/") || path;

// ------------------------------------------------------------------ totals and activity

export interface Totals { count: number; failed: number; ms: number; /** Runs whose time is in `ms`. */ timed: number }
export function totals(runs: readonly Run[]): Totals {
  const t: Totals = { count: runs.length, failed: 0, ms: 0, timed: 0 };
  for (const r of runs) {
    if (outcome(r) === "failed") t.failed++;
    const ms = timeOf(r);
    if (ms !== null) { t.ms += ms; t.timed++; }
  }
  return t;
}

export interface Bar extends Span { count: number; failed: number }
/** One bar a day, or a week when there would be too many to tell apart. The last one holds today. */
export function byDay(runs: readonly Run[], period: Period, now: number): Bar[] {
  const days = period === "today" ? 1 : Number(period), step = days > 31 ? 7 : 1, bars: Bar[] = [];
  for (let back = 0; back < days; back += step) bars.unshift({ from: Math.max(periodStart(period, now), dayStart(now, back + step - 1)), to: dayStart(now, back - 1), count: 0, failed: 0 });
  for (const r of runs) tally(bars.find((b) => r.at >= b.from && r.at < b.to), r);
  return bars;
}
export interface HourBar { hour: number; count: number; failed: number }
export function byHour(runs: readonly Run[]): HourBar[] {
  const bars = Array.from({ length: 24 }, (_, hour): HourBar => ({ hour, count: 0, failed: 0 }));
  for (const r of runs) tally(bars[new Date(r.at).getHours()], r);
  return bars;
}
const tally = (b: { count: number; failed: number } | undefined, r: Run) => { if (b) { b.count++; if (outcome(r) === "failed") b.failed++; } };
/** The highest bar, the latest of them when several are as high; null when all are empty. */
export const peak = <T extends { count: number }>(bars: readonly T[]): T | null => bars.reduce<T | null>((best, b) => (b.count > 0 && b.count >= (best?.count ?? 0) ? b : best), null);

// ------------------------------------------------------------------ commands

export function median(values: readonly number[]): number {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b), mid = s.length >> 1;
  return s.length % 2 ? s[mid] ?? 0 : ((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2;
}

export interface Command {
  command: string;
  /** Oldest first. */
  runs: Run[];
  count: number;
  failed: number;
  /** Runs that worked or failed: one the person stopped says neither. */
  ended: number;
  /** Runs whose time counts, and what is usual among them (the median). */
  timed: number;
  usual: number | null;
  last: number;
  /** The folder it ran in last. */
  folder: string;
}

export function byCommand(runs: readonly Run[]): Command[] {
  const all = new Map<string, Run[]>();
  for (const r of runs) { const had = all.get(r.command); if (had) had.push(r); else all.set(r.command, [r]); }
  return [...all].map(([command, list]) => {
    const own = [...list].sort((a, b) => a.at - b.at), times = own.map(timeOf).filter((ms) => ms !== null), last = own[own.length - 1];
    return {
      command, runs: own, count: own.length, failed: own.filter((r) => outcome(r) === "failed").length, ended: own.filter((r) => outcome(r) !== "stopped").length,
      timed: times.length, usual: times.length ? median(times) : null, last: last?.at ?? 0, folder: last?.folder ?? "",
    };
  });
}

export const mostUsed = (all: readonly Command[]): Command[] => [...all].sort((a, b) => b.count - a.count || b.last - a.last);
/** By what is usual, so one bad run does not put a command on top. Under a second nobody waits. */
export const slowest = (all: readonly Command[]): Command[] => all.filter((c) => (c.usual ?? 0) >= 1000).sort((a, b) => (b.usual ?? 0) - (a.usual ?? 0));

/** Enough runs to speak of "often": a command that failed the one time it ran is in the past runs, not here. */
export const FAIL_RUNS = 3, FAIL_TIMES = 2, FAIL_SHARE = 0.3;
export const failing = (all: readonly Command[]): Command[] =>
  all.filter((c) => c.ended >= FAIL_RUNS && c.failed >= FAIL_TIMES && c.failed / c.ended >= FAIL_SHARE).sort((a, b) => b.failed * (b.failed / b.ended) - a.failed * (a.failed / a.ended) || b.last - a.last);

export interface Grown { command: string; folder: string; before: number; lately: number; runs: number }
/** The newest runs that are "lately", the least there must be from before, and the most of those that count. */
export const LATELY = 5, BEFORE_MIN = 5, BEFORE_MAX = 20;
const GROWN_BY = 1.4, GROWN_MS = 1000;
/**
 * Commands that take longer than they did. A command does another job in another folder, so each folder is looked at by itself. Only runs
 * that worked count, the middle one of the newest five against the middle one of those before; one slow run, or a few, claim nothing.
 */
export function grown(all: readonly Command[]): Grown[] {
  const out: Grown[] = [];
  for (const { command, runs } of all) {
    const places = new Map<string, number[]>();
    for (const r of runs) { const ms = outcome(r) === "ok" ? timeOf(r) : null; if (ms !== null) places.set(r.folder, [...(places.get(r.folder) ?? []), ms]); }
    for (const [folder, times] of places) {
      if (times.length < LATELY + BEFORE_MIN) continue;
      const lately = median(times.slice(-LATELY)), before = median(times.slice(-LATELY - BEFORE_MAX, -LATELY));
      if (lately >= before * GROWN_BY && lately - before >= GROWN_MS) out.push({ command, folder, before, lately, runs: times.length });
    }
  }
  return out.sort((a, b) => (b.lately - b.before) - (a.lately - a.before));
}

/** Long enough to be a chore to type, and used often enough to be one again. */
export const OFFER_CHARS = 24, OFFER_TIMES = 4;
/** The command that would save the most typing as a snippet, among those that are not one yet. */
export function toSave(all: readonly Command[], snippets: readonly Snippet[], no: ReadonlySet<string>): Command | null {
  const often = all.filter((c) => c.count >= OFFER_TIMES && c.command.length >= OFFER_CHARS && !no.has(c.command)).sort((a, b) => b.count * b.command.length - a.count * a.command.length);
  const [first] = worthSaving(often.map((c) => c.command), snippets, 1);
  return often.find((c) => c.command === first) ?? null;
}
export const isSaved = (command: string, snippets: readonly Snippet[]): boolean => snippets.some((s) => s.text.trim() === command);
