// "Reword the words you choose" (labs, `labsReword`): what of the chosen text is words, and what must come through untouched.
// Pure. The note is read by the rows and marks the format bar reads (format/lines.ts, format/parse.ts).
//
// Words go to the model in pieces: a line without its list, heading or quote marks, or one cell of a table. So ticks, bars and
// code cannot be changed by what comes back; they are never part of it. A link, a tag or code inside a piece goes as a short
// token that is put back as the note has it, and where a link leads is not sent.
import { chosen, rowsIn, type Row } from "../format/lines";
import { parse, type Leaf } from "../format/parse";

/** The most that is reworded at once, in characters: about two pages. */
export const MOST = 5000;

export type SpanKind = "link" | "note" | "tag" | "code" | "picture" | "box";
/** A stretch that is not reworded. `name`: how it is called to a person. */
export interface Span { from: number; to: number; src: string; kind: SpanKind; name: string }
/** A run of words in one line or one cell. */
export interface Item { from: number; to: number; cell: boolean; /** A paragraph of its own: it may come back as two. */ plain: boolean }
export interface Plan {
  /** From the first word to the last. */
  from: number; to: number;
  items: Item[]; rows: Row[]; table: boolean;
  /** Whether the first and the last piece are chosen from their start, and to their end. */
  starts: boolean; ends: boolean;
}

const SIGN = /[⟦⟧]|\\\|/g;
const kindOf = (l: Leaf): SpanKind => (l.kind === "url" ? "link" : l.kind === "text" ? "code" : l.kind);

/** Everything between `from` and `to` (words of one line) that is kept as it is, in order. */
export function spansIn(text: string, from = 0, to = text.length): Span[] {
  const line = text.slice(from, to), out: Span[] = [];
  const add = (a: number, b: number, kind: SpanKind, name: string) => out.push({ from: from + a, to: from + b, src: line.slice(a, b), kind, name });
  for (const l of parse(line).leaves) {
    if (l.kind !== "text") add(l.from, l.to, kindOf(l), line.slice(l.at, l.end) || "picture");
    else for (const m of line.slice(l.from, l.to).matchAll(SIGN)) add(l.from + m.index, l.from + m.index + m[0].length, "code", m[0]);
  }
  return out;
}

/** `a`..`b` made wider, so that no link, code or pair of marks is cut in two. */
function whole(text: string, piece: { from: number; to: number }, a: number, b: number): { from: number; to: number } {
  const line = parse(text.slice(piece.from, piece.to)), at = piece.from;
  let from = a, to = b;
  for (let grew = true; grew;) {
    grew = false;
    const take = (x: number, y: number) => { if (x < from) { from = x; grew = true; } if (y > to) { to = y; grew = true; } };
    for (const l of line.leaves) if (l.kind !== "text" && from < at + l.to && to > at + l.from) take(at + l.from, at + l.to);
    for (const s of line.spans) if ((from < at + s.at && to > at + s.from) || (to > at + s.end && from < at + s.to)) take(at + s.from, at + s.to);
  }
  return { from, to };
}

/** What is left to change in a piece once links, code and the like are taken out. */
const hasWords = (text: string, it: Item): boolean => {
  let rest = text.slice(it.from, it.to);
  for (const s of spansIn(text, it.from, it.to).reverse()) rest = rest.slice(0, s.from - it.from) + rest.slice(s.to - it.from);
  return /[\p{L}\p{N}]/u.test(rest);
};

/** The chosen words, or null when there are none that can change. */
export function planOf(text: string, from: number, to: number): Plan | null {
  const rows = rowsIn(text, from, to);
  const hits = chosen(text, rows, from, to).map(({ piece, words }) => ({ piece, words: whole(text, piece, words.from, words.to), row: rows.find((r) => piece.from >= r.from && piece.to <= r.to) }));
  const items = hits.map(({ words, row }): Item => ({ ...words, cell: row?.kind === "table", plain: !!row && row.kind === "words" && !row.item && !row.heading && !row.quote })).filter((it) => hasWords(text, it));
  const first = hits[0], last = hits[hits.length - 1], a = items[0], z = items[items.length - 1];
  if (!first || !last || !a || !z) return null;
  const used = rows.filter((r) => r.to >= a.from && r.from <= z.to);
  return { from: a.from, to: z.to, items, rows: used, table: items.some((i) => i.cell), starts: hits.some((h) => h.words.from === a.from && h.piece.from === a.from), ends: hits.some((h) => h.words.to === z.to && h.piece.to === z.to) };
}

/** Text as it is sent, with the stretches its tokens stand for: ⟦1|floor plan⟧ is `spans[0]`. */
export interface Wire { lines: string[]; spans: Span[] }
const token = (n: number, says: string) => `⟦${n}|${says.replace(/[⟦⟧|\s]+/g, " ").trim().slice(0, 80)}⟧`;
const says = (s: Span): string => (s.kind === "picture" ? "picture" : /^https?:/.test(s.src) ? "web address" : s.name);

function put(text: string, from: number, to: number, spans: Span[]): string {
  let out = "", at = from;
  for (const s of spansIn(text, from, to)) { spans.push(s); out += text.slice(at, s.from) + token(spans.length, says(s)); at = s.to; }
  return out + text.slice(at, to);
}
/** Each piece on a line of its own. */
export function wireItems(text: string, plan: Plan): Wire {
  const spans: Span[] = [];
  return { lines: plan.items.map((it) => put(text, it.from, it.to, spans)), spans };
}

/** Where a whole new text goes, for the choices that make one: with the marks of the first line, when it was chosen from its start. */
export function rangeOf(plan: Plan): { from: number; to: number } {
  return { from: plan.starts ? plan.rows[0]?.from ?? plan.from : plan.from, to: plan.to };
}
/** The chosen lines as Markdown. A tick and a block of code are tokens too. */
export function wireWhole(text: string, plan: Plan): Wire {
  const { from, to } = rangeOf(plan), spans: Span[] = [], lines: string[] = [];
  let code: Span | null = null;
  for (const row of plan.rows) {
    const a = Math.max(from, row.from), b = Math.min(to, row.to);
    if (row.kind === "fence" || row.kind === "code") {
      if (!code) { code = { from: a, to: b, src: "", kind: "code", name: "code" }; spans.push(code); lines.push(token(spans.length, "code")); }
      code.to = b; code.src = text.slice(code.from, b);
      if (row.kind === "fence" && a !== code.from) code = null;
      continue;
    }
    code = null;
    const words = row.pieces[0], box = row.item?.box.trim();
    if (row.kind !== "words" || !words) { lines.push(row.kind === "table" ? put(text, a, b, spans) : text.slice(a, b)); continue; }
    const start = Math.max(a, words.from);
    let head = text.slice(a, start);
    if (box && head.includes(box)) {
      const i = a + head.indexOf(box);
      spans.push({ from: i, to: i + box.length, src: box, kind: "box", name: text.slice(words.from, words.to).trim() });
      head = head.replace(box, token(spans.length, box === "[ ]" ? "to-do, not done" : "to-do, done"));
    }
    lines.push(head + put(text, start, Math.max(start, b), spans));
  }
  return { lines, spans };
}
