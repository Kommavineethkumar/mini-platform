// How many lines over time, and how many of them were errors and warnings. No imports beyond ./store and ./parse.
import { ERROR, WARNING } from "./parse";
import type { LogStore } from "./store";

/** Widths a bar may stand for, in seconds: ones people count in. */
const STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 180, 300, 600, 900, 1200, 1800, 3600, 7200, 10800, 21600, 43200, 86400, 172800, 604800, 1209600, 2592000, 7776000, 31536000];

export interface Timeline {
  /** The start of the first bar, in wall seconds, and how long each one is. */
  start: number; step: number;
  all: Uint32Array; errors: Uint32Array; warnings: Uint32Array;
  most: { all: number; errors: number; warnings: number };
}

/** The bars for at most `bars` columns. Null when there is no time to speak of: none, or the same one everywhere. */
export function timelineOf(store: LogStore, bars: number): Timeline | null {
  const { from, to } = store;
  if (!from || to <= from || bars < 2) return null;
  const step = STEPS.find((s) => Math.floor(to / s) - Math.floor(from / s) + 1 <= bars) ?? Math.ceil((to - from + 1) / bars);
  const start = Math.floor(from / step) * step, n = Math.floor((to - start) / step) + 1;
  const all = new Uint32Array(n), errors = new Uint32Array(n), warnings = new Uint32Array(n);
  for (let id = store.first; id < store.next; id++) {
    const t = store.time(id);
    if (!t) continue;
    const i = Math.floor((t - start) / step), level = store.level(id);
    all[i] = (all[i] ?? 0) + 1;
    if (level === ERROR) errors[i] = (errors[i] ?? 0) + 1; else if (level === WARNING) warnings[i] = (warnings[i] ?? 0) + 1;
  }
  const max = (a: Uint32Array) => { let m = 0; for (const v of a) if (v > m) m = v; return m; };
  return { start, step, all, errors, warnings, most: { all: max(all), errors: max(errors), warnings: max(warnings) } };
}

const two = (n: number): string => String(n).padStart(2, "0");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const parts = (t: number): Date => new Date(t * 1000);
export const dayWords = (t: number): string => { const d = parts(t); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`; };
export const clockWords = (t: number, seconds = true): string => { const d = parts(t); return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}${seconds ? `:${two(d.getUTCSeconds())}` : ""}`; };
export const sameDay = (a: number, b: number): boolean => Math.floor(a / 86400) === Math.floor(b / 86400);
/** A moment, with its day when the log covers more than one. */
export const momentWords = (t: number, days: boolean, seconds = true): string => (days ? `${dayWords(t)}, ${clockWords(t, seconds)}` : clockWords(t, seconds));
/** "14:02:00 to 14:06:59", the day once when both are on it. */
export function stretchWords(from: number, to: number, days: boolean): string {
  const seconds = to - from < 7200;
  return `${momentWords(from, days, seconds)} to ${momentWords(to, days && !sameDay(from, to), seconds)}`;
}
export const stepWords = (step: number): string => (step < 60 ? `${step} ${step === 1 ? "second" : "seconds"}` : step < 3600 ? `${step / 60} ${step === 60 ? "minute" : "minutes"}` : step < 86400 ? `${step / 3600} ${step === 3600 ? "hour" : "hours"}` : `${Math.round(step / 86400)} ${step < 172800 ? "day" : "days"}`);

export interface KindSeen { kind: number; count: number; first: number; last: number; /** When, in `bars` steps. */ when: Uint32Array }
/** The kinds of problem in a stretch of time (all of it when `to` is 0), the most frequent first. */
export function kindsIn(store: LogStore, from: number, to: number, bars: number): KindSeen[] {
  const a = to ? from : store.from, b = to || store.to, span = b - a + 1;
  const seen: (KindSeen | undefined)[] = new Array(store.kinds.length);
  for (let id = store.first; id < store.next; id++) {
    const kind = store.kind(id);
    if (kind < 0) continue;
    const t = store.time(id);
    if (to && (t < from || t > to)) continue;
    let s = seen[kind];
    if (!s) { s = { kind, count: 0, first: id, last: id, when: new Uint32Array(bars) }; seen[kind] = s; }
    s.count++; s.last = id;
    if (t && span > 1) { const i = Math.min(bars - 1, Math.max(0, Math.floor(((t - a) / span) * bars))); s.when[i] = (s.when[i] ?? 0) + 1; }
  }
  return seen.filter((s): s is KindSeen => !!s).sort((x, y) => y.count - x.count || x.first - y.first);
}
