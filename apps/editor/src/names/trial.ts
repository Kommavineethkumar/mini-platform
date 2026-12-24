// A new name tried out before it is given: the program's own copies of the files are changed, never the disk, and it is asked
// what is wrong then that was not before, and whether every place still means the same thing. Its copies are put back whatever
// happens, and also when this is stopped halfway.
import type { Exact } from "../code/engine";
import type { Diagnostic, Place, Pos } from "../code/types";
import { plainWords, spoken } from "../code/words";
import { applyEdits, type Match, plainBreaks } from "../replace/model";

export interface TryFile { path: string; text: string; matches: readonly Match[] }
export interface Found { path: string; line: number; col: number; words: string }
export interface Report {
  /** Mistakes there would be then and are not now. */
  errors: Found[];
  /** Places where the new name would be taken for something else, or something else for it. */
  mixed: Found[];
  /** Not all could be asked: too many files, or no answer in time. */
  part: boolean;
}
/** Trying out more files than this takes longer than a person waits. */
export const MAX_TRIED = 40;
const MAX_MS = 30_000;

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The mistakes of `now` that `before` did not have, whichever of the two names their words use. */
export function newOnes(before: readonly Diagnostic[], now: readonly Diagnostic[], old: string, next: string): Diagnostic[] {
  const names = new RegExp(`(?<![\\p{L}\\p{N}_$])(?:${esc(old)}|${esc(next)})(?![\\p{L}\\p{N}_$])`, "gu"), key = (d: Diagnostic) => `${d.code ?? ""} ${d.message.replace(names, "\0")}`;
  const had = new Map<string, number>();
  for (const d of before) if (d.severity === "error") had.set(key(d), (had.get(key(d)) ?? 0) + 1);
  return now.filter((d) => {
    if (d.severity !== "error") return false;
    const k = key(d), n = had.get(k) ?? 0;
    if (n) had.set(k, n - 1);
    return !n;
  });
}

const keyOf = (path: string | null, line: number, col: number): string => `${path}:${line}:${col}`;
/** Where the new name stands once `matches` are made, for a place that named the old one; null for a place that is left as it is. */
export function movedTo(place: Place, matches: readonly Match[], next: string): Pos {
  const { from, to } = place.range, line = matches.filter((m) => m.line === from.line + 1).sort((a, b) => a.from - b.from || a.to - b.to);
  let by = 0;
  for (const m of line) {
    const words = m.next ?? next, touches = m.from === m.to ? m.from === from.col || m.from === to.col : m.from === from.col;
    if (touches) return { line: from.line, col: m.from + by + Math.max(0, words.indexOf(next)) };
    if (m.from >= from.col) break;
    by += words.length - (m.to - m.from);
  }
  return { line: from.line, col: from.col + by };
}

/**
 * `whole`: every place the program named is to be changed, so what the name means can be compared too.
 * `openText`: the text of a file that is open in a tab, which is what the program gets back.
 */
export async function tryOut(x: Exact, all: readonly TryFile[], names: { old: string; next: string }, whole: boolean, openText: (path: string) => string | undefined, signal: AbortSignal): Promise<Report | null> {
  const files = all.filter((f) => x.lang(f.path) !== null), first = files.find((f) => f.path === x.path) ?? files[0], start = first?.matches[0];
  if (!first || !start || files.length > MAX_TRIED || signal.aborted) return null;
  const { client } = x, { old, next } = names, opened: string[] = [], letGo = x.hold();
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), MAX_MS), off = () => stop.abort();
  signal.addEventListener("abort", off);
  const o = { signal: stop.signal };
  const mistakes = async (): Promise<Map<string, Diagnostic[]> | null> => {
    const out = new Map<string, Diagnostic[]>();
    for (const f of files) { const got = await client.mistakes(f.path, o); if (!got || stop.signal.aborted) return null; out.set(f.path, got); }
    return out;
  };
  const anchor: Place = { path: first.path, abs: "", range: { from: { line: start.line - 1, col: start.from }, to: { line: start.line - 1, col: start.to } } };
  try {
    for (const f of files) if (!client.isOpen(f.path)) { client.open(f.path, x.lang(f.path) ?? "", plainBreaks(f.text)); opened.push(f.path); }
    const wasUsed = whole ? await client.references(first.path, anchor.range.from, o).catch(() => []) : [], before = await mistakes();
    if (stop.signal.aborted) return null;
    for (const f of files) client.change(f.path, applyEdits(plainBreaks(f.text), f.matches, next));
    const after = await mistakes(), isUsed = wasUsed.length ? await client.references(first.path, movedTo(anchor, first.matches, next), o).catch(() => null) : null;
    if (stop.signal.aborted) return null;
    const errors = before && after ? files.flatMap((f) => newOnes(before.get(f.path) ?? [], after.get(f.path) ?? [], old, next).map((d): Found => {
      const words = spoken(plainWords(x.server, d.code, d.message) ?? d.message.split("\n")[0] ?? "");
      return { path: f.path, line: d.range.from.line + 1, col: d.range.from.col + 1, words };
    })) : [];
    const mixed: Found[] = [], byPath = new Map(files.map((f) => [f.path, f.matches]));
    if (isUsed) {
      const want = new Map(wasUsed.map((p) => { const to = movedTo(p, byPath.get(p.path ?? "") ?? [], next); return [keyOf(p.path ?? p.abs, to.line, to.col), { path: p.path, line: to.line, col: to.col }]; }));
      const got = new Map(isUsed.map((p) => [keyOf(p.path ?? p.abs, p.range.from.line, p.range.from.col), { path: p.path, line: p.range.from.line, col: p.range.from.col }]));
      for (const [k, p] of want) if (!got.has(k) && p.path !== null) mixed.push({ path: p.path, line: p.line + 1, col: p.col + 1, words: `“${next}” would mean something else here.` });
      for (const [k, p] of got) if (!want.has(k) && p.path !== null) mixed.push({ path: p.path, line: p.line + 1, col: p.col + 1, words: `This is another “${next}”, and would be taken for this one.` });
    }
    // One place is said once, as the mistake it makes.
    const wrong = new Set(errors.map((e) => `${e.path}:${e.line}`));
    return before && after || isUsed ? { errors, mixed: mixed.filter((m) => !wrong.has(`${m.path}:${m.line}`)), part: !(before && after) } : null;
  } catch { return null; } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", off);
    for (const f of files) {
      client.change(f.path, openText(f.path) ?? plainBreaks(f.text));
      if (opened.includes(f.path) && !x.owns(f.path)) client.close(f.path);
    }
    letGo();
  }
}
