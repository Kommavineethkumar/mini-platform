// Sorting, filtering and adding up a table file (Labs: Sort and add up a table). Pure: nothing here writes.
import { plainCell } from "@mini/tables/csv";

/** What is read of one file. More would make sorting slow; when a file holds more, the view says that totals cover only these. */
export const MAX_ROWS = 50_000;
export const MAX_COLUMNS = 100;

export type Kind = "number" | "date" | "text";
export type Column = {
  name: string;
  kind: Kind;
  /** Whether a total and an average mean something: not for ids, years and codes, nor for prices in several currencies. */
  adds: boolean;
  /** Percentages have an average, but adding them up says nothing. */
  percent: boolean;
  prefix: string;
  suffix: string;
  decimals: number;
  /** Per row: the number or the time, or null when the cell is empty or something else. Empty for a text column. */
  keys: (number | null)[];
};
export type Table = { columns: Column[]; rows: string[][]; /** Columns in the file; more than `columns` when some are left out. */ width: number };
export type Sort = { column: number; down: boolean } | null;

export type Num = { n: number; decimals: number; prefix: string; suffix: string };
const NUMBER = /^([-+]?)([$€£¥₹]?)\s?([-+]?)(\d{1,3}(?:,\d{2,3})*,\d{3}|\d{1,3}(?:[ \u00a0\u202f']\d{3})+|\d+)?(?:\.(\d+))?(e[-+]?\d{1,3})?\s?([%$€£¥₹]?)$/i;

/** A cell as a number: "1,250.40", "$12", "(30)", "4.5%". Null for text, and for codes such as "00731" or a 16-digit number. */
export function readNumber(cell: string): Num | null {
  let s = cell.trim().replace(/\u2212/g, "-");
  if (!s || s.length > 40) return null;
  const owed = /^\((.+)\)$/.exec(s);
  if (owed) s = owed[1].trim();
  const m = NUMBER.exec(s);
  if (!m) return null;
  const [, sign, prefix, sign2, whole, fraction, power, suffix] = m;
  if ((whole === undefined && fraction === undefined) || (sign && sign2) || (prefix && suffix)) return null;
  const digits = (whole ?? "0").replace(/\D/g, "");
  if (/^0\d/.test(digits) || digits.length > 15) return null;
  const n = Number(`${digits}${fraction ? `.${fraction}` : ""}${power ?? ""}`);
  if (!Number.isFinite(n)) return null;
  const minus = (sign || sign2) === "-" || !!owed;
  return { n: minus && n ? -n : n, decimals: power ? 6 : fraction?.length ?? 0, prefix, suffix };
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const monthOf = (word: string): number => MONTHS.indexOf(word.slice(0, 3).toLowerCase()) + 1;
const at = (y: number, mo: number, d: number, h = 0, mi = 0, s = 0, offset = 0): number | null => {
  const t = Date.UTC(y, mo - 1, d, h, mi, s), back = new Date(t);
  return back.getUTCMonth() === mo - 1 && back.getUTCDate() === d && h < 24 && mi < 60 && s < 61 ? t - offset * 60_000 : null;
};
const CLOCK = String.raw`(?:[T ,]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*([ap]m)?\s*(Z|[-+]\d{2}:?\d{2})?)?`;
const YMD = new RegExp(`^(\\d{4})[-/.](\\d{1,2})[-/.](\\d{1,2})${CLOCK}$`, "i");
const SHORT = new RegExp(`^(\\d{1,2})([-/.])(\\d{1,2})\\2(\\d{4})${CLOCK}$`, "i");
const DAY_FIRST = new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?[- ]([a-z]{3,9})\\.?,?[- ](\\d{4})${CLOCK}$`, "i");
const MONTH_FIRST = new RegExp(`^([a-z]{3,9})\\.? (\\d{1,2})(?:st|nd|rd|th)?,? (\\d{4})${CLOCK}$`, "i");

/** A cell as a time to sort by, or null. `dayFirst` settles 03/04/2026. A time with no zone counts as written. */
export function readDate(cell: string, dayFirst: boolean): number | null {
  const s = cell.trim();
  if (s.length < 8 || s.length > 40 || !/\d/.test(s)) return null;
  const build = (y: string, mo: number, d: string, clock: (string | undefined)[]) => {
    const [h, mi, sec, half, zone] = clock;
    let hour = Number(h ?? 0);
    if (half) hour = (hour % 12) + (half.toLowerCase() === "pm" ? 12 : 0);
    const z = zone && !/z/i.test(zone) ? (zone[0] === "-" ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(-2))) : 0;
    return mo ? at(Number(y), mo, Number(d), hour, Number(mi ?? 0), Number(sec ?? 0), z) : null;
  };
  let m = YMD.exec(s);
  if (m) return build(m[1], Number(m[2]), m[3], m.slice(4));
  m = SHORT.exec(s);
  if (m) { const first = dayFirst || m[2] === "."; return build(m[4], Number(first ? m[3] : m[1]), first ? m[1] : m[3], m.slice(5)); }
  m = DAY_FIRST.exec(s);
  if (m) return build(m[3], monthOf(m[2]), m[1], m.slice(4));
  m = MONTH_FIRST.exec(s);
  return m ? build(m[3], monthOf(m[1]), m[2], m.slice(4)) : null;
}

/** 03/04/2026: day or month first? Any cell that can only be one of them settles the column; otherwise the person's own habit. */
function dayFirstOf(cells: string[], habit: boolean): boolean {
  for (const cell of cells) {
    const m = /^\s*(\d{1,2})[-/](\d{1,2})[-/]\d{4}/.exec(cell);
    if (m && Number(m[1]) > 12) return true;
    if (m && Number(m[2]) > 12) return false;
  }
  return habit;
}

/** Names of columns whose numbers name things rather than count them. */
const NAMES_THINGS = /(^|[\s_-])(id|ids|year|zip|postcode|phone|code)$/i;
/** A column counts as numbers (or dates) when nearly all of its filled cells are. */
const MOSTLY = 0.9;

/** "900,50" and "1.250,40" say that a comma is for decimals here. "1,250" alone says nothing, and "1,250.40" or "9.50" says the other. */
const COMMA = /^[^\d,.]{0,4}(?:\d{1,3}(?:[. \u00a0\u202f']\d{3})+|\d+),(?:\d{1,2}|\d{4,})[^\d,.]{0,4}$/, POINT = /\d\.(?:\d{1,2}|\d{4,})[^\d,.]{0,4}$/;
const commaFirst = (cells: readonly string[]): boolean => cells.some((c) => COMMA.test(c.trim())) && !cells.some((c) => POINT.test(c.trim()));
const swapped = (cell: string): string => cell.replace(/[.,]/g, (c) => (c === "," ? "." : ","));

function column(name: string, cells: string[], habit: boolean, commas: boolean): Column {
  const text: Column = { name, kind: "text", adds: false, percent: false, prefix: "", suffix: "", decimals: 0, keys: [] };
  const filled = cells.reduce((n, c) => n + (c.trim() ? 1 : 0), 0);
  if (!filled) return text;
  const enough = filled * MOSTLY;
  let found = 0, decimals = 0, left = filled;
  const prefixes = new Set<string>(), suffixes = new Set<string>(), keys: (number | null)[] = [];
  const swap = commas && commaFirst(cells);
  for (const cell of cells) {
    if (!cell.trim()) { keys.push(null); continue; }
    const num = readNumber(swap ? swapped(cell) : cell);
    left--;
    keys.push(num ? num.n : null);
    if (num) { found++; decimals = Math.max(decimals, num.decimals); prefixes.add(num.prefix); suffixes.add(num.suffix); }
    else if (found + left < enough) break;
  }
  if (found >= enough) {
    // A sign on some cells and none on others is one currency; two signs are two.
    const signs = new Set([...prefixes, ...suffixes].filter(Boolean));
    const one = signs.size === 1 ? [...signs][0] : "";
    return { ...text, kind: "number", keys, decimals: Math.min(decimals, 6), percent: one === "%", adds: signs.size < 2 && !NAMES_THINGS.test(name) && !/[a-z]Id$/.test(name),
      prefix: one && prefixes.has(one) ? one : "", suffix: one && !prefixes.has(one) ? one : "" };
  }
  const dayFirst = dayFirstOf(cells, habit), times = cells.map((c) => readDate(c, dayFirst));
  return times.reduce<number>((n, t) => n + (t === null ? 0 : 1), 0) >= enough ? { ...text, kind: "date", keys: times } : text;
}

/** The rows of a file as a table: the first row names the columns, unless it is all numbers and dates and so is data itself. `commas`: a comma may be for decimals. */
export function makeTable(source: string[][], dayFirst = true, commas = false): Table {
  const all = source.filter((r) => r.some((c) => c.trim()));
  if (all[0]?.[0]?.startsWith("\uFEFF")) all[0] = [all[0][0].slice(1), ...all[0].slice(1)];
  const width = all.reduce((n, r) => Math.max(n, r.length), 0), count = Math.min(width, MAX_COLUMNS);
  const first = (all[0] ?? []).filter((c) => c.trim());
  const named = all.length === 1 || first.some((c) => readNumber(c) === null && readDate(c, dayFirst) === null);
  const rows = named ? all.slice(1) : all;
  const columns = Array.from({ length: count }, (_, i) => column((named && all[0]?.[i]?.trim()) || `Column ${i + 1}`, rows.map((r) => r[i] ?? ""), dayFirst, commas));
  return { columns, rows, width };
}

/** The numbers of the rows that hold every word of `words`, in any cell, whatever the case. `hay` is `haystack(table)`. */
export function filterRows(hay: string[], words: string): number[] {
  const wanted = words.toLowerCase().split(/\s+/).filter(Boolean), out: number[] = [];
  for (let i = 0; i < hay.length; i++) if (wanted.every((w) => hay[i].includes(w))) out.push(i);
  return out;
}
export const haystack = (table: Table): string[] => table.rows.map((r) => r.join("\n").toLowerCase());

const words = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
/** Rows in the order asked for. Cells that are not a number (or a date) follow those that are; empty cells are last both ways. */
export function sortRows(table: Table, rows: number[], sort: Sort): number[] {
  const col = sort ? table.columns[sort.column] : undefined;
  if (!sort || !col) return rows;
  const way = sort.down ? -1 : 1, cell = (r: number) => (table.rows[r][sort.column] ?? "").trim();
  const rank = (r: number) => !cell(r) ? 2 : col.kind !== "text" && col.keys[r] === null ? 1 : 0;
  const keyed = rows.map((r) => ({ r, rank: rank(r), n: col.keys[r] ?? 0, s: cell(r) }));
  keyed.sort((a, b) => a.rank - b.rank || (a.rank === 2 ? 0 : way * (a.rank === 0 && col.kind !== "text" ? a.n - b.n : words.compare(a.s, b.s))) || a.r - b.r);
  return keyed.map((k) => k.r);
}

/** Press a heading: A to Z, then Z to A, then the file's own order. */
export const nextSort = (now: Sort, column: number): Sort => now?.column !== column ? { column, down: false } : now.down ? null : { column, down: true };

export type Sum = { of: "numbers"; total?: number; average: number; lowest: number; highest: number; other: number } | { of: "values"; different: number };

/** What the foot says about one column, for the rows shown. */
export function sumUp(table: Table, index: number, rows: number[]): Sum {
  const col = table.columns[index];
  if (col.kind === "number" && col.adds) {
    const scale = 10 ** col.decimals;
    let total = 0, count = 0, other = 0, lowest = Number.POSITIVE_INFINITY, highest = Number.NEGATIVE_INFINITY;
    for (const r of rows) {
      const n = col.keys[r];
      if (n === null) { if ((table.rows[r][index] ?? "").trim()) other++; continue; }
      // Added as whole numbers of the smallest digit, so 0.1 and 0.2 make 0.3.
      total += Math.round(n * scale);
      count++;
      if (n < lowest) lowest = n;
      if (n > highest) highest = n;
    }
    if (count) return { of: "numbers", ...(col.percent ? {} : { total: total / scale }), average: total / scale / count, lowest, highest, other };
  }
  const seen = new Set<string>();
  for (const r of rows) { const cell = (table.rows[r][index] ?? "").trim(); if (cell) seen.add(cell); }
  return { of: "values", different: seen.size };
}

/** A number of the foot, written the way the column writes its own. */
export function showNumber(col: Column, n: number, average = false): string {
  const money = !!(col.prefix || (col.suffix && !col.percent));
  const text = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: money ? col.decimals : 0, maximumFractionDigits: average ? Math.max(col.decimals, 2) : col.decimals });
  return `${n < 0 ? "−" : ""}${col.prefix}${text}${col.suffix}`;
}

/** How wide each column wants to be, in characters: its name and nine in ten of a sample of its cells fit, so one long note does not push the rest away. */
export const widths = (table: Table): number[] => table.columns.map((col, i) => {
  const sample = table.rows.slice(0, 200).map((r) => r[i]?.length ?? 0).sort((a, b) => a - b);
  const most = sample[Math.ceil(sample.length * 0.9) - 1] ?? 0;
  return Math.min(Math.max(most, col.name.length + 3, col.kind === "number" && col.adds ? 15 : 7), 42);
});

export const rowsLine = (shown: number, all: number): string => {
  const word = all === 1 ? "row" : "rows";
  return shown === all ? `${all.toLocaleString("en-US")} ${word}` : `${shown.toLocaleString("en-US")} of ${all.toLocaleString("en-US")} ${word}`;
};

const html = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const tsv = (s: string): string => /[\t\n\r"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
/** The rows shown, to paste: as a table where tables are taken, else as text with tabs, which a spreadsheet splits into cells. Words that it would run as a formula stay words. */
export function copyForms(table: Table, rows: number[]): { text: string; html: string } {
  const cells = (r: number) => table.columns.map((_, i) => plainCell(table.rows[r][i] ?? ""));
  const head = table.columns.map((c) => plainCell(c.name));
  return {
    text: [head, ...rows.map(cells)].map((r) => r.map(tsv).join("\t")).join("\n"),
    html: `<table><thead><tr>${head.map((c) => `<th>${html(c)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${cells(r).map((c) => `<td>${html(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`,
  };
}

/** The rows to draw of a long table: those in view and a few on each side. */
export function windowOf(top: number, height: number, row: number, count: number, spare = 12): [from: number, to: number] {
  const from = Math.max(0, Math.min(count, Math.floor(top / row)) - spare);
  return [from, Math.min(count, Math.ceil((top + height) / row) + spare)];
}
