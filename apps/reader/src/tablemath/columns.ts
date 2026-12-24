// Work with a table on the page (Labs): which columns of a table hold figures, which rows are its own totals, and what the pencil
// says under a column. The check of the PDF's own total speaks only when it is sure. "Adds up" needs the sum itself; "does not
// add up" is a claim about someone's document, so one sign that the rows could be meant another way (subtotals, a discount, a
// table that goes on from the page before) and nothing is said. Pure: no DOM, no SDK. Reading figures is figures.ts.
import type { TableBox } from "../labs/tables";
import { add, at, average, compare, highest, looksLikeFigure, lowest, markIn, minus, mostPlaces, readFigures, trim, write, type Amount, type Cell, type Reading } from "./figures";

/** A table as the reader finds it. Without `spots` (a table taken from the reading view) no total is said to be wrong. */
export interface Grid { rows: readonly (readonly string[])[]; header: boolean; unsure: boolean; page: number; nth: number; box?: TableBox; spots?: readonly (readonly (TableBox | null)[])[] }
export type Op = "total" | "average" | "highest" | "lowest" | "count";
/** The PDF's own total: its row, and whether the rows above it add up to it; `off` when they do not (what is there, less what they come to). */
export interface Check { row: number; rounded: boolean; off: Amount | null }
export interface NumberColumn {
  /** Its place among the table's columns, from 0. */
  at: number;
  name: string;
  reading: Reading;
  /** One for each row of the table; "blank" above the first figure. */
  cells: Cell[];
  /** The rows added up, and the table's own total rows, which never are. */
  counted: number[];
  left: number[];
  check: Check | null;
  /** The row left out has no name that says it is a total. */
  unnamed: boolean;
  /** The rows its figures run over. */
  first: number;
  last: number;
}
export interface Range { from: number; to: number }

const tidy = (t: string | undefined): string => (t ?? "").replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim();

// ---------------------------------------------------------------- what a row is, from its words

const TOTAL = /^(?:(?:grand|overall|net|gross|sum|combined)\s)?totals?(?:\s(?:amount|sum|due|payable|costs?|prices?|value|hours|net|gross|expenses?|expenditure|spending|income|revenues?|sales|assets|liabilities|equity|budget|paid|to pay|fees?|charges?|(?:incl|excl)\S*(?:\s\S{2,5})?))?\s*(?:\([^)]{0,20}\))?\s*[:.]?$/i;
const TOTAL_ELSEWHERE = /^(?:gesamt(?:summe|betrag|preis)?|summe|insgesamt|totale(?:\sgenerale)?|total\sg[ée]n[ée]ral|totaal|suma|somme|итого|всего|合计|合計|总计|總計|कुल|jumlah|toplam|yhteensä|totalt|i alt|łącznie|razem)\s*[:.]?$/iu;
const ANY_TOTAL = /\btotals?\b/i;
const SUB = /\bsub[\s-]?totals?\b|zwischensumme|sous-total|subtotaal|subtotale|小计|小計/iu;
const FIGURED = /^(?:average|avg\.?|mean|median|min(?:imum)?|max(?:imum)?|std\.?(?:\sdev\.?)?|standard deviation|durchschnitt|moyenne|media|promedio)\b/i;
/** Rows that may be taken off, or be a part of another row, and tables that go on from elsewhere. */
const ASIDE = /\b(?:of which|thereof|incl(?:\.|udes?|uding)?|less|minus|discounts?|rebates?|deduct\w*|credits?|refunds?|deposits?|carried|brought|continued|cont'?d|balance|opening|closing|vat|gst|tax(?:es)?|memo|net|gross|profit|loss)\b|\b[bc]\/[fd]\b/i;
type RowKind = "item" | "total" | "loose" | "sub" | "figured";
/** `words`: the row's cells that are words. */
function kindOf(words: readonly string[]): RowKind {
  if (words.some((w) => SUB.test(w))) return "sub";
  if (words.some((w) => TOTAL.test(w) || TOTAL_ELSEWHERE.test(w))) return "total";
  if (words.some((w) => FIGURED.test(w))) return "figured";
  return words.some((w) => w.length <= 80 && ANY_TOTAL.test(w)) ? "loose" : "item";
}

// ---------------------------------------------------------------- which columns hold figures

/** Columns of names written in digits. */
const NAMES = /^(?:no\.?|nos\.?|nr\.?|n[°º]|#|sr\.?|s\.?\s?no\.?|sl\.?|id|ids|ref\.?|reference|code|sku|part|model|years?|fy|date|dates|day|month|week|time|page|pages?|pp?\.|phone|mobile|fax|tel\.?|zip|pin|postcode|account|acct\.?|a\/c|invoice|order|item|line|row|rank|position|pos\.?|section|clause|article|chapter|note|notes|§|hsn|sac|hsn\/sac|version)(?:\s(?:no\.?|nos\.?|nr\.?|number|#|code|id|ref\.?))?$/i;
/** Columns whose figures say how much for each, how big a share, or how much so far. */
const RATES = /[%‰]|\bper\s?cent\b|\bpercent(?:age)?\b|\brates?\b|\bshare\b|\baverage\b|\bavg\b|\bmean\b|\bratio\b|\bmargin\b|\bscore\b|\btemp(?:erature)?\b|\bage\b|\bcumulative\b|\brunning\b|\bunit (?:price|cost)\b|\b(?:price|cost|amount)?\s?(?:per|each)\b|\/\s?(?:unit|hour|hr|day|month|year|kg|each)\b/i;
const YEAR = /^(?:19|20)\d\d$/;

/** Rows at the top that name the columns, set over more than one line. */
function headRows(g: Grid): number {
  if (!g.header) return 0;
  let n = 1;
  while (n < 3 && n < g.rows.length - 2) {
    const row = g.rows[n] as readonly string[], figures = row.filter(looksLikeFigure);
    if (row.filter((t) => t.trim()).length > 1 && ((g.unsure && !figures.length) || (figures.length > 1 && figures.every((t) => YEAR.test(t.trim()))))) n++; else break;
  }
  return n;
}
const risingByOne = (a: readonly Amount[]): boolean => a.length > 2 && a.every((x, i) => !x.places && (i === 0 || x.n === (a[i - 1] as Amount).n + 1n));
const rising = (a: readonly Amount[]): boolean => a.length > 2 && a.every((x, i) => i === 0 || compare(x, a[i - 1] as Amount) > 0);

export function numberColumns(g: Grid): NumberColumn[] {
  const wide = g.rows[0]?.length ?? 0, head = headRows(g), body = g.rows.slice(head).map((r) => r.map(tidy));
  if (body.length < 2) return [];
  const names = Array.from({ length: wide }, (_, k) => g.rows.slice(0, head).map((r) => tidy(r[k])).filter(Boolean).join(" ").slice(0, 60));
  const words = body.map((r) => r.filter((t) => /\p{L}/u.test(t) && !/\d/.test(t)).concat(r.filter((t) => /\p{L}.*\d|\d.*\p{L}/u.test(t) && !looksLikeFigure(t))));
  const kinds = words.map(kindOf), hint = markIn(body.flat());
  /** Words over the first row with any figure in it are part of the heading ("in thousands"), not cells that were missed. */
  const top = body.findIndex((r) => r.some(looksLikeFigure));
  const firstUsed = names.findIndex((n, k) => n || body.some((r) => r[k]));
  return Array.from({ length: wide }, (_, k): NumberColumn | null => {
    if (NAMES.test(names[k] as string)) return null;
    // The word "Total" may stand in this very column, and a long table may name its columns again.
    const texts = body.map((r) => { const t = r[k] as string; return (names[k] && t === names[k]) || (/\p{L}/u.test(t) && !/\d/.test(t) && kindOf([t]) !== "item") ? "" : t; });
    const reading = readFigures(texts, hint);
    if (!reading) return null;
    const cells: Cell[] = [...Array.from({ length: head }, (): Cell => ({ is: "blank" })), ...reading.cells.map((c, i): Cell => (i < top ? { is: "blank" } : c))];
    const figures = (rows: readonly number[]) => rows.flatMap((r) => { const c = cells[r]; return c?.is === "figure" ? [c] : []; });
    const all = cells.flatMap((c, i) => (c.is === "figure" ? [i] : [])), first = all[0] as number, last = all.at(-1) as number;
    const plain = !reading.unit && reading.kind !== "mixed" && figures(all).every((a) => !a.places && a.n >= 0n);
    if (plain && all.every((r) => YEAR.test((g.rows[r] as readonly string[])[k]?.trim() ?? ""))) return null;
    if ((!reading.unit && reading.kind !== "mixed" && k === firstUsed && rising(figures(all))) || (plain && risingByOne(figures(all)))) return null;
    if (reading.kind === "sum" && RATES.test(names[k] as string)) reading.kind = "rate";
    const own = totalsOf({ g, head, kinds, words, cells, reading, last });
    const rows = cells.flatMap((c, i) => (c.is !== "blank" ? [i] : []));
    const left = rows.filter((r) => own.left.has(r)), counted = rows.filter((r) => !own.left.has(r));
    if (!figures(counted).length) return null;
    return { at: k, name: names[k] as string, reading, cells, counted, left, check: own.check, unnamed: own.unnamed ?? false, first, last };
  }).filter((c): c is NumberColumn => c !== null);
}

// ---------------------------------------------------------------- the PDF's own total

interface Look { g: Grid; head: number; kinds: readonly RowKind[]; words: readonly (readonly string[])[]; cells: readonly Cell[]; reading: Reading; last: number }
const abs = (n: bigint): bigint => (n < 0n ? -n : n);
const unitAt = (places: number, of: number): bigint => at({ n: 1n, places }, of);

function totalsOf(l: Look): { left: Set<number>; check: Check | null; unnamed?: boolean } {
  const { cells, head, last } = l, kindAt = (r: number): RowKind => l.kinds[r - head] ?? "item", wordsAt = (r: number) => l.words[r - head] ?? [];
  const rows = cells.flatMap((c, r) => (c.is === "figure" || c.is === "text" || c.is === "nil" ? [r] : []));
  const left = new Set(rows.filter((r) => kindAt(r) !== "item")), items = rows.filter((r) => !left.has(r));
  const none = { left, check: null };
  if (l.reading.kind !== "sum") return none;
  const marked = [...left].filter((r) => kindAt(r) === "total" || kindAt(r) === "loose");
  if (!left.size) {
    // No row says it is a total. The last one is, when it has no name among rows that do, or is exactly what the rest come to.
    const above = items.filter((r) => r < last), sum = sumOf(cells, above), own = cells[last] as Cell & Amount;
    const nameless = wordsAt(last).length === 0 && above.length > 1 && above.filter((r) => wordsAt(r).length > 0).length >= 0.8 * above.length;
    const same = sum !== null && sum.count > (nameless ? 1 : 2) && (nameless || abs(own.n) >= 100n) && compare(sum, own) === 0;
    return nameless || same ? { left: new Set([last]), check: same ? { row: last, rounded: false, off: null } : null, unnamed: true } : none;
  }
  const [row] = marked;
  if (row === undefined || marked.length > 1 || left.size > 1 || cells[row]?.is !== "figure") return none;
  const own = cells[row] as Cell & Amount, above = items.filter((r) => r < row), sum = sumOf(cells, above);
  if (!sum || sum.count < 2) return none;
  const places = Math.max(own.places, sum.places), off = at(own, places) - at(sum, places), step = unitAt(own.places, places), coarse = unitAt(mostPlaces(sum.list), places);
  // Rows under the total are something else ("of which …"), once it is known to be the total of the ones above.
  const found = (rounded: boolean) => ({ left: new Set([...left, ...rows.filter((r) => r > row)]), check: { row, rounded, off: null } });
  if (off === 0n) return found(false);
  if (abs(off) <= step && step >= coarse) {
    // One in the last place is rounding, but not in a count of a few things.
    const few = !places && !l.reading.unit && sum.list.every((a) => abs(a.n) < 1000n);
    return few ? none : found(true);
  }
  if (abs(off) <= coarse) return none;
  const sure = kindAt(row) === "total" && row === last && plainlyWrong(l, sum, own, above, { off, places, steps: [step, coarse] });
  return sure ? { left, check: { row, rounded: false, off: minus(own, sum) } } : { left, check: null };
}

function sumOf(cells: readonly Cell[], rows: readonly number[]): (Amount & { list: Amount[]; count: number }) | null {
  const list: Amount[] = [];
  for (const r of rows) { const c = cells[r] as Cell; if (c.is === "figure") list.push(c); else if (c.is === "text") return null; }
  return list.length ? { ...add(list), list, count: list.length } : null;
}

/** Whether nothing but a slip explains that the rows do not come to the total. */
function plainlyWrong({ g, head, words }: Look, sum: Amount & { list: Amount[] }, own: Amount, above: readonly number[], d: { off: bigint; places: number; steps: bigint[] }): boolean {
  if (!g.header || g.unsure || !g.box || !g.spots) return false;
  // The first table on a later page, at its top, may have begun on the page before.
  if (g.page > 1 && g.nth === 1 && g.box.y < 0.25) return false;
  if (words.some((w) => w.some((t) => ASIDE.test(t)))) return false;
  if (setIn(g, head, above)) return false;
  const v = sum.list.map((a) => at(a, d.places)), s = at(sum, d.places), t = at(own, d.places);
  if (d.steps.some((step) => abs(d.off) * 2n <= step * BigInt(v.length))) return false; // rounding, row by row
  if (s === 0n || t === 0n || s > 0n !== t > 0n || abs(s) > 2n * abs(t) || abs(t) > 2n * abs(s)) return false;
  if (v.some((x) => 2n * x === -d.off)) return false; // a row that is taken off
  // A row that is what its neighbours come to is a subtotal, and a total of the last rows alone belongs to a part of the table.
  for (let i = 0; i < v.length; i++) {
    let run = v[i] as bigint;
    for (let j = i + 1; j < v.length; j++) {
      run += v[j] as bigint;
      if ((run === t && j === v.length - 1) || (run !== 0n && (run === v[i - 1] || run === v[j + 1]))) return false;
    }
  }
  return true;
}
/** Rows whose names start at different places: some stand under others. */
function setIn(g: Grid, head: number, rows: readonly number[]): boolean {
  const spots = g.spots as NonNullable<Grid["spots"]>, k = (g.rows[0] ?? []).findIndex((_, i) => rows.some((r) => /\p{L}/u.test(g.rows[r]?.[i] ?? "")));
  if (k < 0) return false;
  const x = g.rows.flatMap((_, r) => { const b = r >= head && r <= (rows.at(-1) ?? 0) ? spots[r]?.[k] : null; return b ? [b.x] : []; });
  return Math.max(...x) - Math.min(...x) > 0.006;
}

// ---------------------------------------------------------------- what the pencil says

const OPS: Record<Reading["kind"], readonly Op[]> = { sum: ["total", "average", "highest", "lowest", "count"], rate: ["average", "highest", "lowest", "count"], mixed: ["count"] };
export const opsOf = (c: NumberColumn): readonly Op[] => OPS[c.reading.kind];
/** The operation after `op`; the first one for an operation this column does not have. */
export const nextOp = (c: NumberColumn, op: Op): Op => { const ops = opsOf(c); return ops[(ops.indexOf(op) + 1) % ops.length] as Op; };
export const opFor = (c: NumberColumn, op: Op): Op => (opsOf(c).includes(op) ? op : opsOf(c)[0] as Op);

export interface Pencilled {
  op: Op;
  /** "= 1,284.50"; what is written on the page. */
  figure: string;
  /** The figure alone, to copy. */
  bare: string;
  /** The tiny line under it. */
  note: string;
  /** The rows taken into account. */
  rows: number[];
}
const many = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;
/** The rows of a column between two rows, its own totals left out unless nothing else is there. */
export function rowsIn(c: NumberColumn, range: Range | null): number[] {
  if (!range) return c.counted;
  const [a, b] = [Math.min(range.from, range.to), Math.max(range.from, range.to)], within = (r: number) => r >= a && r <= b;
  // Rows below a total that adds up are set apart only while the whole column is meant.
  const own = new Set(c.left.filter((r) => !c.check || c.check.row === r)), rows = [...c.counted, ...c.left].sort((x, y) => x - y).filter(within);
  const items = rows.filter((r) => !own.has(r));
  return items.length ? items : rows;
}

export function pencil(c: NumberColumn, want: Op, range: Range | null = null): Pencilled {
  const op = opFor(c, want), rows = rowsIn(c, range), { hand, kind } = c.reading;
  const list = rows.flatMap((r) => { const x = c.cells[r]; return x?.is === "figure" ? [x] : []; }), missed = rows.filter((r) => c.cells[r]?.is === "text").length;
  const n = missed ? `${list.length} of ${many(list.length + missed, "figure")}` : many(list.length, "figure");
  if (!list.length) return { op, figure: "", bare: "", note: "No figures here", rows };
  if (op === "count") return { op, figure: String(list.length), bare: String(list.length), rows,
    note: `${list.length === 1 ? "figure" : "figures"}${missed ? `, ${missed} not read` : ""}${kind === "mixed" ? " in different currencies, not added up" : ""}` };
  const whole = !range, aside = whole ? c.left.length : 0;
  let shown: Amount, about = false;
  if (op === "average") { const a = averageOf(c, list); shown = a; about = !a.exact; } else shown = op === "total" ? add(list) : op === "highest" ? highest(list) : lowest(list);
  const bare = write(shown, hand), said = op === "total" ? n : `${op} of ${n}`;
  const more = whole && op === "total" && c.check ? checkWords(c, c.check) : aside ? `, ${c.unnamed ? "last" : "total"} ${aside === 1 ? "row" : "rows"} left out` : "";
  return { op, figure: `${about ? "≈" : "="} ${bare}`, bare, note: `${said}${more}`, rows };
}
function checkWords(c: NumberColumn, k: Check): string {
  if (!k.off) return k.rounded ? ", adds up but for rounding" : ", adds up";
  const { n, places } = k.off;
  return `. The total here is ${write({ n: abs(n), places }, { ...c.reading.hand, paren: false })} ${n > 0n ? "more" : "less"}`;
}

/** As many decimals as the figures have, or two; money is never shown with one. */
function averageOf(c: NumberColumn, list: readonly Amount[]): Amount & { exact: boolean } {
  const most = mostPlaces(list), money = !!c.reading.unit && c.reading.kind === "sum", big = money && !most && abs(add(list).n) >= 100n * BigInt(list.length);
  const a = average(list, most > 2 ? most : big ? 0 : 2), short = trim(a, most);
  return { ...(money && short.places === 1 ? a : short), exact: a.exact };
}

const NAMED: Record<Op, string> = { total: "Total", average: "Average", highest: "Highest", lowest: "Lowest", count: "How many" };
/** The same for a screen reader: "Price. Total 1,284.50, 8 figures, adds up." */
export function spoken(c: NumberColumn, p: Pencilled): string {
  const name = columnName(c);
  if (!p.bare) return `${name}. ${p.note}.`;
  const note = p.op === "total" || p.op === "count" ? p.note : p.note.replace(/^\w+ of /, "");
  return p.op === "count" ? `${name}. ${p.bare} ${note}.` : `${name}. ${NAMED[p.op]}${p.figure.startsWith("≈") ? " about" : ""} ${p.bare}, ${note}.`;
}
export const columnName = (c: NumberColumn): string => c.name || `Column ${c.at + 1}`;

/** The column's figures in words, for the list and the dialog. `short`: the first of them alone. */
export function columnLine(c: NumberColumn, short = false): { name: string; text: string } {
  const [first, second] = opsOf(c).map((op) => pencil(c, op)), name = columnName(c);
  const said = (p: Pencilled) => `${NAMED[p.op].toLowerCase()} ${p.figure.startsWith("≈") ? "about " : ""}${p.bare}`;
  if (!first || first.op === "count") return { name, text: first ? `${first.bare} ${first.note}` : "" };
  if (short) return { name, text: said(first) };
  const lead = second && second.op !== "count" && first.op === "total" ? `${said(first)}, ${said(second)}` : said(first);
  return { name, text: `${lead}, ${first.op === "total" ? first.note : first.note.replace(/^\w+ of /, "")}` };
}
