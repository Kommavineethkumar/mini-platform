// Comments on a line (Labs, `labsComments`), "Suggest a change": other lines in place of the ones a comment quotes. What may be
// sent, and whether it can go into this copy: only where the quoted lines stand here word for word, since each person has a copy
// of their own. Lines in, an answer out: no view, no SDK. docs/design/editor-line-comments.md.
import { diffLines, type LineRow } from "../diff";
import { type Anchor, near } from "./anchor";

export const MAX_SUGGEST_LINES = 200;
export const MAX_SUGGEST_BYTES = 8 * 1024;
/** What a comment with nothing but a suggestion says, so an Editor that knows no suggestions still shows words. */
export const ONLY_SUGGESTED = "Suggested a change";
/** The largest comment that is sent, under the 32 KB an entry may have. */
export const MAX_ENTRY_BYTES = 31 * 1024;

const bytes = (s: string): number => new TextEncoder().encode(s).length;
export const fitsEntry = (value: unknown): boolean => bytes(JSON.stringify(value)) <= MAX_ENTRY_BYTES;

// The letters `drawn` leaves out (model.ts): they show nothing or turn text round, so what is read is not what would be written.
const HIDDEN = /(?![\t\n])[\p{Cc}\p{Zl}\p{Zp}\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu;
const hidden = (s: string): string => (s.match(HIDDEN) ?? []).join("");
/** Whether it holds letters that do not show, other than those already in the lines it is for. */
export const hides = (suggest: string, quote: string): boolean => { const h = hidden(suggest); return h !== "" && h !== hidden(quote); };
/** The lines as typed or pasted, with one kind of line break and nothing in them that does not show. */
export const cleaned = (text: string, quote: string): string => { const t = text.replace(/\r\n?/g, "\n"); return hides(t, quote) ? t.replace(HIDDEN, "") : t; };

export const linesOf = (text: string): string[] => (text === "" ? [] : text.split("\n"));
const tooLong = (suggest: string): boolean => linesOf(suggest).length > MAX_SUGGEST_LINES || bytes(suggest) > MAX_SUGGEST_BYTES;

/** Whether a value from a teammate is a suggestion for these quoted lines. An empty one takes the lines out. */
export const isSuggestion = (x: unknown, of: Pick<Anchor, "quote" | "cut">): x is string =>
  typeof x === "string" && x.length <= MAX_SUGGEST_BYTES && !x.includes("\r") && !of.cut && x !== of.quote && !tooLong(x);

/** What to say about a suggestion being written, and whether it stops the comment from being sent. */
export function noteOn(suggest: string, of: Pick<Anchor, "quote" | "cut">): { words: string; stops: boolean } | null {
  if (of.cut) return { words: "These lines are too long now to suggest a change to. Choose fewer, or remove the suggestion.", stops: true };
  if (tooLong(suggest)) return { words: `This is too long. A suggestion can have ${MAX_SUGGEST_LINES} lines, or about 8,000 letters.`, stops: true };
  if (suggest === of.quote) return { words: "Nothing is changed yet, so no suggestion is sent.", stops: false };
  if (suggest === "") return { words: "Whoever applies this deletes the lines.", stops: false };
  return null;
}
/** What is sent of it: nothing while it says what the lines already say. */
export const toSend = (suggest: string | null, quote: string): string | undefined => (suggest === null || suggest === quote ? undefined : suggest);

// ---------------------------------------------------------------- into this copy

const indentOf = (line: string): string => /^[ \t]*/.exec(line)?.[0] ?? "";
/** Turns a line as it is indented in the quote into one as it is indented here; null where that is not sure. */
type Shift = (line: string) => string | null;

/** How lines that say the same as `from` are indented in `now`; null when they say something else, or no one rule turns one into the other. */
function shiftOf(from: readonly string[], now: readonly string[]): Shift | null {
  if (from.length !== now.length || from.some((l, i) => l.trim() !== now[i]?.trim())) return null;
  const pairs = from.flatMap((l, i): [string, string][] => (l.trim() ? [[indentOf(l), indentOf(now[i] ?? "")]] : []));
  if (pairs.every(([a, b]) => a === b)) return (line) => line;
  const known = new Map<string, string>();
  for (const [a, b] of pairs) { if ((known.get(a) ?? b) !== b) return null; known.set(a, b); }
  const [a0, b0] = pairs[0] ?? ["", ""];
  const more = b0.endsWith(a0) ? b0.slice(0, b0.length - a0.length) : null, less = a0.endsWith(b0) ? a0.slice(0, a0.length - b0.length) : null;
  const deeper = more !== null && pairs.every(([a, b]) => b === more + a), shallower = less !== null && pairs.every(([a, b]) => a === less + b);
  return (line) => {
    if (!line.trim()) return "";
    const own = indentOf(line), as = known.get(own);
    if (as !== undefined) return as + line.slice(own.length);
    return deeper ? more + line : shallower && own.startsWith(less) ? line.slice(less.length) : null;
  };
}
const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((l, i) => l === b[i]);
const shifted = (lines: readonly string[], shift: Shift): string[] | null => {
  const out: string[] = [];
  for (const l of lines) { const s = shift(l); if (s === null) return null; out.push(s); }
  return out;
};

/** Why a suggestion cannot go into this copy: its lines are not here, say something else, are indented in a way it cannot follow, or have the change already; it hides letters; or the file is only read. */
export type Why = "missing" | "changed" | "indent" | "there" | "hidden" | "reading";
export type Fit = { can: true; before: string[]; after: string[] } | { can: false; why: Why };
/** The text in front: how many lines, and each from 1. */
export interface Lines { count: number; at(n: number): string }

/** Whether the lines of `after` already stand around the quoted ones here, where the comment did not have them: applied, and opened again. */
function stands(doc: Lines, line: number, before: readonly string[], after: readonly string[], a: Anchor): boolean {
  for (let k = 0; k + before.length <= after.length; k++) {
    if (!before.every((l, i) => after[k + i] === l) || line - k < 1 || !after.every((l, i) => line - k + i <= doc.count && doc.at(line - k + i) === l)) continue;
    const said = (lines: readonly string[]) => lines.map(near).filter(Boolean);
    const up = said(after.slice(0, k)).reverse(), down = said(after.slice(k + before.length));
    const had = up.slice(0, a.above.length || 1).every((l, i) => a.above[i] === l) && down.slice(0, a.below.length || 1).every((l, i) => a.below[i] === l);
    if (!had) return true;
  }
  return false;
}

/** Whether `suggest` can take the place of the lines at `place` (null: not found here), and what would then stand there. */
export function fitOf(doc: Lines, place: { line: number; to: number } | null, a: Anchor, suggest: string, reading = false): Fit {
  if (!place) return { can: false, why: "missing" };
  const before: string[] = [];
  for (let n = place.line; n <= Math.min(place.to, doc.count) && before.length <= MAX_SUGGEST_LINES; n++) before.push(doc.at(n));
  const want = linesOf(suggest), quoted = linesOf(a.quote), shift = shiftOf(quoted, before);
  if (same(want, before)) return { can: false, why: "there" };
  if (!shift) return { can: false, why: want.length && shiftOf(want, before) ? "there" : "changed" };
  // Where the indent is all it changes, another indent here says nothing sure about what was meant.
  const after = !same(quoted, before) && shiftOf(quoted, want) ? null : shifted(want, shift);
  if (!after) return { can: false, why: "indent" };
  if (stands(doc, place.line, before, after, a)) return { can: false, why: "there" };
  if (hides(suggest, a.quote)) return { can: false, why: "hidden" };
  return reading ? { can: false, why: "reading" } : { can: true, before, after };
}

/** Said in place of the button. */
export const WHY: Record<Why, string> = {
  missing: "These lines are not in your copy, so it can't be applied here.",
  changed: "Your copy says something else on these lines, so it can't be applied here.",
  indent: "Your lines are indented differently, so it can't be applied here.",
  there: "Your copy already has this change.",
  hidden: "It has letters that don't show, so it can't be applied here.",
  reading: "This file can only be read here, so it can't be applied.",
};

/** The replacement for the lines at `from` to `to` (places in the text of `length`), which for no lines at all takes a line break with them. */
export function changeFor(from: number, to: number, length: number, after: readonly string[]): { from: number; to: number; insert: string } {
  if (after.length) return { from, to, insert: after.join("\n") };
  return to < length ? { from, to: to + 1, insert: "" } : { from: Math.max(0, from - 1), to, insert: "" };
}

/** The lines before and after, for the small comparison. */
export const rowsOf = (before: readonly string[], after: readonly string[]): LineRow[] =>
  (after.length ? diffLines(before.join("\n"), after.join("\n")) : before.map((text, i) => ({ kind: "del" as const, a: i + 1, text })));
