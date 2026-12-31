// "Move and split parts of a note" (labs): folding in Preview. Which headings hold something, what a folded one hides, and
// which are folded in each note, as kept on this device. A heading is known by its words, so the text can change around it.
import { folded } from "../accents";
import { extractActionItemLines, wordCount } from "../core";
import { levelsOf } from "./model";

export interface Fold {
  /** The heading's line, and the first line after what is under it. */
  line: number; end: number;
  key: string; title: string;
  /** What is under it, as offsets in the note's text. */
  from: number; to: number;
}

/** What the preview (markdown.tsx) asks of a heading's line, and the press on its mark. */
export interface FoldView {
  at: (line: number) => { title: string; end: number; folded: boolean; holds: string } | undefined;
  toggle: (line: number) => void;
}

const LONGEST = 120;

/** Each heading with something under it. The note's own title holds the whole note, so it does not fold. */
export function foldsOf(text: string): Fold[] {
  const { heads, alone } = levelsOf(text), lines = text.split("\n").length, seen = new Map<string, number>(), out: Fold[] = [];
  // The next heading of its level or above, read from the end: each waits only for the ones it is under.
  const next: number[] = [], wait: number[] = [];
  for (let i = heads.length - 1; i >= 0; i--) {
    while (wait.length && (heads[wait[wait.length - 1] ?? 0]?.level ?? 0) > (heads[i]?.level ?? 0)) wait.pop();
    next[i] = wait[wait.length - 1] ?? -1;
    wait.push(i);
  }
  heads.forEach((h, i) => {
    const name = h.title.slice(0, LONGEST), nth = (seen.get(name) ?? 0) + 1;
    seen.set(name, nth);
    if (alone && i === 0) return;
    const after = heads[next[i] ?? -1], nl = text.indexOf("\n", h.at), from = nl < 0 ? text.length : nl + 1, to = after?.at ?? text.length;
    if (text.slice(from, to).trim()) out.push({ line: h.line, end: after?.line ?? lines, key: nth > 1 ? `${name}#${nth}` : name, title: h.title, from, to });
  });
  return out;
}

/** "240 words, 2 open to-dos": what a folded heading hides. */
export function holdsWords(text: string, fold: Fold): string {
  const under = text.slice(fold.from, fold.to), words = wordCount(under), open = under.includes("[ ]") ? extractActionItemLines(under).length : 0;
  return `${words.toLocaleString()} ${words === 1 ? "word" : "words"}${open ? `, ${open} open ${open === 1 ? "to-do" : "to-dos"}` : ""}`;
}

/** The folded headings that hide `line`. */
export const hiding = (folds: readonly Fold[], closed: ReadonlySet<string>, line: number): Fold[] => folds.filter((f) => closed.has(f.key) && f.line < line && line < f.end);

/** The folded headings with `words` under them, whatever their letters' size and accents: a search that found them leaves them open. */
export function holding(text: string, folds: readonly Fold[], closed: ReadonlySet<string>, words: readonly string[]): Fold[] {
  const looked = words.map((w) => folded(w.trim())).filter(Boolean);
  return looked.length ? folds.filter((f) => { if (!closed.has(f.key)) return false; const under = folded(text.slice(f.from, f.to)); return looked.some((w) => under.includes(w)); }) : [];
}

// ---------------------------------------------------------------- what is kept

export const FOLDS_KEY = "folds";
const NOTES_MOST = 300, EACH_MOST = 500;
/** By note: the folded headings, and when that last changed. */
export type FoldBook = Record<string, { keys: string[]; at: number }>;

export function foldBook(v: unknown): FoldBook {
  const out: FoldBook = {};
  if (!v || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [id, x] of Object.entries(v as Record<string, unknown>)) {
    const { keys, at } = (x ?? {}) as { keys?: unknown; at?: unknown };
    const good = Array.isArray(keys) ? keys.filter((k): k is string => typeof k === "string" && k.length < LONGEST + 20).slice(0, EACH_MOST) : [];
    if (good.length) out[id] = { keys: good, at: typeof at === "number" ? at : 0 };
  }
  return out;
}

/** The book with note `id` as `keys`. The notes folded longest ago go first when there are too many. */
export function withFolds(book: FoldBook, id: string, keys: readonly string[], now: number): FoldBook {
  const { [id]: _was, ...rest } = book;
  const all: [string, FoldBook[string]][] = Object.entries(rest);
  if (keys.length) all.push([id, { keys: keys.slice(0, EACH_MOST), at: now }]);
  return Object.fromEntries(all.sort((a, b) => b[1].at - a[1].at).slice(0, NOTES_MOST));
}
