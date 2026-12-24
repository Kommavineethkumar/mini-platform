// A reading table (labs, `labsReadingTable`): a table in a note with a row for each page or PDF a person compares and a column for
// each question. A cell is a short answer, and `[3]` after it is passage 3 under the table: the words as they were on the page, over
// the same source line every quote in Notes has (sources/parse.ts). So the note reads whole in any Markdown reader, and "Sources in
// this note" and "Where you used this" know its passages with nothing added. Nothing about a cell is kept outside the note.
//
//   | Source | Method | Limits |
//   | --- | --- | --- |
//   | Attention is all you need · Vaswani et al., 2017 · papers/attention.pdf | Attention only, no recurrence [1] | |
//   | [Ring buffers](https://example.org/rings) |  |  |
//
//   ## Passages
//   > [1] We propose a new simple network architecture…
//   > — Source: Attention is all you need · papers/attention.pdf, page 2 · via Reader
//
// In a note other people read, a PDF's row ends in "PDF" in place of its path, which is about this computer. Pure.
import { sourceKey, type SourceRef } from "@mini/sdk/source";
import { authorsAndYear, type CiteDetails } from "@mini/sdk/cite";
import type { TablePlace } from "@mini/sdk/readingTable";
import { MAX_TEXT } from "../core";
import { addedText } from "../capture/add";
import { captureFor, landedIn, placeOfReading, type Landed, type Reading } from "../beside/model";
import { headingsOf } from "../outline/headings";
import { endBeforeList } from "../sources/list";
import { PASSAGE, PASSAGES, citesOf, type Quote } from "../sources/parse";
import { drawTable, spotAt, type Table } from "../tables/model";

/** The first heading of the table, which with a place under it says what the table is. */
export const FIRST = "Source";
export const LIMITS = { columns: 10, column: 80, answer: 600 } as const;
/** Starter questions, by what is compared. */
export const STARTERS = [
  { id: "papers", label: "Papers", columns: ["Method", "Sample size", "Main finding", "Limits"] },
  { id: "articles", label: "Articles", columns: ["Main point", "Evidence", "What is missing"] },
  { id: "products", label: "Products", columns: ["Price", "Good at", "Weak at"] },
] as const;

// ---------------------------------------------------------------- words in a cell

const oneLine = (s: string): string => s.replace(/\s+/g, " ").trim();
const toCell = (s: string): string => s.replace(/\\?\|/g, "\\|");
const fromCell = (s: string): string => s.replace(/\\\|/g, "|");
/** A paper's own "[12]" or "[3, 4]" would read as the number of a passage here. */
const withoutMarks = (s: string): string => s.replace(/\s*\[\d{1,4}(?:\s*[,;–-]\s*\d{1,4})*\]/g, "");
const cut = (s: string, max: number): string => { const c = [...s]; return c.length <= max ? s : `${c.slice(0, max - 1).join("").trimEnd()}…`; };

/** Words of a page as the start of an answer: one line, without the marks of its own references. */
export const answerFrom = (words: string): string => cut(oneLine(withoutMarks(words)), LIMITS.answer);
export const columnName = (s: string): string => cut(oneLine(s), LIMITS.column);

export interface Part { text: string; /** The passage it rests on. */ passage?: number }
/** A cell as answers, each with its passage. A number no passage has stays what it is: words. */
export function partsOf(cell: string, has: (n: number) => boolean): Part[] {
  const out: Part[] = [];
  let from = 0;
  for (const m of cell.matchAll(/\s*\[(\d{1,4})\]/g)) {
    const n = Number(m[1]);
    if (!has(n)) continue;
    out.push({ text: cell.slice(from, m.index).replace(/^\s*;\s*/, "").trim(), passage: n });
    from = m.index + m[0].length;
  }
  const rest = cell.slice(from).replace(/^\s*;\s*/, "").trim();
  return rest || !out.length ? [...out, { text: rest }] : out;
}

// ---------------------------------------------------------------- rows

export interface RowSource { title: string; /** Who and when: "Vaswani et al., 2017". */ by: string; place: TablePlace | null; /** A PDF named without its path. */ pdf?: true }
const LINKED = /^\[((?:\\.|[^\\\]])*)\]\((https?:\/\/[^\s)]+)\)(?: · (.*))?$/i;

/** The first cell of a row, read back. */
export function rowSource(cell: string): RowSource {
  const said = cell.trim(), link = LINKED.exec(said);
  if (link) {
    const title = (link[1] ?? "").replace(/\\(.)/g, "$1").trim(), url = (link[2] ?? "").replace(/%28/g, "(").replace(/%29/g, ")");
    const place = placeOfReading({ key: "", title, url });
    return { title: title || url, by: link[3]?.trim() ?? "", place: place?.kind === "page" ? place : null };
  }
  const parts = said.split(" · "), last = parts.length > 1 || /\.pdf$/i.test(said) ? parts.at(-1)?.trim() ?? "" : "";
  if (last === "PDF") return { title: parts[0] ?? "", by: parts.slice(1, -1).join(" · "), place: null, pdf: true };
  if (!/\S\.pdf$/i.test(last)) return { title: said, by: "", place: null };
  const title = (parts.length > 1 ? parts[0] : last.split(/[\\/]/).pop()) ?? last, place = placeOfReading({ key: "", title, path: last });
  return { title, by: parts.slice(1, -1).join(" · "), place: place?.kind === "document" ? place : null };
}

/** The first cell for a page or PDF. `shared`: other people read the note, so a PDF's path stays out of it. */
export function sourceCell(p: TablePlace, d: CiteDetails | undefined, shared: boolean): string {
  const said = oneLine(d?.title || p.title || (p.kind === "document" ? fileName(p.path) : p.url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "")));
  // " · " parts the cell, and a bracket would end the link.
  const title = cut(said.replace(/\s·\s/g, ", ").replace(/\[/g, "(").replace(/\]/g, ")"), 200), by = d ? authorsAndYear(d).replace(/\s·\s/g, ", ") : "";
  if (p.kind === "page") return toCell([`[${title}](${p.url.replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/\|/g, "%7C")})`, by].filter(Boolean).join(" · "));
  // A path that would not read back whole is left out as well: the row is then known by its words (index.ts).
  const plain = shared || p.path.includes(" · ") || !/\.pdf$/i.test(p.path);
  return toCell([title, by, plain ? "PDF" : p.path].filter(Boolean).join(" · "));
}

// ---------------------------------------------------------------- the table in a note

export interface Passage extends Quote { n: number; /** Where it opens; null where only its words are known (a PDF in a shared note). */ place: SourceRef | null; /** The note's source line under it. */ line: string }
export interface ReadingTable {
  table: Table;
  /** The questions: the headings after the first. */
  columns: string[];
  rows: { source: RowSource; /** The first cell as written. */ cell: string; key: string | null; cells: string[] }[];
  passages: Map<number, Passage>;
}

const isPlace = (r: RowSource): boolean => !!r.place || !!r.pdf;
export const isReadingTable = (head: readonly string[], firsts: readonly string[]): boolean => head.length > 1 && head[0]?.trim() === FIRST && firsts.some((c) => isPlace(rowSource(c)));

/** The numbered quotes under the table, with where each came from. */
export function passagesOf(text: string): Map<number, Passage> {
  const out = new Map<number, Passage>(), at = headingsOf(text).find((h) => PASSAGES.test(h.title));
  if (!at) return out;
  const lines = text.split("\n"), cites = citesOf(text).flatMap((c) => c.quotes.map((q) => ({ q, place: c.place })));
  let open: Passage | null = null, waiting: Passage[] = [];
  for (let i = at.line + 1; i < lines.length; i++) {
    const m = /^\s{0,3}>\s?(.*)$/.exec(lines[i] ?? "");
    if (!m) { open = null; if (/^#{1,2}\s/.test(lines[i] ?? "")) break; continue; }
    const said = m[1] ?? "", num = PASSAGE.exec(said);
    if (num && !open) {
      const n = Number(num[1]);
      open = { n, from: i, to: i, text: said.slice(num[0].length), place: null, line: "" };
      if (!out.has(n)) out.set(n, open);
      waiting.push(open);
    } else if (/^\s*—\s*Source:/.test(said)) { for (const p of waiting) p.line = lines[i] ?? ""; waiting = []; open = null; }
    else if (open) { open.text = `${open.text}\n${said}`.trimEnd(); open.to = i; }
  }
  for (const p of out.values()) p.place = cites.find((c) => c.q.from <= p.from && c.q.to >= p.from)?.place ?? null;
  return out;
}

/** The first reading table of a note, or null. */
export function readingTableIn(text: string): ReadingTable | null {
  for (let at = 0; at >= 0 && at < text.length;) {
    const end = text.indexOf("\n", at), line = text.slice(at, end < 0 ? undefined : end);
    if (/^\s*\|\s*Source\s*\|/.test(line)) {
      const t = spotAt(text, at)?.table;
      if (t && t.from === at && isReadingTable((t.rows[0] ?? []).map(fromCell), t.rows.slice(1).map((r) => fromCell(r[0] ?? "")))) {
        const width = t.aligns.length;
        return {
          table: t, columns: (t.rows[0] ?? []).slice(1).map(fromCell), passages: passagesOf(text),
          rows: t.rows.slice(1).map((r) => {
            const cell = fromCell(r[0] ?? ""), source = rowSource(cell);
            return { source, cell, key: source.place ? sourceKey(source.place) : null, cells: Array.from({ length: width - 1 }, (_, c) => fromCell(r[c + 1] ?? "")) };
          }),
        };
      }
    }
    if (end < 0) break;
    at = end + 1;
  }
  return null;
}

export const countCells = (t: Pick<ReadingTable, "columns" | "rows">): { filled: number; all: number } => ({ filled: t.rows.reduce((n, r) => n + r.cells.filter((c) => c.trim()).length, 0), all: t.rows.length * t.columns.length });

/** The columns a person chose, cleaned: none twice, and none called as the first one. */
export function columnsOf(raw: readonly string[]): string[] {
  const seen = new Set([FIRST.toLowerCase()]);
  return raw.map(columnName).filter((c) => { const k = c.toLowerCase(); return !!c && !seen.has(k) && !!seen.add(k); }).slice(0, LIMITS.columns);
}

const draw = (rows: string[][], columns: number): string => drawTable({ rows, aligns: Array.from({ length: columns }, () => null), indent: "" }, false).text;

/** The text of a new note with an empty table. */
export function newTableText(title: string, columns: readonly string[], cells: readonly string[]): string {
  const head = [FIRST, ...columns.map(toCell)];
  return `${oneLine(title).replace(/^[>#\s]+/, "") || "Reading table"}\n\n${draw([head, ...cells.map((c) => [c, ...columns.map(() => "")])], head.length)}\n`;
}

const redraw = (text: string, t: Table, rows: string[][], aligns: Table["aligns"]): string => text.slice(0, t.from) + drawTable({ rows, aligns, indent: t.indent }, false).text + text.slice(t.to);
const whole = (t: Table): string[][] => t.rows.map((r) => Array.from({ length: Math.max(r.length, t.aligns.length) }, (_, c) => r[c] ?? ""));

/** The note with rows added under the table for the places it has no row of; null when it has them all. `known`: rows named by their words. */
export function addRows(text: string, rows: readonly { key: string; cell: string }[], known: ReadonlySet<string> = new Set()): string | null {
  const t = readingTableIn(text);
  if (!t) return null;
  const add = rows.filter((r) => !known.has(r.key) && !t.rows.some((x) => x.key === r.key));
  return add.length ? fits(redraw(text, t.table, [...whole(t.table), ...add.map((r) => [r.cell, ...t.columns.map(() => "")])], t.table.aligns)) : null;
}

/** The note with one more question at the table's right edge; null when it has that one or is full. */
export function addColumn(text: string, name: string): string | null {
  const t = readingTableIn(text), [column] = columnsOf([name]);
  if (!t || !column || t.columns.length >= LIMITS.columns || t.columns.some((c) => c.toLowerCase() === column.toLowerCase())) return null;
  return fits(redraw(text, t.table, whole(t.table).map((r, i) => [...r, i ? "" : toCell(column)]), [...t.table.aligns, null]));
}

const FULL = "This note is too long to add more. Start another table for the rest.";
const fits = (text: string): string => { if (text.length > MAX_TEXT) throw new Error(FULL); return text; };

/** Which row is about the place being read. `named`: the first cell this device remembers for it, where the note has no path. */
export function rowOf(t: ReadingTable, key: string, named?: string): number {
  const at = t.rows.findIndex((r) => r.key === key);
  return at >= 0 || !named ? at : t.rows.findIndex((r) => r.key === null && r.cell === fromCell(named));
}

const fileName = (path: string): string => (path.split(/[\\/]/).pop() ?? path).replace(/\.pdf$/i, "");
/**
 * The note with a PDF's row named by its title, authors and year, where it has only the file's name: a PDF nobody opened yet has no more
 * to go by when the table is made. A name the person wrote stays.
 */
export function nameRow(text: string, key: string, d: CiteDetails): string {
  const t = readingTableIn(text), at = t?.rows.findIndex((r) => r.key === key) ?? -1, r = t?.rows[at], place = r?.source.place;
  if (!t || !r || place?.kind !== "document" || r.source.by || r.source.title !== fileName(place.path)) return text;
  const span = t.table.lines[at + 2]?.cells[0], cell = sourceCell(place, { ...d, title: d.title || r.source.title }, false);
  return span && cell !== toCell(r.cell) ? fits(text.slice(0, span.from) + cell + text.slice(span.to)) : text;
}

export interface Filled { text: string; landed: Landed }
const flat = (s: string): string => s.replace(/\s+/g, " ").trim();

/**
 * An answer in a cell, and the words it rests on under the table. After what the cell has already, with a ";" between. Words that are
 * a passage of this place already are not written again: the cell points to that one. Null when the cell has them.
 */
export function fillCell(text: string, o: { key: string; named?: string; column: string; answer: string; words: string; reading: Reading; shared: boolean }): Filled | null {
  const t = readingTableIn(text);
  if (!t) throw new Error("The table is not in this note any more, so nothing was added.");
  const row = rowOf(t, o.key, o.named), col = t.columns.indexOf(o.column);
  if (row < 0) throw new Error("This table has no row for what you are reading, so nothing was added.");
  if (col < 0) throw new Error(`“${o.column}” is not in this table any more. Choose another column.`);
  const said = flat(o.words), plain = captureFor(o.reading, o.words, o.shared), answer = answerFrom(o.answer) || answerFrom(o.words);
  if (!plain || !said || !answer) throw new Error("Select some words first.");
  const place = o.shared && o.reading.path ? null : placeOfReading(o.reading);
  const same = [...t.passages.values()].find((p) => flat(p.text) === said && (place && p.place ? sourceKey(place) === sourceKey(p.place) : p.line.includes(plain.title)));
  const n = same?.n ?? Math.max(0, ...t.passages.keys()) + 1;
  const had = t.rows[row]?.cells[col]?.trim() ?? "";
  if (same && partsOf(had, (x) => t.passages.has(x)).some((p) => p.passage === n)) return null;
  const next = toCell(`${had ? `${had.replace(/[;\s]+$/, "")}; ` : ""}${answer} [${n}]`);
  const rows = whole(t.table), span = t.table.lines[row + 2]?.cells[col + 1], own = rows[row + 1];
  let out: string;
  // Only the cell itself is written, so the person's own spacing stays; a row with fewer cells than the heading is drawn again.
  if (span) out = text.slice(0, span.from) + next + text.slice(span.to);
  else { if (own) own[col + 1] = next; out = redraw(text, t.table, rows, t.table.aligns); }
  if (!same) out = withPassage(out, o, n);
  return { text: fits(out), landed: landedIn(text, out) };
}

function withPassage(text: string, o: { reading: Reading; words: string; shared: boolean }, n: number): string {
  const c = captureFor(o.reading, `[${n}] ${o.words.trim()}`, o.shared);
  if (!c) return text;
  const find = (s: string) => headingsOf(s).find((h) => PASSAGES.test(h.title))?.at;
  let into = text;
  if (find(into) === undefined) {
    const at = endBeforeList(into), tail = into.slice(at);
    into = `${into.slice(0, at).trimEnd()}\n\n## Passages\n${tail.trim() ? `\n${tail}` : ""}`;
  }
  return `${addedText(into, c, "clip", "", find(into)).trimEnd()}\n`;
}

/** The table for a spreadsheet: every answer as words, and after them the page or file each rests on. */
export function sheetRows(t: ReadingTable): string[][] {
  const words = (cell: string): string => partsOf(cell, (n) => t.passages.has(n)).map((p) => p.text).filter(Boolean).join("; ");
  const where = (s: RowSource): string => (s.place?.kind === "page" ? s.place.url : s.place?.kind === "document" ? s.place.path : "");
  return [[FIRST, "Authors and year", ...t.columns, "Where it is"], ...t.rows.map((r) => [r.source.title, r.source.by, ...r.cells.map(words), where(r.source)])];
}
