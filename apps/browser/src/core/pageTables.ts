// Tables read from a web page: what the page script answered (core/pageTablesScript.ts), checked and laid out in a plain grid.
// Pure. Everything in the answer is page data: each value is checked for its kind, cut to a size, and only ever shown as text.

/** What is read at most. `bytes` keeps the script's answer under the 1 MiB an engine sends back. */
export const TABLE_LIMITS = { tables: 20, rows: 2000, cols: 60, cell: 2000, bytes: 900_000, tableBytes: 600_000, elements: 150_000, ms: 4000 } as const;

export interface PageTable {
  /** The table's caption or label, else the nearest heading above it, else "Table 1". */
  name: string;
  /** One name for each column; "Column 2" where the page gives none. */
  columns: string[];
  /** Whether the page named the columns. Without names the copies have no made-up header row. */
  header: boolean;
  /** Every row has as many cells as there are columns. */
  rows: string[][];
  /** Columns that hold numbers, drawn at the end of their cells as the page would. */
  numeric: boolean[];
  /** What the limits left out of this table. */
  cut: { rows: boolean; cols: boolean; cells: boolean };
  /** The page's own count of rows, where it says it holds more than it has drawn (a list that loads as it scrolls). */
  total?: number;
  /** How much of it was in sight when it was read. */
  seen: number;
}
export interface PageTables { url: string; tables: PageTable[]; more: number }

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : null);
const whole = (v: unknown, min: number, max: number, or: number): number => (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : or);

// Control characters (but not a line break), marks that change the reading direction, and invisible ones. The two joiners
// (U+200C, U+200D) stay: Persian words and emoji need them.
const INVISIBLE_RANGES = [[0, 9], [0xb, 0x1f], [0x7f, 0x9f], [0xad], [0x61c], [0x180e], [0x200b], [0x200e, 0x200f], [0x2028, 0x202e], [0x2060, 0x206f], [0xfeff], [0xfff9, 0xfffb], [0xe0000, 0xe007f]];
const INVISIBLE = new RegExp(`[${INVISIBLE_RANGES.map((r) => r.map((n) => `\\u{${n.toString(16)}}`).join("-")).join("")}]`, "gu");
const HALF_PAIR = /[\u{d800}-\u{dfff}]/gu;
// A fixed space inside a number groups its digits, so it stays as written; anywhere else it is an ordinary space.
const FIXED_SPACE = /(?<![0-9])[\u00a0\u202f]|[\u00a0\u202f](?![0-9])/g;

/** Page text as a clean cell: lines kept, everything invisible gone. */
export function cellText(v: unknown, max: number = TABLE_LIMITS.cell): string {
  if (typeof v !== "string") return "";
  return v.slice(0, max).replace(INVISIBLE, "").replace(HALF_PAIR, "").replace(FIXED_SPACE, " ").replace(/ {2,}/g, " ").replace(/ *\n[ \n]*/g, "\n").trim();
}
const oneLine = (v: unknown, max: number): string => cellText(v, max).replace(/\n/g, " ");

const SIGNS = "[-+\u2212]?";
const NUMBER = new RegExp(`^\\(?${SIGNS}\\s?\\p{Sc}?\\s?${SIGNS}[0-9][0-9.,'\u2019 \u00a0\u202f]*\\)?\\s?(?:%|\u2030|\\p{Sc})?$`, "u");
/** A number as people write it: a sign, a currency, grouped digits, a percent sign. */
export const isNumber = (s: string): boolean => NUMBER.test(s);

interface Cell { text: string; cols: number; rows: number; head: boolean; place: number }
interface Row { section: number; head: boolean; cells: Cell[] }

function rowOf(v: unknown): Row | null {
  const r = rec(v);
  if (!r || !Array.isArray(r.c)) return null;
  const cells = r.c.slice(0, TABLE_LIMITS.cols + 1).flatMap((c): Cell[] => {
    if (!Array.isArray(c) || typeof c[0] !== "string") return [];
    return [{ text: cellText(c[0]), cols: Math.max(1, whole(c[1], 0, 65534, 1)), rows: whole(c[2], 0, 65534, 1), head: c[3] === 1, place: whole(c[4], 1, 100_000, 0) }];
  });
  return { section: whole(r.s, 0, 100_000, 0), head: r.h === 1, cells };
}

interface Laid { head: boolean; cells: string[]; heads: string[]; title?: string }

/**
 * Lay the cells out as the page draws them. A cell that spans rows is repeated in each, so every row can be sorted or filtered on
 * its own; one that spans columns is written once, in the first (and repeated in `heads`, where it names the columns below it).
 */
function lay(rows: Row[]): { rows: Laid[]; width: number; cut: boolean } {
  const out: Laid[] = [];
  let width = 0, cut = false;
  // Numbered columns (a grid that draws only what is in sight): closed up, in the order of their numbers.
  const numbered = rows.length > 0 && rows.every((r) => r.cells.every((c) => c.place > 0));
  const order = new Map(numbered ? [...new Set(rows.flatMap((r) => r.cells.map((c) => c.place)))].sort((a, b) => a - b).map((p, i) => [p, i]) : []);
  // What a cell above still covers, for each column: its text, whether it is the cell's first column, and how many rows are left.
  let over: ({ text: string; first: boolean; rows: number } | undefined)[] = [];
  let section = -1;
  for (const row of rows) {
    if (row.section !== section) { over = []; section = row.section; }
    const cells: string[] = [], heads: string[] = [];
    const next: typeof over = [];
    const put = (col: number, text: string, first: boolean, rowsLeft: number) => {
      cells[col] = first ? text : ""; heads[col] = text;
      if (rowsLeft > 0) next[col] = { text, first, rows: rowsLeft };
      width = Math.max(width, col + 1);
    };
    over.forEach((o, col) => { if (o) put(col, o.text, o.first, o.rows - 1); });
    let at = 0;
    for (const c of row.cells) {
      if (numbered) at = order.get(c.place) ?? at;
      while (over[at]) at++;
      const down = c.rows === 0 ? rows.length : c.rows - 1;
      for (let i = 0; i < c.cols; i++, at++) {
        if (at >= TABLE_LIMITS.cols) { if (c.text) cut = true; break; }
        if (!over[at]) put(at, c.text, i === 0, down);
      }
    }
    over = next;
    const said = row.cells.filter((c) => c.text);
    const only = said.length === 1 && row.cells.length === 1 ? said[0] : undefined;
    out.push({ head: said.length > 0 && (row.head || said.every((c) => c.head)), cells, heads, ...(only && only.cols > 1 ? { title: only.text } : {}) });
  }
  return { rows: out, width, cut };
}

/** One name for each column from the header rows above it: "Home" over "Won" reads "Home Won"; the same words twice are said once. */
const nameOf = (heads: Laid[], col: number): string => {
  const parts: string[] = [];
  for (const h of heads) { const t = (h.heads[col] ?? "").replace(/\n/g, " "); if (t && parts[parts.length - 1] !== t) parts.push(t); }
  return parts.join(" ").slice(0, 200).trim();
};

function tableOf(v: unknown): (Omit<PageTable, "name"> & { name: string; own: boolean }) | null {
  const t = rec(v);
  if (!t || !Array.isArray(t.rows)) return null;
  const read = t.rows.slice(0, TABLE_LIMITS.rows).map(rowOf).filter((r): r is Row => !!r);
  const laid = lay(read);
  const gone = new Set(Array.isArray(t.gone) ? t.gone.filter((n) => typeof n === "number") : []);
  let body = laid.rows.filter((r) => r.cells.some((c) => c));

  // The rows that name the columns come first. One cell across the whole table at the top is its title, not a name for every column.
  let title = "";
  const heads: Laid[] = [];
  while (body.length) {
    const [first] = body;
    if (!first?.head) break;
    if (first.title && laid.width > 1 && !heads.length && read.length > 2) title ||= first.title;
    else heads.push(first);
    body = body.slice(1);
  }
  // Every row reads as a header: only the first can be one.
  if (!body.length && heads.length > 1) body = heads.splice(1);
  // A long table may say its column names again further down.
  const again = heads[heads.length - 1]?.cells.join("\n");
  if (again) body = body.filter((r) => !r.head || r.cells.join("\n") !== again);

  const named = Array.from({ length: laid.width }, (_, i) => nameOf(heads, i));
  const keep = named.map((_, i) => i).filter((i) => !gone.has(i) && (named[i] ? true : body.some((r) => r.cells[i])));
  const header = keep.some((i) => named[i]);
  if (!body.length || !keep.length || (keep.length < 2 && !header) || body.length + (header ? 1 : 0) < 2) return null;
  const rows = body.map((r) => keep.map((i) => r.cells[i] ?? "")).filter((r) => r.some((c) => c));
  if (!rows.length) return null;
  const total = whole(t.total, 1, 1_000_000_000, 0);
  return {
    name: oneLine(t.name, 200) || oneLine(title, 200), own: t.own === 1 || !oneLine(t.name, 200),
    columns: keep.map((i, n) => named[i] || `Column ${n + 1}`), header, rows,
    numeric: keep.map((_, n) => { const said = rows.map((r) => r[n]).filter((c): c is string => !!c); return said.length > 0 && said.filter(isNumber).length * 10 >= said.length * 8; }),
    cut: { rows: t.cut === true || t.rows.length > TABLE_LIMITS.rows, cols: laid.cut, cells: t.clipped === true },
    ...(total > read.length ? { total } : {}),
    seen: whole(t.seen, 0, 1_000_000_000, 0),
  };
}

/** The page script's answer as tables, or null when it is not one (a page that would not be read). */
export function readTables(raw: unknown): PageTables | null {
  const r = rec(raw);
  if (!r || typeof r.url !== "string" || !Array.isArray(r.tables)) return null;
  const found = r.tables.slice(0, TABLE_LIMITS.tables).map(tableOf).filter((t): t is NonNullable<typeof t> => !!t);
  const used = new Map<string, number>();
  const tables = found.map(({ own: _own, ...t }, i): PageTable => {
    const base = t.name || `Table ${i + 1}`;
    const n = (used.get(base) ?? 0) + 1;
    used.set(base, n);
    return { ...t, name: n > 1 ? `${base} (${n})` : base };
  });
  return { url: r.url.slice(0, 8192), tables, more: whole(r.more, 0, 100_000, 0) };
}

/** The table to open on: the one that fills most of what the person sees now, else the first. */
export function tableInSight(tables: readonly PageTable[]): number {
  let best = 0;
  tables.forEach((t, i) => { if (t.seen > (tables[best]?.seen ?? 0)) best = i; });
  return best;
}

const count = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
export const sizeLine = (rows: number, cols: number): string => `${count(rows, "row", "rows")}, ${count(cols, "column", "columns")}`;

/** What is missing from a table, in one or two sentences, or "" when it is all there. */
export function cutLine(t: Pick<PageTable, "cut" | "total" | "rows">): string {
  const out: string[] = [];
  const n = count(t.rows.length, "row", "rows");
  if (t.cut.rows) out.push(`This table is long, so it stops after ${n}.`);
  else if (t.total) out.push(`The page has loaded ${n} of about ${t.total.toLocaleString("en-US")}. Scroll the page to load others, then open this again.`);
  if (t.cut.cols) out.push(`Only the first ${TABLE_LIMITS.cols} columns are here.`);
  if (t.cut.cells) out.push("Some very long cells were shortened.");
  return out.join(" ");
}
