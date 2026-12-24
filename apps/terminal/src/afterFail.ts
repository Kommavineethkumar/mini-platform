// Labs: What to do after a command fails. The rules behind the line at the foot of a pane (afterFailBar.tsx): which failures are
// worth it, how a run compares with the ones before it, and the words. Pure: no DOM, no SDK. Loaded when a command first ends with
// the lab on, together with the reader of errors.
import { took } from "./cmdStatus";
import { countWords, flat, worthReading, type FileProblems, type Found, type Problem } from "./problems";

// ------------------------------------------------------------------ which commands

/** Commands that end with 1 to say "no" or "not found": nothing failed. (grep, diff and the like are `worthReading`'s.) */
const SAYS_NO = new Set(["cmp", "pgrep", "pidof", "which", "type", "hash", "whence", "command", "test", "[", "[[", "((", "expr", "let", "read", "false", "exit", "fg"]);
/** A pipe, and not the second half of `||`. */
const PIPE = /(?<!\|)\|&?(?!\|)/;
/** The shell answers a name it does not know this fast; a script that missed one took longer. */
const UNKNOWN_NAME_MS = 1000;

/** Whether a finished command gets the line at all: it failed by itself, and failing says something. */
export function worthABar(command: string | null, exit: number | null, ms: number): boolean {
  // The exit code of a pipeline is its last command's.
  const last = command === null ? null : (command.split(PIPE).at(-1) ?? "").trim();
  if (!worthReading(last, exit)) return false;
  if (exit === 127 && ms < UNKNOWN_NAME_MS) return false;
  return last === null || !SAYS_NO.has(last.split(/\s+/)[0] ?? "");
}

/** Whether what a command printed may be a test run's result: any but the ones that only show text. */
export const mayTest = (command: string | null): boolean => worthReading(command === null ? null : command.split(PIPE)[0] ?? "", 1);

// ------------------------------------------------------------------ the same command again

/** A command that failed and has not passed since. */
export interface Run { tries: number; /** The most errors any of its runs named. */ most: number | null }
/** By command and folder, the newest last. */
export type Runs = Map<string, Run>;
const RUNS_MAX = 20;

/** `key`: the command and its folder, null when the command is not known. `errors`: how many it named, null when that is not known. */
export interface Outcome { key: string | null; exit: number | null; errors: number | null }
export interface Left { now: number; of: number }
export type Said = { kind: "failed"; left: Left | null } | { kind: "fixed"; tries: number };

/** What to say about a command that just ended, and remember of it. Null: nothing. A stopped run (130, 143, no code) is not a try. */
export function afterCommand(runs: Runs, o: Outcome): Said | null {
  if (o.exit === null || o.exit === 130 || o.exit === 143) return null;
  const was = o.key === null ? undefined : runs.get(o.key);
  if (o.exit === 0) {
    if (!was || o.key === null) return null;
    runs.delete(o.key);
    return { kind: "fixed", tries: was.tries + 1 };
  }
  const most = was?.most ?? null, now = o.errors || null;
  if (o.key !== null) {
    runs.delete(o.key); // back in as the newest
    runs.set(o.key, { tries: (was?.tries ?? 0) + 1, most: now === null ? most : Math.max(now, most ?? 0) });
    for (const old of runs.keys()) { if (runs.size <= RUNS_MAX) break; runs.delete(old); }
  }
  return { kind: "failed", left: now !== null && most !== null && now < most ? { now, of: most } : null };
}

// ------------------------------------------------------------------ the errors

type Place = { file: FileProblems; problem: Problem };
/** What the count counts: the errors, or the warnings when there are only those. */
const counted = (f: Found): Place[] => { const all = flat(f); return f.errors ? all.filter((x) => x.problem.kind === "error") : all; };

/** The one to open after `at` (-1: none was opened yet), round to the first again. */
export function nextProblem(f: Found, at: number): (Place & { at: number; of: number }) | null {
  const all = counted(f), i = at + 1 < all.length ? at + 1 : 0, it = all[i];
  return it ? { ...it, at: i, of: all.length } : null;
}

// ------------------------------------------------------------------ words

/** "Failed after 12s". */
export function endedWords(ms: number): string {
  const t = took(ms);
  return t.startsWith("under") ? `Failed in ${t}` : `Failed after ${t}`;
}

/** "3 errors", "2 of 5 errors left", or null when the output named none. */
export const errorWords = (f: Found, left: Left | null): string | null => (!f.total ? null : left ? `${left.now} of ${left.of} errors left` : countWords(f));

export const fixedWords = (tries: number): string => `Fixed: passed after ${tries} tries`;

export { findProblems } from "./problems";
