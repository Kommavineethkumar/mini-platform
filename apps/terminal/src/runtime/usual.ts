// Labs: How long a command usually takes, and what to say of the time that is left. Pure: no DOM, no SDK.
//
// What is kept never says what was run: a command and its folder are only a salted hash beside whole seconds. A time counts when
// the run ended well and was the command's own (useRunTime.tsx leaves out the ones a person typed into or that took the screen).
// The words claim no more than that: nothing before the second run, and a range instead of a countdown when the runs differ a lot.
import { sha256Hex } from "@mini/sdk/sha256";

export const USUAL_KEY = "runtime/usual/v1";
export const RUNS_KEPT = 8;
export const COMMANDS_KEPT = 300;
/** Shorter runs are not worth a place. */
export const LEARN_FROM_MS = 5_000;
/** Below this the answer is there before the words are read. */
export const SAY_FROM_MS = 20_000;
/** The longest run over this many times the shortest: there is no one usual time. */
const WILD = 3;

/** `runs`: newest command first, each with its last times in seconds, oldest first. */
export interface Book { salt: string; runs: { key: string; secs: number[] }[] }

export function readBook(raw: unknown, freshSalt: () => string): Book {
  const o = raw && typeof raw === "object" ? raw as { salt?: unknown; runs?: unknown } : {};
  // Without its salt the hashes match nothing, so they go too.
  if (typeof o.salt !== "string" || !o.salt || !Array.isArray(o.runs)) return { salt: freshSalt(), runs: [] };
  const runs = o.runs.flatMap((r: unknown) => {
    const { key, secs } = (r && typeof r === "object" ? r : {}) as { key?: unknown; secs?: unknown };
    if (typeof key !== "string" || !Array.isArray(secs)) return [];
    const good = secs.filter((s): s is number => typeof s === "number" && Number.isFinite(s) && s > 0).slice(-RUNS_KEPT);
    return good.length ? [{ key, secs: good }] : [];
  });
  return { salt: o.salt, runs: runs.slice(0, COMMANDS_KEPT) };
}

export const keyOf = (salt: string, command: string, cwd: string): string => sha256Hex(`${salt}\0${cwd}\0${command}`).slice(0, 24);

export function withRun(book: Book, key: string, ms: number): Book {
  if (!(ms >= LEARN_FROM_MS)) return book;
  const secs = [...(book.runs.find((r) => r.key === key)?.secs ?? []), Math.round(ms / 1000)].slice(-RUNS_KEPT);
  return { salt: book.salt, runs: [{ key, secs }, ...book.runs.filter((r) => r.key !== key)].slice(0, COMMANDS_KEPT) };
}

export interface Usual { /** The middle one of the times. */ ms: number; low: number; high: number; runs: number; /** They differ too much for one usual time. */ varies: boolean }

export function usualOf(book: Book, key: string): Usual | null {
  const secs = [...(book.runs.find((r) => r.key === key)?.secs ?? [])].sort((a, b) => a - b);
  const low = secs[0], high = secs[secs.length - 1], half = secs.length >> 1;
  if (secs.length < 2 || low === undefined || high === undefined) return null;
  const mid = secs.length % 2 ? secs[half] ?? low : ((secs[half - 1] ?? low) + (secs[half] ?? low)) / 2;
  return { ms: mid * 1000, low: low * 1000, high: high * 1000, runs: secs.length, varies: high > low * WILD };
}

// ------------------------------------------------------------------ words

const MIN = 60_000;

/** "4 min 10 s", "40 s", "1 h 5 min". */
export function exactly(ms: number): string {
  const s = Math.round(ms / 1000), m = Math.floor(s / 60), h = Math.floor(m / 60);
  if (h) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
  return m ? (s % 60 ? `${m} min ${s % 60} s` : `${m} min`) : `${s} s`;
}

/** Rounded as a person would say it: to 10 seconds under a minute, to a minute, and from 100 minutes on to 10 minutes. */
function roughly(ms: number): { n: string; unit: string } {
  const tens = Math.max(10, Math.round(ms / 10_000) * 10);
  if (tens < 60) return { n: String(tens), unit: "s" };
  const m = Math.max(1, Math.round(ms / MIN));
  if (m < 100) return { n: String(m), unit: "min" };
  const r = Math.round(m / 10) * 10, h = Math.floor(r / 60);
  return r % 60 ? { n: `${h} h ${r % 60}`, unit: "min" } : { n: String(h), unit: "h" };
}

/** "2 to 9 min", "40 s to 3 min". */
export function between(low: number, high: number): string {
  const a = roughly(low), b = roughly(high);
  return a.unit === b.unit && !/\s/.test(a.n + b.n) ? `${a.n} to ${b.n} ${b.unit}` : `${a.n} ${a.unit} to ${b.n} ${b.unit}`;
}

/** Nothing to say about a command that is over so soon. */
export const worthSaying = (u: Usual | null): u is Usual => !!u && (u.varies ? u.high : u.ms) >= SAY_FROM_MS;

/** What is left, for the status pill. `part`: how much of the usual time has gone by, 0 to 1, or null when there is no one usual time. */
export function leftWords(elapsed: number, u: Usual): { words: string; part: number | null } {
  if (u.varies) return { words: elapsed > u.high ? "longer than usual" : `usually ${between(u.low, u.high)}`, part: null };
  const left = u.ms - elapsed;
  if (left < 0) return { words: "longer than usual", part: 1 };
  const { n, unit } = roughly(left);
  return { words: left < 10_000 ? "less than 10 s left" : `about ${n} ${unit} left`, part: Math.max(0, elapsed / u.ms) };
}

/** "Usually takes 4 min 10 s, from its last 5 runs". */
export const usualWords = (u: Usual): string => `Usually takes ${u.varies ? between(u.low, u.high) : exactly(u.ms)}, from its last ${u.runs} runs`;

/** Said of a run that ended clearly sooner or later than usual (a quarter, and 10 seconds); "" for any other. */
export function paceWords(took: number, u: Usual): string {
  const off = took - u.ms;
  if (u.varies || Math.abs(off) < Math.max(10_000, u.ms / 4)) return "";
  return `${off < 0 ? "Faster" : "Slower"} than usual, which is ${exactly(u.ms)}`;
}
