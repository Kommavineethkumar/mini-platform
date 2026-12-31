// Files out and in. Out: one table a spreadsheet opens, safe from cells that would run as formulas. In: a CSV file this app made,
// or a simple one from a bank (a date, a description and an amount), read into rows with a reason for every row that is left
// out. The files other money apps and banks write in forms of their own are read by tools.ts, ofx.ts and qif.ts; what any of them
// means is decided here, and matching it with what is already kept is importPlan.ts. Pure.
import { otherMoney } from "@mini/bring/columns";
import { NOTE_MAX, type Book, categoryName, type Entry, newestFirst, signed } from "./book";
import { currencyOf, isCurrency } from "@mini/types/currencies";
import { makeDay, monthFromWord } from "./days";
import { oneLine, ownMarks, WHAT_MAX } from "./entryText";
import { type Cash, decimalsOf, decimalsToShow, readDigits } from "./money";
import { isOfx, readOfx } from "./ofx";
import { isQif, readQif } from "./qif";
import type { LeftReason, RawFile, Way } from "./rawRows";
import { notThese, readTool } from "./tools";

export type { LeftReason } from "./rawRows";

// ------------------------------------------------------------------ out

const HEADER = ["Date", "Description", "Category", "Amount spent", "Currency", "Note"];
/** One more column, only where money that came in is written down: "Amount spent" still adds up to what was spent. */
const MONEY_IN = "Money in";
/** A cell that starts like this can run as a formula in a spreadsheet. An apostrophe in front keeps it text. */
const FORMULA = /^'*[=+\-@\t\r]/;

const textCell = (text: string): string => `"${(FORMULA.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
const unguard = (text: string): string => (/^''*[=+\-@\t\r]/.test(text) ? text.slice(1) : text);

/** The entries as a CSV file, oldest first. Money back has a minus, so the column adds up to the total. */
export const toCsv = (entries: readonly Entry[], book: Book): string => csvOf([csvRows(entries, book)]);
/** The rows of some entries, the oldest first. `income`: what came in on those days, for a file that has the column for it. */
export function csvRows(entries: readonly Entry[], book: Book, income?: readonly Entry[]): string {
  const { cash } = book, came = new Set(income), money = (e: Entry): string => (signed(e) / 10 ** cash.scale).toFixed(decimalsToShow(e.amount, cash));
  return (income ? [...entries, ...income].sort(newestFirst) : [...entries]).reverse().map((e) => `${[
    e.date, textCell(e.what), came.has(e) ? "" : textCell(categoryName(book, e.cat)), came.has(e) ? "" : money(e), cash.code, textCell(e.note ?? ""), ...(income ? [came.has(e) ? money(e) : ""] : []),
  ].join(",")}\r\n`).join("");
}
/** A file of such rows. A byte-order mark comes first, so a spreadsheet reads accents and currency signs as they are. */
export const csvOf = (rows: readonly string[], withIncome = false): string => `\uFEFF${[...HEADER, ...(withIncome ? [MONEY_IN] : [])].join(",")}\r\n${rows.join("")}`;

// ------------------------------------------------------------------ in: cells

interface Line { line: number; cells: string[] }

/** What stands between the cells: comma, semicolon, tab or bar. The one that gives columns for a day and an amount, else the one there is most of in a line. */
function separatorOf(text: string): string {
  const top = text.split("\n", 40), head = top.map((l) => l.replace(/"(?:[^"]|"")*"/g, ""));
  const count = (d: string): number => Math.max(...head.map((l) => l.split(d).length));
  const all = [",", ";", "\t", "|"].sort((a, b) => count(b) - count(a));
  return all.find((d) => readCells(top.join("\n"), d).some((l) => usable(columnsOf(l.cells)))) ?? all[0] ?? ",";
}

/**
 * Whether the quotation mark at `at` opens a cell. One that never closes, or that closes rows further on in the middle of a cell,
 * is a stray mark in the text (`"THE GRILL,12.50`): taken as an opening one, it would swallow every row up to the next mark.
 */
function opensCell(text: string, at: number, between: string): boolean {
  let end = text.indexOf('"', at + 1);
  while (end >= 0 && text.charAt(end + 1) === '"') end = text.indexOf('"', end + 2);
  if (end < 0) return false;
  const row = text.indexOf("\n", at);
  if (row < 0 || end < row) return true;
  const after = /^[ \r]*(.?)/s.exec(text.slice(end + 1, end + 40))?.[1] ?? "";
  return !after || after === "\n" || after === between;
}

/** Splits a CSV text into rows of cells (RFC 4180 quotes). Blank rows are dropped. */
function readCells(text: string, between: string): Line[] {
  const out: Line[] = [];
  let cells: string[] = [], cell = "", quoted = false, line = 1, from = 1;
  const endRow = (): void => {
    cells.push(cell);
    // ="0123" is how some banks keep a spreadsheet from changing a cell.
    if (cells.some((c) => c.trim())) out.push({ line: from, cells: cells.map((c) => c.trim().replace(/^="([^"]*)"$/, "$1")) });
    cells = [];
    cell = "";
  };
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i);
    if (c === "\n") line++;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text.charAt(i + 1) === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && /^\s*=?$/.test(cell) && opensCell(text, i, between)) { quoted = true; cell = ""; }
    else if (c === between) { cells.push(cell); cell = ""; }
    else if (c === "\n") { endRow(); from = line; }
    else cell += c;
  }
  endRow();
  return out;
}

// ------------------------------------------------------------------ in: columns

type Column = "date" | "what" | "amount" | "debit" | "credit" | "kind" | "category" | "currency" | "note" | "status";
/** Column names, the best first. A name also counts when the header starts with it ("Amount (INR)"). */
const NAMES: Record<Column, readonly string[]> = {
  date: ["transaction date", "txn date", "tran date", "trans. date", "trans date", "date", "posting date", "posted date", "booking date", "completed date", "started date", "buchungstag", "buchungsdatum", "buchung", "datum", "fecha", "data contabile", "data operazione", "data", "dato", "dateop", "bokforingsdag", "value date", "日付", "取引日", "お取引日", "年月日", "日期", "交易日期", "거래일", "거래일자", "거래일시"],
  what: ["description", "transaction description", "details", "transaction details", "narration", "narrative", "particulars", "transaction remarks", "payee", "merchant", "partner name", "name", "what", "title", "memo", "text", "reference", "verwendungszweck", "vorgang/verwendungszweck", "buchungstext", "beschreibung", "concepto", "descripcion", "libelle", "descrizione", "descricao", "naam/omschrijving", "naam tegenpartij", "omschrijving", "tekst", "摘要", "内容", "お取引内容", "적요", "내용"],
  amount: ["amount spent", "amount", "transaction amount", "txn amount", "betrag", "importe", "montant", "importo", "valor", "bedrag", "belopp", "beløb", "umsatz", "sum", "value", "gross", "金額", "거래금액"],
  debit: ["debit", "withdrawal", "withdrawals", "paid out", "money out", "out", "spent", "dr amount", "dr", "dr.", "soll", "belastung", "lastschrift", "dare", "debito", "cargo", "cargos", "uscite", "saida", "saidas", "出金", "出金額", "出金金額", "お支払金額", "支出", "출금", "출금액", "출금금액"],
  credit: ["credit", "deposit", "deposits", "paid in", "money in", "in", "cr amount", "cr", "cr.", "haben", "gutschrift", "avere", "credito", "abono", "abonos", "entrate", "entrada", "entradas", "入金", "入金額", "入金金額", "お預り金額", "收入", "입금", "입금액", "입금금액"],
  kind: ["cr/dr", "dr/cr", "debit/credit", "credit/debit", "soll/haben", "af bij", "af/bij", "type", "transaction type"],
  category: ["category", "kategorie", "categoria", "categorie"],
  currency: ["currency", "ccy", "wahrung", "moneda", "devise"],
  note: ["note", "notes"],
  status: ["status", "state", "transaction status", "payment status"],
};
/** What a status says of a payment that took no money in the end. One that is pending did, or will. */
const NOT_PAID = /^(?:(?:payment|transaction) )?(?:failed|failure|declined|rejected|reverted|reversed|cancell?ed|voided|expired|unsuccessful)$/i;

const plain = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
/** The names as a header is looked at: Korean letters come apart in it too. */
const KNOWN = Object.fromEntries(Object.entries(NAMES).map(([col, names]) => [col, names.map(plain)])) as Record<Column, string[]>;

function columnsOf(header: readonly string[]): Partial<Record<Column, number>> {
  const cells = header.map((h) => plain(h).replace(/ ?\/ ?/g, "/"));
  const out: Partial<Record<Column, number>> = {};
  const taken = new Set<number>();
  // "Debit/Credit" is one column that says which way the money went, so it is looked for before "Debit".
  for (const col of ["kind", "date", "debit", "credit", "amount", "what", "category", "currency", "note", "status"] as const) {
    const exact = KNOWN[col].map((n) => cells.indexOf(n)).find((i) => i >= 0 && !taken.has(i));
    const starts = KNOWN[col].filter((n) => n.length > 3 && col !== "kind").map((n) => cells.findIndex((c, i) => !taken.has(i) && new RegExp(`^${n}\\b(?! card)`).test(c))).find((i) => i >= 0);
    const at = exact ?? starts;
    if (at !== undefined) { out[col] = at; taken.add(at); }
  }
  return out;
}

const usable = (c: Partial<Record<Column, number>>): boolean => c.date !== undefined && (c.amount !== undefined || c.debit !== undefined);

/** How many rows are looked at for what a column holds. */
const LOOK_AT = 300;
/** The column that says most in words, for a file that does not name one: what is the same in every row counts once, an account's number hardly, and a single letter, which is a mark, not at all. */
function wordsColumn(rows: readonly (readonly string[])[], taken: readonly (number | undefined)[]): number | undefined {
  const some = rows.slice(0, LOOK_AT), says = (some[0] ?? []).map((_c, i) => (taken.includes(i) ? 0 : [...new Set(some.map((r) => r[i] ?? ""))].reduce((n, c) => { const letters = c.match(/\p{L}/gu)?.length ?? 0; return letters > 1 ? n + letters : n; }, 0)));
  const most = Math.max(0, ...says);
  return most ? says.indexOf(most) : undefined;
}

/**
 * A file without column names: the first column of days, and the first of numbers (one with decimals, if there is one, as a cheque or
 * a reference has a number too). `next`: the row after it, to pass over a column that counts the rows.
 */
function columnsByContent(cells: readonly string[], cash: Cash, next?: readonly string[]): Partial<Record<Column, number>> {
  const date = cells.findIndex((c) => dateParts(c) !== null);
  const number = (c: string, i: number): boolean => i !== date && readSigned(c, { code: "USD", scale: 3 }) !== null && /\d/.test(c) && !(next && /^\d+$/.test(c) && Number(next[i]) === Number(c) + 1);
  const decimals = decimalsOf(cash) === 3 ? /[.,]\d{2,3}(?!\d)/ : /[.,]\d\d(?!\d)/;
  const exact = cells.findIndex((c, i) => number(c, i) && decimals.test(c)), amount = exact < 0 ? cells.findIndex(number) : exact;
  return date < 0 || amount < 0 ? {} : { date, amount };
}

/**
 * The amount in a file without column names that also has what was in the account before and after each payment (ABN AMRO's text
 * file has): the column that makes one of two others into the other, in every row. Of the two that can be added either way, the one
 * before is where the row beside it ended, or stands right in front of the one after.
 */
function betweenBalances(rows: readonly (readonly string[])[], cash: Cash): number | undefined {
  const value = (c: string | undefined): number | null => { const r = c === undefined || !/\d/.test(c) || dateParts(c) ? null : readSigned(c, cash); return r && (r.minus ? -r.minor : r.minor); };
  const table = rows.filter((r) => r.some((c) => dateParts(c) !== null)).slice(0, LOOK_AT).map((r) => r.map(value)), [first = []] = table;
  const columns = first.flatMap((_v, i) => (table.every((r) => typeof r[i] === "number") ? [i] : []));
  let best: { amount: number; score: number } | undefined;
  for (const amount of columns) for (const from of columns) for (const to of columns) {
    if (amount === from || amount === to || from === to || !table.some((r) => r[amount]) || !table.every((r) => Number(r[from]) + Number(r[amount]) === r[to])) continue;
    const score = 2 * table.filter((r, i) => r[to] === table[i + 1]?.[from] || r[from] === table[i + 1]?.[to]).length + (to === from + 1 ? 1 : 0);
    if (!best || score > best.score) best = { amount, score };
  }
  return best?.amount;
}

// ------------------------------------------------------------------ in: days and amounts

type DateParts = { date: string | null } | { a: number; b: number; year: number };

/** A day as files write it. `03/12/2026` comes back as its parts: which one is the month is a question for the whole file. */
function dateParts(cell: string): DateParts | null {
  const t = cell.replace(/,?[T ]\d{1,2}:\d\d.*$/, "").trim().replace(/^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,? (?=.*\d{4}$)/i, "").replace(/^(\d{1,2})(?:st|nd|rd|th)(?= )|(?<=^[A-Za-z]{3,9}\.? \d{1,2})(?:st|nd|rd|th)(?=,? )/i, "$1");
  // Two digits: 99 has been, and 70 is the first year an entry can be in.
  const full = (y: string): number => (y.length === 2 ? (Number(y) >= 70 ? 1900 : 2000) + Number(y) : Number(y));
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t) ?? /^((?:19|20)\d\d)(\d\d)(\d\d)$/.exec(t) ?? /^(\d{4})[年년] ?(\d{1,2})[月월] ?(\d{1,2})[日일]$/.exec(t);
  if (m) return { date: makeDay(Number(m[1]), Number(m[2]), Number(m[3])) };
  m = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d\d)$/.exec(t);
  if (m) {
    const a = Number(m[1]), b = Number(m[3]), year = full(m[4] ?? "");
    // With points between, the day comes first wherever it is written.
    return m[2] === "." ? { date: makeDay(year, b, a) } : { a, b, year };
  }
  m = /^(\d{1,2})[-/ ]([A-Za-z]{3,9})\.?,?[-/ ](\d{4}|\d\d)$/.exec(t);
  if (m) { const month = monthFromWord(m[2] ?? ""); return month ? { date: makeDay(full(m[3] ?? ""), month, Number(m[1])) } : null; }
  m = /^([A-Za-z]{3,9})\.? (\d{1,2}),? (\d{4})$/.exec(t);
  if (m) { const month = monthFromWord(m[1] ?? ""); return month ? { date: makeDay(Number(m[3]), month, Number(m[2])) } : null; }
  return null;
}

/** Words and letters for which way the money went: "S" and "H" are Soll and Haben, "Af" and "Bij" are Dutch, the last are Chinese. */
const OUT = /^(?:debit|dr|d|expenses?|withdrawals?|outflow|outgoing|(?:money |paid )?out|soll|s|af|支出)\.?$/i, INTO = /^(?:credit|cr|c|income|deposits?|inflow|incoming|(?:money |paid )?in|haben|h|bij|收入)\.?$/i;
/** Which way the money went, when the cell is only that word. */
const wayOf = (cell: string): Way | undefined => (OUT.test(cell) ? "debit" : INTO.test(cell) ? "credit" : undefined);

/** A column nothing names (some banks leave its name out) that says for every row which way the money went, and says both. */
function wayColumn(rows: readonly (readonly string[])[], taken: readonly number[]): number {
  const [first = []] = rows;
  return first.findIndex((_c, i) => { const ways = new Set(taken.includes(i) ? [] : rows.map((r) => wayOf(r[i] ?? ""))); return ways.size === 2 && !ways.has(undefined); });
}

/** An amount without what this currency is called in letters: "120,00 kr", "Rp50.000", "-RM 12.00". */
function withoutName(cell: string, cash: Cash): string {
  const t = cell.trim(), low = t.toLowerCase(), { exact, loose } = ownMarks(cash);
  const from = /^[-+(\s]*/.exec(t)?.[0].length ?? 0, to = t.length - (/[-)\s]*$/.exec(t)?.[0].length ?? 0);
  for (const m of [...exact, ...loose].map((x) => x.toLowerCase()).sort((a, b) => b.length - a.length)) {
    if (low.startsWith(m, from) && /^[\s(+-]*[\d.,]/.test(t.slice(from + m.length))) return t.slice(0, from) + t.slice(from + m.length);
    // "500/-" ends in a mark, not in a minus.
    for (const at of [t.length, to]) if (low.slice(0, at).endsWith(m) && /\d\s*$/.test(t.slice(0, at - m.length))) return t.slice(0, at - m.length) + t.slice(at);
  }
  return t;
}

/** An amount as files write it: -12.50, (12.50), 12.50-, +5, ₹1,200.00, 40.00 DR. Its sign, when there is one, is kept. 0 is 0. */
function readSigned(cell: string, cash: Cash): { minor: number; minus: boolean; way?: Way } | null {
  const way = wayOf(/(?:^|[\d\s])(cr|dr)\.?$/i.exec(cell)?.[1] ?? "");
  const t = withoutName(cell.replace(/(cr|dr)\.?$/i, "").replace(/−/g, "-"), cash).replace(/(?<![\d.,])(rs\.?|[A-Z]{3})(?![A-Za-z])|(?<=\d)\s*[A-Z]{3}$|[\p{Sc}\s]/giu, "");
  const inside = /^(?:-(.*)|\+(.*)|\((.*)\)|(.*)-)$/.exec(t);
  const digits = (inside ? inside.slice(1).find((g) => g !== undefined) : t) ?? "";
  const minus = !!inside && inside[2] === undefined;
  const r = readDigits(digits, cash);
  const minor = "minor" in r ? r.minor : r.problem === "zero" ? 0 : null;
  return minor === null ? null : { minor, minus, ...(way ? { way } : {}) };
}

/** Whether an amount says that it is in other money than the app's: "€5.00", "USD 5.00". */
function inOtherMoney(cell: string, cash: Cash): boolean {
  const text = cell.normalize("NFKC"), sign = /\p{Sc}/u.exec(text)?.[0], { symbol } = currencyOf(cash.code);
  const code = /(?:^|[\s\d])([A-Z]{3})(?=$|[\s\d(-])/.exec(text)?.[1];
  // "A$5" and "US$5" name one of the dollars.
  const dollars = /([A-Z]{1,2})\$/.exec(text)?.[0];
  return (sign !== undefined && !symbol.includes(sign)) || (isCurrency(code) && code !== cash.code) || (dollars !== undefined && dollars !== symbol && !cash.code.startsWith(dollars.slice(0, -1)));
}

/** The amounts of a file this app made: a point for the decimals, never a separator for thousands. A spreadsheet that saved it again may have made the point a comma: "12,5". */
function readOwn(cell: string, cash: Cash): ReturnType<typeof readSigned> {
  const m = /^(-?)(\d{1,10})(?:\.(\d{1,3}))?$/.exec(cell.replace(/,(?=\d{1,2}$)/, "."));
  if (!m || /[1-9]/.test((m[3] ?? "").slice(cash.scale))) return null;
  return { minor: Number(m[2]) * 10 ** cash.scale + Number((m[3] ?? "").slice(0, cash.scale).padEnd(cash.scale, "0") || "0"), minus: m[1] === "-" };
}

/**
 * The amounts of a file this app made that a spreadsheet saved again, as this app writes them. One set to German or French puts semicolons
 * between the cells and a comma before the decimals; others group thousands, or put brackets round what is below 0. What could be read in
 * two ways stays as it is, and the row is then left out with its reason.
 */
function ownAgain(cells: readonly string[], between: string, { scale }: Cash): (cell: string) => string {
  const cents = scale ? `(?:,\\d{1,${scale}})` : "(?!)", commas = between === ";" && cells.some((c) => new RegExp(`\\d${cents}\\)?$`).test(c.trim()));
  const groups = commas ? new RegExp(`^(?:\\d+|\\d{1,3}(?:\\.\\d{3})+)${cents}?$`) : /^\d{1,3}(?:,\d{2,3})*,\d{3}(?:\.\d{1,3})?$|^\d+(?:\.\d{1,3})?$/;
  return (cell) => {
    const m = /^(?:([-−])?([\d.,'’\s]*\d)|\(([\d.,'’\s]*\d)\))$/.exec(cell.trim()), digits = (m?.[2] ?? m?.[3] ?? "").replace(/['’\s]/g, "");
    // Between semicolons, or with three decimals, "1,250" is a thousand, or one and a quarter with a comma.
    if (!groups.test(digits) || (!commas && (between === ";" || scale === 3) && /^\d+,\d{3}$/.test(digits))) return cell;
    return `${m?.[1] || m?.[3] ? "-" : ""}${commas ? digits.replaceAll(".", "").replace(",", ".") : digits.replaceAll(",", "")}`;
  };
}

// ------------------------------------------------------------------ in: the file

/** Choices the person can make when a file can be read in two ways. Left out: the likelier one. */
export interface FileChoices { dayFirst?: boolean; spentHasMinus?: boolean; /** Whether categories they made in another app are made here too. Left out: they are. */ theirCategories?: boolean }

export interface FileRow {
  line: number; date: string; amount: number; back: boolean; what: string; category: string; note: string;
  /** A wider name for the category, and the name that becomes one here when neither is there yet. */
  wider?: string; makes?: string;
  /** The bank's own id for this payment, shortened. */
  ref?: string;
  /** What else the row says. */
  others?: string[];
}
export interface LeftRow { line: number; reason: LeftReason; text: string }

export interface FileRead {
  /** Made by this app. */
  own: boolean;
  /** The app whose file it is, when that is known. */
  from?: string;
  /** Its categories are made here when they are missing: they are the person's own, not a bank's. */
  makes: boolean;
  rows: FileRow[];
  /** Money that came in. These rows are in `left` too, for whoever only wants what was spent. */
  came: FileRow[];
  left: LeftRow[];
  dayFirst: boolean;
  /** A number above 12 in a date settles which one is the day. */
  daySettled: boolean;
  /** Every date in the file reads as a real day either way, so the person should look. An example of how one was read. */
  dayFirstUnclear: { text: string; date: string } | null;
  spentHasMinus: boolean;
  /** The file has amounts with a minus and without, and nothing in it says which are money spent. */
  signsMixed: boolean;
}

export const ROWS_MAX = 10_000;
export const FILE_MAX = 3_000_000;
const HEADER_WITHIN = 30;

const tooMany = (n: number): string => `This file has ${n} rows. Up to ${ROWS_MAX} can be imported at once, so split it, for example by year.`;

export function readFile(text: string, cash: Cash, choices: FileChoices = {}): FileRead | { help: string } {
  if (text.length > FILE_MAX) return { help: "This file is too large to read at once. Split it, for example by year, and import the parts." };
  if (text.includes("\u0000")) return { help: "This file can’t be read. In your bank or spreadsheet, choose CSV when you save it." };
  if (!text.trim()) return { help: "This file is empty." };
  const kind = isOfx(text) ? readOfx(text) : isQif(text) ? readQif(text) : null;
  if (kind) return kind.rows.length ? decide(kind, false, cash, choices) : { help: "There are no payments in this file. When you export it, choose an account and the days you want." };
  const clean = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n"), separator = separatorOf(clean), lines = readCells(clean, separator);
  if (!lines.length) return { help: "This file is empty." };
  const none = notThese(lines);
  if (none) return { help: none };
  const tool = readTool(lines);
  if (tool) return tool.rows.length ? decide(tool, false, cash, choices) : { help: "There are no payments in this file." };
  const at = lines.slice(0, HEADER_WITHIN).findIndex((l) => usable(columnsOf(l.cells)));
  let col = at >= 0 ? columnsOf(lines[at]?.cells ?? []) : {};
  let data = lines.slice(at + 1), signed = false;
  if (at < 0) {
    const first = lines.slice(0, HEADER_WITHIN).findIndex((l) => usable(columnsByContent(l.cells, cash)));
    if (first < 0) return { help: "No columns for a date and an amount were found. The file needs a date, a description and an amount in each row." };
    col = columnsByContent(lines[first]?.cells ?? [], cash, lines[first + 1]?.cells);
    data = lines.slice(first);
    const rows = data.map((l) => l.cells), between = betweenBalances(rows, cash), money = (rows[0] ?? []).findIndex((_c, i) => rows.every((r) => isCurrency(r[i])));
    if (between !== undefined) { col.amount = between; signed = true; }
    if (money >= 0) col.currency = money;
  }
  const own = at >= 0 && plain(lines[at]?.cells[col.amount ?? -1] ?? "") === "amount spent";
  const cell = (l: Line, c: Column): string => l.cells[col[c] ?? -1] ?? "";
  const mine = (t: string): string => (own ? unguard(t) : t);
  // A file can say in words which way money went: a column of "Debit" and "Credit", or "120.00 CR". A payment type like "Direct
  // debit" is neither.
  // A minus says it already.
  const unsigned = !own && col.debit === undefined && !data.some((l) => readSigned(cell(l, "amount"), cash)?.minus);
  const unnamed = unsigned && !data.some((l) => wayOf(cell(l, "kind"))) ? wayColumn(data.map((l) => l.cells), Object.values(col).filter((i) => i !== col.kind)) : -1;
  if (unnamed >= 0) col.kind = unnamed;
  if (col.what === undefined) { const at = wordsColumn(data.map((l) => l.cells), Object.values(col)); if (at !== undefined) col.what = at; }
  const words = data.map((l) => cell(l, "kind")).filter(Boolean);
  // Beside "Income" and "Expense" there can be a third word, like "Transfer" or "Fee". Without a minus anywhere, the two still say it.
  const ways = new Set(words.map(wayOf)), kindColumn = words.length > 0 && (!ways.has(undefined) || (unsigned && ways.has("debit") && ways.has("credit")));
  const moves = kindColumn && words.some((w) => /^expenses?$/i.test(w));
  const split = col.debit !== undefined;
  // "Amount (USD)" says it for every row.
  const header = lines[at]?.cells ?? [], otherHead = !own && (split ? ["debit", "credit"] as const : ["amount"] as const).some((c) => otherMoney(header[col[c] ?? -1] ?? "", cash.code, currencyOf(cash.code).symbol, isCurrency));
  const paid = own ? ownAgain(data.flatMap((l) => [cell(l, "amount"), cell(l, "credit")]), separator, cash) : (c: string): string => c;
  const rows = data.map((l) => ({
    ...(otherHead ? { skip: "currency" as const } : !own && NOT_PAID.test(cell(l, "status")) ? { skip: "failed" as const } : moves && /^transfers?$/i.test(cell(l, "kind")) ? { skip: "move" as const } : {}), line: l.line, date: cell(l, "date"), amount: paid(cell(l, split ? "debit" : "amount")), ...(split || own ? { into: paid(cell(l, "credit")) } : {}), ...(kindColumn ? { way: wayOf(cell(l, "kind")) } : {}),
    what: mine(cell(l, "what")), category: mine(cell(l, "category")), currency: cell(l, "currency"), note: own ? unguard(cell(l, "note")) : "",
    ...(own ? {} : { others: l.cells.filter((c, i) => i !== col.what && c.length > 1 && /\p{L}/u.test(c)) }),
  }));
  return decide({ rows, theirs: own, signs: own ? "plus" : signed ? "minus" : split ? "split" : kindColumn ? "way" : "ask" }, own, cash, choices);
}

/** The bank's id as a short mark: only whether two are the same matters, and an account number has no place in what is kept. */
function shortRef(ref: string): string {
  const hash = (seed: number): string => { let h = seed; for (let i = 0; i < ref.length; i++) h = Math.imul(h ^ ref.charCodeAt(i), 0x01000193); return (h >>> 0).toString(36); };
  return `${hash(0x811c9dc5)}.${hash(0x2f0b4a17)}`;
}

/** What the rows mean: which number is the month, which amounts are money spent, and why a row is left out. */
function decide(file: RawFile, own: boolean, cash: Cash, choices: FileChoices): FileRead | { help: string } {
  const data = file.rows;
  if (data.length > ROWS_MAX) return { help: tooMany(data.length) };

  // Which of 03/12 is the month: a number above 12 anywhere in the file settles it.
  const slashed = data.flatMap((l) => { const p = dateParts(l.date); return p && "a" in p ? [{ ...p, text: l.date }] : []; });
  const firstOver = slashed.some((p) => p.a > 12), secondOver = slashed.some((p) => p.b > 12);
  const settled = firstOver !== secondOver;
  const dayFirst = settled ? firstOver : choices.dayFirst ?? file.dayFirst ?? cash.code !== "USD";
  const dayFrom = (p: DateParts | null): string | null => (!p ? null : "date" in p ? p.date : dayFirst ? makeDay(p.year, p.b, p.a) : makeDay(p.year, p.a, p.b));

  // Which sign is money spent: with only one kind of amount all of it is; with both, the kind there is more of.
  const read = (c: string): ReturnType<typeof readSigned> => (own ? readOwn(c, cash) : readSigned(c, cash));
  const asks = file.signs === "ask";
  const signs = asks ? data.map((l) => read(l.amount)).filter((r) => r && r.minor > 0) : [];
  const minus = signs.filter((r) => r?.minus).length, plus = signs.length - minus;
  const byWay = file.signs === "way" || signs.some((r) => r?.way);
  const signsMixed = asks && !byWay && minus > 0 && plus > 0;
  const spentHasMinus = file.signs === "minus" || (signsMixed ? choices.spentHasMinus ?? minus >= plus : minus > 0);

  const rows: FileRow[] = [], came: FileRow[] = [], left: LeftRow[] = [];
  for (const l of data) {
    const what = oneLine(l.what, WHAT_MAX);
    const drop = (reason: LeftReason, about: string): void => { left.push({ line: l.line, reason, text: oneLine(about, 60) }); };
    if (l.skip) { drop(l.skip, what || l.category || l.date); continue; }
    const date = dayFrom(dateParts(l.date));
    if (!date) { drop("date", l.date || what); continue; }
    const currency = l.currency.toUpperCase();
    if ((isCurrency(currency) && currency !== cash.code) || (!own && [l.amount, l.into ?? ""].some((c) => inOtherMoney(c, cash)))) { drop("currency", what); continue; }
    const row = (amount: number, back: boolean): FileRow => ({
      line: l.line, date, amount, back, what, category: l.category ?? "", note: oneLine(l.note ?? "", NOTE_MAX),
      ...(l.wider ? { wider: l.wider } : {}), ...(l.makes ? { makes: l.makes } : {}), ...(l.ref ? { ref: shortRef(l.ref) } : {}), ...(l.others ? { others: l.others.map((c) => oneLine(c, WHAT_MAX)) } : {}),
    });
    let amount: number, spent: boolean;
    // A file of our own has what came in in a column of its own. A row that a person filled in both says two things.
    const ownIn = own ? read(l.into ?? "") : null;
    if (ownIn?.minor && !ownIn.minus) {
      came.push(row(ownIn.minor, false));
      drop("in", what);
      if (!l.amount.trim() || read(l.amount)?.minor === 0) continue;
    }
    if (file.signs === "split") {
      const out = read(l.amount), into = read(l.into ?? "");
      if (!out?.minor && !into) { drop(out ? "zero" : "amount", l.amount || what); continue; }
      amount = out?.minor || into?.minor || 0;
      spent = !!out?.minor;
    } else {
      const r = read(l.amount);
      if (!r) { drop("amount", l.amount || what); continue; }
      amount = r.minor;
      spent = file.signs === "plus" ? !r.minus : file.signs === "minus" ? r.minus : byWay ? (l.way ?? r.way) !== "credit" : signsMixed ? r.minus === spentHasMinus : true;
    }
    if (amount === 0) { drop("zero", what); continue; }
    const back = !spent && (own || l.refund === true);
    if (!spent && !back) { came.push(row(amount, false)); drop("in", what); continue; }
    rows.push(row(amount, back));
  }
  const sample = !settled && slashed.length ? slashed.find((p) => p.a !== p.b) : undefined;
  const sampleDay = sample ? dayFrom(sample) : null;
  return {
    own, ...(file.from ? { from: file.from } : {}), makes: file.theirs === true && (own || choices.theirCategories !== false), rows, came, left, dayFirst, daySettled: settled,
    dayFirstUnclear: sample && sampleDay ? { text: sample.text, date: sampleDay } : null, spentHasMinus, signsMixed,
  };
}
