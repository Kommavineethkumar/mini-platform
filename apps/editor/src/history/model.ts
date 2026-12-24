// See how a file got here (Labs, `labsHistory`): what a list of commits, a patch and two versions of a text say, as plain data.
// No view, nothing asked and nothing stored. Lines count from 1 throughout.
import type { GitBlame, GitBlameCommit, GitCommitInfo } from "@mini/types";
import { type Change, changesBetween } from "../changes/model";
import type { DiffRow } from "../diff";

/** What every list and card says of a commit. */
export interface CommitLine { sha: string; author: string; at: number; subject: string }
export const shortId = (sha: string): string => sha.slice(0, 8);

// ------------------------------------------------------------------ words

/** The one letter in front of a name. */
export const initialOf = (name: string): string => { const c = /[\p{L}\p{N}]\p{M}*/u.exec(name)?.[0]; return c ? c.toLocaleUpperCase() : "?"; };
export const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
const quiet = (words: string): string => words.charAt(0).toLocaleLowerCase() + words.slice(1);
/** The most of a subject that the end of a line shows. */
const SUBJECT = 120;
/** "Priya, 3 weeks ago: Fix the rota's totals". `ago`: as the rest of Mini says it, "Yesterday" or "3 weeks ago". */
export function lineWords(c: CommitLine | null, ago: string): string {
  if (!c) return "Not committed yet";
  const s = c.subject.trim();
  return `${c.author || "Unknown"}, ${quiet(ago)}${s ? `: ${s.length > SUBJECT ? `${s.slice(0, SUBJECT).trimEnd()}…` : s}` : ""}`;
}

/** The whole date and time, for a tooltip and the card. */
export function exactTime(at: number, locale?: string): string {
  try { return new Date(at).toLocaleString(locale, { dateStyle: "full", timeStyle: "short" }); } catch { return new Date(at).toLocaleString(); }
}
/** The day alone, inside a sentence. */
export function dateWords(at: number, now: number, locale?: string): string {
  const d = new Date(at), sameYear = d.getFullYear() === new Date(now).getFullYear();
  try { return d.toLocaleDateString(locale, { day: "numeric", month: "long", ...(sameYear ? {} : { year: "numeric" }) }); } catch { return d.toLocaleDateString(); }
}
const startOfDay = (at: number): number => { const d = new Date(at); d.setHours(0, 0, 0, 0); return d.getTime(); };
/** The heading over the commits of one day. */
export function dayWords(at: number, now: number, locale?: string): string {
  const days = Math.round((startOfDay(now) - startOfDay(at)) / 86_400_000), d = new Date(at);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  try { return d.toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long", ...(sameYear ? {} : { year: "numeric" }) }); } catch { return d.toLocaleDateString(); }
}
/** The place in the list of each commit that starts another day, in the list's own order. */
export function dayStarts(list: readonly { at: number }[], now: number, locale?: string): Map<number, string> {
  const out = new Map<number, string>();
  let last: number | null = null;
  list.forEach((c, i) => { const day = startOfDay(c.at); if (day !== last) { last = day; out.set(i, dayWords(c.at, now, locale)); } });
  return out;
}

/** A commit's id as a person pastes it: seven or more of its letters, alone or at the end of its address on a site. Null for anything else. */
export function commitIdIn(typed: string): string | null {
  const s = typed.trim();
  return (/^https?:\/\/\S+\/commits?\/([0-9a-f]{7,64})(?:[/?#]\S*)?$/i.exec(s)?.[1] ?? (/^[0-9a-f]{7,64}$/i.test(s) ? s : null))?.toLowerCase() ?? null;
}

// ------------------------------------------------------------------ lists

/** Does the commit fit every word typed: in its first line, its person or its id. */
export function fits(c: CommitLine, typed: string): boolean {
  const words = typed.toLocaleLowerCase().split(/\s+/).filter(Boolean), hay = `${c.subject}\n${c.author}`.toLocaleLowerCase();
  return words.every((w) => hay.includes(w) || (/^[0-9a-f]{4,}$/.test(w) && c.sha.startsWith(w)));
}
/** Lists joined, each commit once, the newest first. A list from git keeps its own order where dates agree. */
export function joined<T extends { sha: string; at: number }>(...lists: readonly (readonly T[])[]): T[] {
  const seen = new Map<string, T>();
  for (const l of lists) for (const c of l) if (!seen.has(c.sha)) seen.set(c.sha, c);
  return [...seen.values()].sort((a, b) => b.at - a.at);
}
export function appended<T extends { sha: string }>(list: readonly T[], more: readonly T[]): T[] {
  const had = new Set(list.map((c) => c.sha));
  return [...list, ...more.filter((c) => !had.has(c.sha))];
}

// ------------------------------------------------------------------ parts of a change

/**
 * One part of a change: `an` lines from `a` of the older text gave way to `bn` lines from `b` of the newer one. A side without
 * lines (`an` or `bn` 0) stands before line `a` or `b`. `row`..`end`: its place in the rows.
 */
export interface Part { a: number; an: number; b: number; bn: number; was: string[]; now: string[]; row: number; end: number }
export function partsOf(rows: readonly DiffRow[]): Part[] {
  const out: Part[] = [];
  let a = 1, b = 1, part: Part | null = null;
  rows.forEach((r, i) => {
    if (r.kind === "gap" || r.kind === "ctx") {
      part = null;
      if (r.kind === "gap") { a = Number.NaN; b = Number.NaN; } else { a = (r.a ?? 0) + 1; b = (r.b ?? 0) + 1; }
      return;
    }
    if (!part) { part = { a, an: 0, b, bn: 0, was: [], now: [], row: i, end: i + 1 }; out.push(part); }
    if (r.kind === "del") { if (!part.an) part.a = r.a ?? part.a; part.an++; part.was.push(r.text); a = (r.a ?? 0) + 1; }
    else { if (!part.bn) part.b = r.b ?? part.b; part.bn++; part.now.push(r.text); b = (r.b ?? 0) + 1; }
    part.end = i + 1;
  });
  // After a stretch that is not in the rows the side without lines is known from the other one only by its neighbours.
  for (const p of out) {
    if (!Number.isNaN(p.a) && !Number.isNaN(p.b)) continue;
    const next = rows[p.end], prev = rows[p.row - 1];
    const near = next && next.kind === "ctx" ? { a: (next.a ?? 1) - p.an, b: (next.b ?? 1) - p.bn } : prev && prev.kind === "ctx" ? { a: (prev.a ?? 0) + 1, b: (prev.b ?? 0) + 1 } : { a: 1, b: 1 };
    if (Number.isNaN(p.a)) p.a = near.a;
    if (Number.isNaN(p.b)) p.b = near.b;
  }
  return out;
}

export interface Span { from: number; to: number }
/** Spans in order, with those that touch made one. */
export function merged(spans: readonly Span[]): Span[] {
  const out: Span[] = [];
  for (const s of [...spans].sort((x, y) => x.from - y.from)) {
    const last = out[out.length - 1];
    if (last && s.from <= last.to + 1) last.to = Math.max(last.to, s.to); else out.push({ ...s });
  }
  return out;
}

/** Where these lines of the newer text were in the older one: a changed part counts with all the lines it replaced. */
export function linesBefore(parts: readonly Part[], lines: readonly Span[]): { spans: Span[]; touched: Part[] } {
  const spans: Span[] = [], touched = new Set<Part>();
  for (const { from, to } of merged(lines)) {
    let at = from, shift = 0;
    for (const p of parts) {
      if (p.b + p.bn <= at) { shift += p.an - p.bn; continue; }
      if (p.b > to) break;
      if (!p.bn) { // lines went from between two of these
        if (p.b > from) { if (p.b > at) spans.push({ from: at + shift, to: p.b - 1 + shift }); touched.add(p); spans.push({ from: p.a, to: p.a + p.an - 1 }); at = Math.max(at, p.b); }
        shift += p.an;
        continue;
      }
      if (p.b > at) spans.push({ from: at + shift, to: p.b - 1 + shift });
      touched.add(p);
      if (p.an) spans.push({ from: p.a, to: p.a + p.an - 1 });
      at = p.b + p.bn;
      shift += p.an - p.bn;
    }
    if (at <= to) spans.push({ from: at + shift, to: to + shift });
  }
  return { spans: merged(spans), touched: [...touched] };
}
/** How much two lines say the same: the words both have, against all their words. 0 to 1. */
function likeness(a: string, b: string): number {
  const words = (s: string) => s.match(/[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? [], x = words(a), y = words(b);
  if (!x.length || !y.length) return 0;
  const left = new Map<string, number>();
  for (const w of x) left.set(w, (left.get(w) ?? 0) + 1);
  let both = 0;
  for (const w of y) { const n = left.get(w) ?? 0; if (n) { both++; left.set(w, n - 1); } }
  return (2 * both) / (x.length + y.length);
}
/** Less than this, and a line is a new one, not the old one changed. */
const ALIKE = 0.4;
/**
 * The line of the older text that line `line` of the newer one came from. In a part with as many lines as before it is the one in
 * its place; else the one that reads most like it. Undefined where it is new.
 */
export function lineBefore(parts: readonly Part[], line: number): { line?: number; part?: Part } {
  let shift = 0;
  for (const p of parts) {
    if (p.b > line) break;
    if (line < p.b + p.bn) {
      const i = line - p.b;
      if (p.an === p.bn) return { line: p.a + i, part: p };
      let best = -1, most = ALIKE;
      p.was.slice(0, 400).forEach((w, k) => { const l = likeness(w, p.now[i] ?? ""); if (l > most) { most = l; best = k; } });
      return best < 0 ? { part: p } : { line: p.a + best, part: p };
    }
    shift += p.an - p.bn;
  }
  return { line: line + shift };
}
export const partsFrom = (changes: readonly Change[], before: readonly string[], now: readonly string[]): Part[] =>
  changes.map((c) => ({ a: c.was, an: c.wasTo - c.was + 1, b: c.now, bn: c.nowTo - c.now + 1, was: before.slice(c.was - 1, c.wasTo), now: now.slice(c.now - 1, c.nowTo), row: 0, end: 0 }));

/** The rows of a change that are about these parts, with a few lines around each. */
export function rowsAbout(rows: readonly DiffRow[], parts: readonly Part[], around = 3): DiffRow[] {
  const keep = new Uint8Array(rows.length);
  for (const p of parts) for (let i = Math.max(0, p.row - around); i < Math.min(rows.length, p.end + around); i++) keep[i] = 1;
  const out: DiffRow[] = [];
  let left = 0;
  rows.forEach((r, i) => {
    if (keep[i] && r.kind !== "gap") { if (left) out.push({ kind: "gap", count: left }); left = 0; out.push(r); return; }
    // Other changes of the same commit are left out with their lines; only what the newer text has is counted.
    left += r.kind === "gap" ? r.count : r.kind === "del" ? 0 : 1;
  });
  if (left) out.push({ kind: "gap", count: left });
  return out;
}

/** The line of `now` that line `line` of `then` is, or is nearest to. */
export function lineToday(then: readonly string[], now: readonly string[], line: number): number {
  let shift = 0;
  for (const c of changesBetween(then, now)) {
    if (c.was > line) break;
    if (line <= c.wasTo) return Math.max(1, Math.min(now.length, c.now));
    shift += (c.nowTo - c.now) - (c.wasTo - c.was);
  }
  return Math.max(1, Math.min(now.length, line + shift));
}

// ------------------------------------------------------------------ bringing lines back

/** Without the white space all of them begin with. */
export function dedented(lines: readonly string[]): string[] {
  const most = Math.min(...lines.filter((l) => l.trim()).map((l) => /^[ \t]*/.exec(l)?.[0].length ?? 0));
  return Number.isFinite(most) ? lines.map((l) => l.slice(Math.min(most, l.length))) : [...lines];
}
/** Put `text` in the place of lines `from` to `to` of the text as it is now; `to` before `from`: between two lines. */
export interface Swap { from: number; to: number; text: string[] }
/**
 * The lines a commit took out or replaced, put back into the text as it is now. `then`: the file just before that commit;
 * `part.now`: what it put in their place. They go between the nearest lines around them that still stand, and only what took their
 * place gives way: what somebody wrote there since stays. Where it can't be told for sure, nothing is guessed.
 */
export function broughtBack(then: readonly string[], now: readonly string[], part: Pick<Part, "a" | "an" | "now">): Swap | "there" | "unsure" {
  const first = part.a, last = part.a + part.an - 1;
  // The nearest lines above and below that are in both, as [line then, line now].
  let above: [number, number] = [0, 0], below: [number, number] = [then.length + 1, now.length + 1], shift = 0, from = 1;
  const alike = (a: number, b: number) => { // lines a to b of `then` are in both
    if (a > b) return;
    if (a < first) { const l = Math.min(b, first - 1); above = [l, l + shift]; }
    if (b > last && below[0] > then.length) { const l = Math.max(a, last + 1); below = [l, l + shift]; }
  };
  for (const c of changesBetween(then, now)) { alike(from, c.was - 1); from = c.wasTo + 1; shift += (c.nowTo - c.now) - (c.wasTo - c.was); }
  alike(from, then.length);
  const text = then.slice(first - 1, last), pre = then.slice(above[0], first - 1), post = then.slice(last, below[0] - 1), here = now.slice(above[1], below[1] - 1);
  const same = (x: readonly string[], y: readonly string[]) => x.length === y.length && x.every((l, i) => l === y[i]);
  if (here.length < pre.length + post.length || !same(here.slice(0, pre.length), pre) || !same(here.slice(here.length - post.length), post)) return "unsure";
  const middle = here.slice(pre.length, here.length - post.length), at = above[1] + pre.length + 1, n = part.now.length;
  if (same(middle, text)) return "there";
  if (!n) return { from: at, to: at - 1, text };
  // Changed again since, line for line: it is still the same place.
  if (middle.length === n) return { from: at, to: at + n - 1, text };
  for (let i = 0; i + n <= middle.length; i++) if (same(middle.slice(i, i + n), part.now)) return { from: at + i, to: at + i + n - 1, text };
  return "unsure";
}

// ------------------------------------------------------------------ who last changed what

export const blameCommit = (b: Pick<GitBlame, "commits">, sha: string): GitBlameCommit | undefined => b.commits.find((c) => c.sha === sha);
/** Whether the answer is about a text of this many lines. A text that ends with a line break has one more, empty line that git does not count. */
export function covers(b: GitBlame, lines: number, lastIsEmpty: boolean): boolean {
  const last = b.ranges[b.ranges.length - 1], n = last ? last.start + last.count - 1 : 0;
  return b.truncated || n === lines || (lastIsEmpty && n === lines - 1);
}

// ------------------------------------------------------------------ a commit in words

export const FILE_WORD: Record<GitCommitInfo["files"][number]["status"], string> = { added: "new", modified: "changed", deleted: "deleted", renamed: "renamed", copied: "copied", type: "changed kind" };
/** Who made it, where that is another person than who wrote it. */
export const committedBy = (c: Pick<GitCommitInfo, "author" | "email" | "committer" | "committerEmail">): string | null =>
  c.committer && c.committer !== c.author && c.committerEmail !== c.email && !/^(?:noreply@github\.com)$/i.test(c.committerEmail) ? c.committer : null;

/** Two texts side by side as the rows of the Diff view, with a few lines around each part and the rest counted. Good for very long files. */
export function compareRows(a: readonly string[], b: readonly string[], around = 3): DiffRow[] {
  const out: DiffRow[] = [], changes = changesBetween(a, b);
  if (!changes.length) return out;
  let i = 1, j = 1; // the next line of each side
  const same = (upTo: number, first: boolean, last: boolean) => {
    const n = upTo - j, head = first ? 0 : Math.min(n, around), tail = last ? 0 : Math.min(n - head, around), gap = n - head - tail;
    const ctx = (count: number) => { for (let k = 0; k < count; k++) out.push({ kind: "ctx", a: i++, b: j, text: b[j++ - 1] ?? "" }); };
    ctx(head);
    if (gap > 0) { out.push({ kind: "gap", count: gap }); i += gap; j += gap; }
    ctx(tail);
  };
  changes.forEach((c, k) => {
    same(c.now, k === 0, false);
    while (i <= c.wasTo) out.push({ kind: "del", a: i, text: a[i++ - 1] ?? "" });
    while (j <= c.nowTo) out.push({ kind: "add", b: j, text: b[j++ - 1] ?? "" });
  });
  // The empty line after the last line break is no line of the file.
  same(b.length + (b[b.length - 1] === "" && j < b.length ? 0 : 1), false, true);
  return out;
}
