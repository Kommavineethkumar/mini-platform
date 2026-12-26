// A table of an answer as rows to work with: which of its columns hold numbers, days or words, the order they are put in, and the same
// rows as a file. The cells are text a model wrote: they are read as text and never as code. Pure.
import { readNumber, readWhen } from "@mini/tables/csv";

export interface Rows { head: readonly string[]; rows: readonly (readonly string[])[] }
export type CellKind = "number" | "day" | "words";

const LINK = /!?\[([^\]\n]*)\]\([^)\s]+(?:\s+"[^"]*")?\)/g;
/** A cell as a person reads it: its words without the marks, a link by its name, a line break as a space. */
export function cellWords(raw: string): string {
  const s = raw.replace(/<br\s*\/?>/gi, " ").trim();
  if (!/[[*_~`\\]/.test(s)) return s.replace(/\s+/g, " ");
  return s.replace(LINK, "$1").replace(/(`+)(.+?)\1/g, "$2").replace(/(\*\*|~~|__)(?=\S)(.+?)\1/g, "$2").replace(/\*(\S(?:[^*]*\S)?)\*/g, "$1")
    .replace(/(?<![\w_])_(?=[^\s_])(.+?)_(?!\w)/g, "$1").replace(/\\([\\`*_{}[\]()#+.!~|<>$-])/g, "$1").replace(/\s+/g, " ").trim();
}
export const plainRows = (t: Rows): Rows => ({ head: t.head.map(cellWords), rows: t.rows.map((r) => t.head.map((_, c) => cellWords(r[c] ?? ""))) });

const NOTHING = /^(?:[-–—.?]*|n\/?a|none|unknown|tbd)$/i;
/** "1.2k", "3M" and "~12", which people write and a file seldom does. */
const SHORT = /^[~≈]?\s?([^\d\s]{0,3}\d[\d,.]*)\s?([kKmMbB]|bn|million|billion|thousand)$/;
const TIMES: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9 };
export interface Figure { n: number; decimals: number; /** "$" or " mm", with its space. */ form: string; before: boolean }
/** A cell as a number with what stands beside it. Null for words, and for a cell with nothing in it. */
export function figureOf(cell: string): Figure | null {
  const s = cell.trim(), plain = readNumber(s.replace(/^[~≈]\s?/, ""));
  if (plain) return { n: plain.n, decimals: plain.decimals, form: plain.form, before: plain.before };
  const m = SHORT.exec(s), base = m ? readNumber(m[1] ?? "") : null, times = TIMES[(m?.[2] ?? "").toLowerCase()];
  return base && times ? { n: Number((base.n * times).toPrecision(12)), decimals: 0, form: base.form, before: base.before } : null;
}
const dayFirst = (): boolean => { try { return new Intl.DateTimeFormat().formatToParts(new Date(2026, 3, 3)).find((p) => p.type === "day" || p.type === "month")?.type === "day"; } catch { return true; } };
const dayOf = (cell: string, first: boolean): number | null => { const w = readWhen(cell); return w ? (first ? w.day ?? w.month : w.month ?? w.day) : null; };

/** What nearly all filled cells of a column are. One stray word in five does not make a column of numbers one of words. */
export function kindOf(cells: readonly string[]): CellKind {
  const said = cells.filter((c) => !NOTHING.test(c.trim()));
  if (!said.length) return "words";
  const most = (n: number) => n >= said.length * 0.8;
  if (most(said.filter((c) => figureOf(c)).length)) return "number";
  return most(said.filter((c) => readWhen(c)).length) ? "day" : "words";
}

export interface Order { column: number; down: boolean }
let words: Intl.Collator | undefined;
/** The numbers of the rows in the order asked for. What does not fit its column, or is empty, comes last either way. A tie keeps the answer's order. */
export function ordered(t: Rows, by: Order | null): number[] {
  const all = t.rows.map((_, i) => i);
  if (!by) return all;
  const cells = t.rows.map((r) => (r[by.column] ?? "").trim()), kind = kindOf(cells), way = by.down ? -1 : 1, first = dayFirst();
  const names = (words ??= new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }));
  const keys = kind === "words" ? undefined : cells.map((c) => (kind === "number" ? figureOf(c)?.n ?? null : dayOf(c, first)));
  return all.sort((a, b) => {
    const [x, y] = keys ? [keys[a] ?? null, keys[b] ?? null] : [NOTHING.test(cells[a] ?? "") ? null : cells[a] ?? "", NOTHING.test(cells[b] ?? "") ? null : cells[b] ?? ""];
    if (x === null || y === null) return x === y ? a - b : x === null ? 1 : -1;
    return (typeof x === "number" && typeof y === "number" ? x - y : names.compare(String(x), String(y))) * way || a - b;
  });
}

/** A cell that a spreadsheet would run as a formula is kept as words. */
const safe = (s: string): string => (/^[=@+\t\r-]/.test(s) && !readNumber(s) && s !== "-" ? `'${s}` : s);
const field = (s: string): string => { const v = safe(s); return /[",\n\r]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v; };
export const csvOf = (t: Rows): string => [t.head, ...t.rows].map((r) => t.head.map((_, c) => field(r[c] ?? "")).join(",")).join("\r\n");
