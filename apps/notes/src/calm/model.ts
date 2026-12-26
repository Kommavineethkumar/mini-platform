// Writing mode (calm/): what a person chose for it, which words are lit, and how far along a goal is. No view and no host.

export type Dim = "sentence" | "paragraph" | "off";
export type Face = "plain" | "book" | "typewriter";
export type Width = "narrow" | "medium" | "wide";
export type GoalKind = "none" | "words" | "minutes";
export interface Look { dim: Dim; face: Face; /** A step of SIZES. */ size: number; width: Width; goal: GoalKind; words: number; minutes: number }

/** The size of the letters, in pixels before the person's own text size. */
export const SIZES = [16, 18, 20, 23, 27] as const;
/** The longest line, in letters' heights: it grows with the size, so a line holds about as many words. */
export const WIDTHS: Record<Width, number> = { narrow: 28, medium: 35, wide: 46 };
export const FACES: Record<Face, string> = {
  plain: "var(--font)",
  book: "\"Iowan Old Style\", Charter, \"Palatino Linotype\", Palatino, \"Noto Serif\", Georgia, serif",
  typewriter: "var(--mono)",
};
export const LIMITS = { words: { min: 10, max: 20_000 }, minutes: { min: 1, max: 240 } } as const;
export const LOOK: Look = { dim: "sentence", face: "plain", size: 2, width: "medium", goal: "none", words: 250, minutes: 15 };

const oneOf = <T extends string>(v: unknown, all: readonly T[], or: T): T => (all.includes(v as T) ? (v as T) : or);
const inside = (v: unknown, { min, max }: { min: number; max: number }, or: number): number => (typeof v === "number" && Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : or);

/** What storage holds as choices: whatever cannot be read is the usual one. */
export function lookOf(raw: unknown): Look {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    dim: oneOf(r.dim, ["sentence", "paragraph", "off"], LOOK.dim), face: oneOf(r.face, ["plain", "book", "typewriter"], LOOK.face),
    size: inside(r.size, { min: 0, max: SIZES.length - 1 }, LOOK.size), width: oneOf(r.width, ["narrow", "medium", "wide"], LOOK.width),
    goal: oneOf(r.goal, ["none", "words", "minutes"], LOOK.goal), words: inside(r.words, LIMITS.words, LOOK.words), minutes: inside(r.minutes, LIMITS.minutes, LOOK.minutes),
  };
}

export interface Span { from: number; to: number }
const OWN_LINE = /^\s*(?:[-*+]\s|\d{1,9}[.)]\s|#{1,6}\s|>|\||```|~~~)/;
const lineAt = (text: string, pos: number): Span => { const from = text.lastIndexOf("\n", pos - 1) + 1, end = text.indexOf("\n", pos); return { from, to: end < 0 ? text.length : end }; };

/** The lines written together around `pos`: up to an empty line; a list item, a heading or a table's row is one of its own. */
export function paragraphAt(text: string, pos: number): Span {
  const at = lineAt(text, pos), plain = (s: Span) => { const t = text.slice(s.from, s.to); return t.trim() !== "" && !OWN_LINE.test(t); };
  if (!plain(at)) return at;
  let { from, to } = at;
  while (from > 0) { const up = lineAt(text, from - 1); if (!plain(up)) break; from = up.from; }
  while (to < text.length) { const down = lineAt(text, to + 1); if (!plain(down)) break; to = down.to; }
  return { from, to };
}

let segmenter: Intl.Segmenter | null | undefined;
/** Where the sentences of one line begin; the first is at 0. */
function starts(line: string): number[] {
  if (segmenter === undefined) { try { segmenter = new Intl.Segmenter(undefined, { granularity: "sentence" }); } catch { segmenter = null; } }
  if (segmenter) return [...segmenter.segment(line)].map((s) => s.index);
  const out = [0];
  for (const m of line.matchAll(/[.!?…。！？]+["'”’)\]]*\s+/gu)) if (m.index + m[0].length < line.length) out.push(m.index + m[0].length);
  return out;
}
/** A line longer than this is lit whole: cutting it into sentences would be felt while typing. */
const MOST = 20_000;

/** The sentence `pos` is in. Between two it is the one before, until the next has a letter. */
export function sentenceAt(text: string, pos: number): Span {
  const line = lineAt(text, pos), words = text.slice(line.from, line.to);
  if (words.length > MOST) return line;
  const all = starts(words), at = pos - line.from;
  let i = all.length - 1;
  while (i > 0 && (all[i] ?? 0) > at) i--;
  const from = all[i] ?? 0, to = all[i + 1] ?? words.length;
  // A list's or heading's mark is lit with its first words; the space after a sentence is nobody's.
  return { from: line.from + from, to: line.from + from + words.slice(from, to).trimEnd().length };
}

/** What stays lit for a caret, or for words chosen from `start` to `end`. */
export function litSpan(text: string, start: number, end: number, dim: Dim): Span | null {
  if (dim === "off") return null;
  const of = dim === "sentence" ? sentenceAt : paragraphAt, a = of(text, start);
  if (start === end) return a;
  return { from: Math.min(a.from, start), to: Math.max(of(text, end).to, end) };
}

export interface Progress { /** 0 to 1. */ share: number; done: boolean; /** What the quiet line says. */ words: string }
const n = (v: number, one: string, many: string) => `${v.toLocaleString()} ${v === 1 ? one : many}`;
/** How far this sitting is: `added` words since it began, `ms` spent in it. Null without a goal. */
export function progressOf(look: Look, added: number, ms: number): Progress | null {
  if (look.goal === "none") return null;
  if (look.goal === "words") {
    const has = Math.max(0, added), done = has >= look.words;
    return { share: Math.min(1, has / look.words), done, words: done ? `${n(has, "new word", "new words")}. Goal reached.` : `${has.toLocaleString()} of ${n(look.words, "new word", "new words")}` };
  }
  const min = Math.floor(ms / 60_000), done = ms >= look.minutes * 60_000, left = Math.max(1, Math.ceil(look.minutes - ms / 60_000));
  return { share: Math.min(1, ms / (look.minutes * 60_000)), done, words: done ? `${n(min, "minute", "minutes")} of writing. Goal reached.` : `${n(left, "minute", "minutes")} left` };
}
