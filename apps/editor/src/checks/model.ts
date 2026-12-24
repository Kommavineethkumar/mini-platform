// "Check as I write" (Labs, `labsCheck`): findings turned into places in a text, which of them say the same thing, and how often a
// checker may run. Plain data in and out: no view, no SDK, no clock.
import type { Change, Problem } from "../problems/list";
import { linesMoved, partOf } from "../run/model";
import type { Finding, Patch, Unit } from "./read";
import { CHECK_NAME, CHECK_ORDER, type CheckId } from "./tools";

// ------------------------------------------------------------------ places

/** A text by its lines, as the editor's `Text` hands them out. */
export interface Lines { readonly lines: number; readonly length: number; line(n: number): { from: number; to: number; text: string } }

/** Column `col` (from 1) of a line, counted in letters or bytes, as a place in it. */
export function unitsIn(text: string, col: number, unit: Unit): number {
  const n = col - 1;
  if (unit === "utf16" || n <= 0) return Math.max(0, Math.min(n, text.length));
  let i = 0, seen = 0;
  while (i < text.length && seen < n) {
    const c = text.codePointAt(i) ?? 0;
    seen += unit === "letters" ? 1 : c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
    i += c > 0xffff ? 2 : 1;
  }
  return i;
}

/** Where line `n` of the text that was checked stands now; null when that line reads otherwise since, or is gone. */
export type Moved = (n: number) => number | null;
export function movedLines(was: Lines, wasLines: () => string[], now: Lines, nowLines: () => string[]): Moved {
  if (was === now) return (n) => (n >= 1 && n <= now.lines ? n : null);
  let move: ((n: number) => number | null) | undefined;
  return (n) => {
    if (n < 1 || n > was.lines) return null;
    move ??= linesMoved(wasLines(), nowLines());
    const to = move(n);
    return to !== null && to <= now.lines && now.line(to).text === was.line(n).text ? to : null;
  };
}

/** A repair in the text as it is now, or null when anything it touches changed since. */
function changesOf(patches: readonly Patch[], unit: Unit, was: Lines, now: Lines, moved: Moved): Change[] | null {
  const out: Change[] = [];
  /** A place; one just past the last line is the end of the text. */
  const at = (line: number, col: number): number | null => {
    if (line === was.lines + 1 && col === 1) return now.length;
    const n = moved(line);
    if (n === null) return null;
    const l = now.line(n);
    return l.from + unitsIn(l.text, col, unit);
  };
  for (const p of patches) {
    const from = at(p.line, p.col), to = at(p.endLine, p.endCol);
    if (from === null || to === null || to < from) return null;
    // The lines in between are still the same ones too.
    const first = moved(p.line), last = p.endLine > was.lines ? now.lines : moved(p.endLine);
    if (first === null || last === null || (p.endLine <= was.lines && last - first !== p.endLine - p.line)) return null;
    for (let l = p.line + 1; l < p.endLine && l <= was.lines; l++) if (moved(l) === null) return null;
    out.push({ from, to, insert: p.insert.replace(/\r\n?/g, "\n") });
  }
  out.sort((a, b) => a.from - b.from || a.to - b.to);
  return out.some((c, i) => i > 0 && c.from < (out[i - 1]?.to ?? 0)) ? null : out;
}

export const fromWords = (f: Pick<Finding, "tool" | "code">): string => (f.code && !/^TS\d/.test(f.code) ? `${CHECK_NAME[f.tool]}: ${f.code}` : CHECK_NAME[f.tool]);

/** A finding as a problem of the text now, or null when its line was written since. Under more than a line, the first one is marked. */
export function placed(f: Finding, was: Lines, now: Lines, moved: Moved, live: boolean): Problem | null {
  // The end of the file, named as the line after the last one.
  const line = Math.min(f.at.line, was.lines), n = moved(line);
  if (n === null) return null;
  const l = now.line(n), end = l.text.length, a = f.at.line > was.lines ? end : unitsIn(l.text, f.at.col, f.unit);
  let from: number, to: number;
  if (!f.at.endLine) ({ from, to } = partOf(l.text, a + 1));
  else { from = a; to = f.at.endLine === f.at.line ? unitsIn(l.text, f.at.endCol, f.unit) : Math.max(a, l.text.trimEnd().length); }
  // Nothing to put a line under (the end of a line, an empty one): the last sign of the line, or the line itself.
  if (to <= from) { if (from >= end && end > 0) from = end - 1; to = Math.min(end, from + 1); }
  const changes = f.fix ? changesOf(f.fix.patches, f.unit, was, now, moved) : null;
  return {
    from: l.from + from, to: Math.max(l.from + to, l.from + from), words: f.words, source: fromWords(f), kind: `${f.tool} ${f.code ?? ""}`,
    ...(f.warning ? { warning: true } : {}), ...(live ? { live: true } : {}), ...(f.syntax ? { syntax: true } : {}),
    ...(changes?.length ? { fix: { label: "Fix this", changes, ...(f.fix?.says ? { says: f.fix.says } : {}) } } : {}),
  };
}

// ------------------------------------------------------------------ the same thing said twice

/** What is wrong, from its words, for the few things that several tools look for. */
const aboutOf = (words: string): "unused" | "unknown" | null =>
  /\b(?:un(?:used|accessed)|never (?:read|used|accessed|reassigned to)|not accessed|declared but|assigned (?:a value )?but|imported but)\b/i.test(words) ? "unused"
    : /\b(?:cannot find (?:name|value)|not defined|undefined(?: name)?|unresolved)\b/i.test(words) ? "unknown" : null;
/** The names a sentence is about: what it puts in quotes. */
const namesOf = (words: string): string[] => [...words.matchAll(/["'`‘“]([^"'`’”\s]+)["'`’”]/g)].map((m) => m[1] ?? "");
/** The words alone: without a rule in brackets behind them, the marks around names, and the stop. */
const bare = (words: string): string => words.replace(/\s*\((?:TS\d+|[A-Z]+\d+|[\w@/-]+)\)\s*$/, "").replace(/["'`‘’“”]/g, "").replace(/[.:]\s*$/, "").replace(/\s+/g, " ").trim().toLowerCase();

export interface Said { words: string; line: number; syntax?: boolean }
/** Whether two findings in one file are one problem: the same words, or the same name unused or unknown, or the text broken at one place. */
export function sameProblem(a: Said, b: Said): boolean {
  if (a.syntax && b.syntax) return Math.abs(a.line - b.line) <= 1;
  if (a.line !== b.line) return false;
  const x = bare(a.words), y = bare(b.words);
  if (x === y) return true;
  const [short, long] = x.length < y.length ? [x, y] : [y, x];
  if (short.length >= 16 && long.startsWith(short)) return true;
  const about = aboutOf(a.words);
  if (!about || about !== aboutOf(b.words)) return false;
  const names = namesOf(b.words);
  return namesOf(a.words).some((n) => names.includes(n));
}

const rank = (f: Finding): number => CHECK_ORDER.indexOf(f.tool);
export interface Item<T> { f: Finding; /** Its line in the text now. */ line: number; value: T }
/** One file's findings from every checker, each problem once. Of two that say the same, the one that can be repaired is kept, else the compiler's. */
export function fold<T>(all: readonly Item<T>[]): Item<T>[] {
  const kept: Item<T>[] = [], at = new Map<number, number[]>();
  for (const x of [...all].sort((a, b) => rank(a.f) - rank(b.f))) {
    const said = (i: Item<T>): Said => ({ words: i.f.words, line: i.line, syntax: i.f.syntax });
    // Only its neighbours are asked: a file can have hundreds.
    const near = (x.f.syntax ? [x.line - 1, x.line, x.line + 1] : [x.line]).flatMap((l) => at.get(l) ?? []);
    const i = near.find((n) => { const k = kept[n]; return k && k.f.tool !== x.f.tool && sameProblem(said(k), said(x)); }), had = i === undefined ? undefined : kept[i];
    if (i === undefined || !had) { at.set(x.line, [...(at.get(x.line) ?? []), kept.length]); kept.push(x); }
    else if (!had.f.fix && x.f.fix) kept[i] = x;
  }
  return kept.sort((a, b) => a.line - b.line || a.f.at.col - b.f.at.col);
}

// ------------------------------------------------------------------ a run's errors beside them

/** The checker a command's error came from, from the command or from how the error is written; null when neither says. */
export function toolOfRun(command: string | null, words: string): CheckId | null {
  if (/\(TS\d+\)$/.test(words)) return "tsc";
  const c = command ?? "";
  return /\beslint\b/.test(c) ? "eslint" : /\bbiome\b/.test(c) ? "biome" : /\bruff\b/.test(c) ? "ruff" : /\bmypy\b/.test(c) ? "mypy" : /\bpyright\b/.test(c) ? "pyright" : /\bcargo\s+(?:check|clippy|build)\b/.test(c) ? "cargo" : /\bgo\s+vet\b/.test(c) ? "go" : /\bshellcheck\b/.test(c) ? "shellcheck" : null;
}

// ------------------------------------------------------------------ how often

/** No more than this many of one file are kept: past it, it is the settings or a package that is missing, not the code. */
export const MOST_OF_FILE = 300;
/** A pause in typing before the text is handed over, and the wait after a save, while several files are often saved together. */
export const PAUSE_MS = 800, SAVED_MS = 350, FIRST_MS = 1_200;
export const LIVE_LIMIT_MS = 20_000, SAVED_LIMIT_MS = 180_000;
/** One that takes longer than this for a text is asked at a save only. */
export const TOO_SLOW_LIVE_MS = 6_000;

/** How long to wait after an edit: longer for one that takes longer, so it is not started for every few words. */
export const pauseFor = (cost: number): number => Math.max(PAUSE_MS, Math.min(5_000, cost * 1.2));
/** The rest after a run before the next one of the same tool starts by itself: as long as it took, up to a minute. */
export const restFor = (cost: number): number => (cost < 1_500 ? 0 : Math.min(60_000, cost));

/** "2 min ago" for the menu. */
export const ago = (ms: number): string => { const m = Math.round(ms / 60_000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`; };
export const countWords = (n: number, more = false): string => (n === 1 && !more ? "1 problem" : `${n}${more ? "+" : ""} problems`);
