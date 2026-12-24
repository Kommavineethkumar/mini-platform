// The lines of a note as the format bar meets them: which hold words, where a list's, a heading's or a quote's own marks end
// and the words begin, and which are code, a table or a line across the page. No view.
import { spotAt } from "../tables/model";

const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
const RULE = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTES = /^(?:\s{0,3}>\s?)+/;
const HEADING = /^\s{0,3}(#{1,6})\s+/;
const ITEM = /^(\s*)([-*+]|(\d{1,9})([.)]))\s+(\[[ xX]\](?:\s+|$))?/;

export interface Piece { from: number; to: number }
export type RowKind = "words" | "blank" | "rule" | "fence" | "code" | "table";
export interface Row {
  kind: RowKind;
  /** The whole line, without its line break. */
  from: number; to: number;
  /** Where words stand: once in most lines, once for each cell in a table's row. */
  pieces: Piece[];
  quote: string;
  heading: number;
  item: { indent: string; num: number | null; delim: string; box: string } | null;
}

function readRow(text: string, from: number, to: number): Row {
  const line = text.slice(from, to), quote = QUOTES.exec(line)?.[0] ?? "", rest = line.slice(quote.length);
  const h = HEADING.exec(rest), it = h || RULE.test(rest) ? null : ITEM.exec(rest);
  const at = from + quote.length + (h ?? it ?? [""])[0].length;
  // The preview leaves the marks that can close a heading out of it.
  const end = h ? from + line.replace(/\s*#+\s*$/, "").length : to;
  const row = { from, to, quote, heading: h?.[1]?.length ?? 0, item: it && { indent: it[1] ?? "", num: it[3] === undefined ? null : Number(it[3]), delim: it[4] ?? ".", box: it[5] ?? "" } };
  if (!line.trim()) return { ...row, kind: "blank", pieces: [] };
  if (RULE.test(rest)) return { ...row, kind: "rule", pieces: [] };
  return { ...row, kind: "words", pieces: [{ from: at, to: Math.max(at, end) }] };
}

/** Every line that `from`..`to` touches. A selection that ends at the start of a line does not hold that line. */
export function rowsIn(text: string, from: number, to: number): Row[] {
  const last = to > from && text[to - 1] === "\n" ? to - 1 : to, out: Row[] = [];
  let open: string | null = null, table: { to: number; rows: Map<number, Piece[]> } | null = null;
  for (let ls = 0; ls <= last; ) {
    let le = text.indexOf("\n", ls);
    if (le < 0) le = text.length;
    const next = le + 1;
    if (text[le - 1] === "\r" && le > ls) le--;
    const inIt = le >= from, m = FENCE.exec(text.slice(ls, le)), mark = m?.[1];
    let kind: RowKind = open ? "code" : "words";
    if (mark && !open) { open = mark; kind = "fence"; }
    else if (mark && open && mark[0] === open[0] && mark.length >= open.length && !m?.[2]?.trim()) { open = null; kind = "fence"; }
    if (inIt) {
      if (table && ls > table.to) table = null;
      if (kind === "words" && !table && text.slice(ls, le).includes("|")) {
        const spot = spotAt(text, ls);
        if (spot) table = { to: spot.table.to, rows: new Map(spot.table.lines.map((l, i) => [l.from, i === 1 ? [] : l.cells])) };
      }
      const row = readRow(text, ls, le);
      out.push(kind !== "words" ? { ...row, kind, pieces: [] } : table ? { ...row, kind: "table", quote: "", heading: 0, item: null, pieces: table.rows.get(ls) ?? [] } : row);
    }
    ls = next;
  }
  return out;
}

/**
 * Whether `row` is the note's title, its first line with words. With more lines chosen (all of the note, say) it is left as it
 * is: other notes link to it by its letters, so stars around it would break them.
 */
export const isTitle = (text: string, row: Row): boolean => !text.slice(0, row.from).trim();

/** `from`..`to` without the space at its ends. */
export function trimmed(text: string, from: number, to: number): Piece {
  let a = from, b = to;
  while (a < b && !text[a]?.trim()) a++;
  while (b > a && !text[b - 1]?.trim()) b--;
  return { from: a, to: b };
}

/** The chosen words in each place words can stand, with that place. */
export function chosen(text: string, rows: readonly Row[], from: number, to: number): { piece: Piece; words: Piece }[] {
  return rows.flatMap((row) => row.pieces.map((piece) => ({ piece, words: trimmed(text, Math.max(from, piece.from), Math.min(to, piece.to)) }))).filter(({ words }) => words.to > words.from);
}

/** Several changes as one: one step for Undo, no longer than it has to be. `sel` is what is selected after, in the new text. */
export interface Change { from: number; to: number; insert: string }
export function join(text: string, changes: readonly Change[], sel: Piece): { from: number; to: number; insert: string; selFrom: number; selTo: number } | null {
  const first = changes[0], end = changes[changes.length - 1];
  if (!first || !end) return null;
  let insert = "", at = first.from;
  for (const c of changes) { insert += text.slice(at, c.from) + c.insert; at = c.to; }
  let { from } = first, to = end.to, a = 0, b = insert.length;
  while (from < to && a < b && text[from] === insert[a]) { from++; a++; }
  while (to > from && b > a && text[to - 1] === insert[b - 1]) { to--; b--; }
  if (from === to && a === b) return null;
  return { from, to, insert: insert.slice(a, b), selFrom: sel.from, selTo: sel.to };
}
