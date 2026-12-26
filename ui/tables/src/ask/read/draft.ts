// What has been understood of a typed question so far, and the small things every step of the reading asks of it: which column a
// mark means here, which one the money is in, what "how many orders" counts.
import type { Every, Filter, Measure, Question, Sheet } from "../../types";
import { keysOf, NUMBER, once } from "../cells";
import { canAdd, canAverage } from "../fits";
import { MONEY_ROW, ROW } from "../lexicon";
import { Line, plain } from "../line";
import { isId, isLevel, isLostMoney, isMoneyColumn, isRowNumber, isWho, single, splitName, spread } from "../names";
import { namedInFull } from "../vocabulary";
import { UNIT, unitOf } from "./words";

export class Draft {
  line = new Line();
  /** Something could have been meant another way, or had to be guessed. */
  doubt = false;
  measure: Measure | null = null;
  by: Question["by"] | null = null;
  order: Question["order"];
  top: number | undefined;
  share = false;
  mark: string[] | null = null;
  pick: Question["pick"];
  groupsWhere: Question["groupsWhere"];
  /** "Then keep only results over 100", until the figure is known and with it how far "over" goes. */
  results: ((step: number) => NonNullable<Question["groupsWhere"]>) | null = null;
  compare: Question["compare"];
  mean = false;
  readonly only: { at: number; filter: Filter }[] = [];
  /** A column's name that ends in a small word stands before a time: "money in March". */
  torn = false;
  /** All of it, in lower case. */
  typed = "";
  /** Which group is asked for: "which person", "the team with". */
  which = false;
  /** One of the groups is asked for, in other words than "which": "best month". */
  one = false;
  sorted: "most" | "least" | "own" | "latest" | "earliest" | null = null;
  /** A limit on a number that was put in no plain "where": it may be about the groups. */
  unsaidLimit = false;
  /** What was spent was asked for, of a column with money in and money out. */
  bothWays = false;
  /** Words that were understood and yet stand for nothing that can be worked out here: "total", where that column has no figures. */
  readonly hollow: string[] = [];
  /** The column of numbers after "by", until it is known whether it judges the groups or makes them. */
  size: string | null = null;

  constructor(readonly sheet: Sheet, readonly today: number) {}

  where(at: number, filter: Filter): string { this.only.push({ at, filter }); return "F"; }
  kind(col: number): string { return this.sheet.columns[col].kind; }
  /** The one column a mark means here. In doubt when several would do. */
  col(mark: string | undefined, will: (col: number) => boolean = () => true): number | null {
    const ref = this.line.ref(mark, "col"), cols = ref?.cols.filter(will) ?? [];
    if (!ref || !cols.length) return null;
    if (cols.length > 1 || ref.doubt) this.doubt = true;
    return cols[0];
  }
  /** The words a yes/no column writes its answers in. */
  yesno(col: number, yes: boolean): string {
    const { key, state } = keysOf(this.sheet, col);
    for (let r = 0; r < this.sheet.rows; r++) if (state[r] === NUMBER && key[r] === (yes ? 1 : 0)) return this.sheet.text(r, col).trim();
    return yes ? "Yes" : "No";
  }
  /** The step of time that a column of dates is called by: "per day", where the dates stand under "Day". */
  stepNamed(mark: string | undefined): Every | undefined {
    const at = mark === undefined ? -1 : this.line.marks.indexOf(mark), word = plain(this.line.raws[at] ?? "").join(" ");
    return this.line.ref(mark, "col")?.cols.some((c) => this.kind(c) === "date") && new RegExp(`^(?:${UNIT})$`).test(word) ? unitOf(word) : undefined;
  }
  next(mark: string): string { return this.line.marks[this.line.marks.indexOf(mark) + 1] ?? ""; }
  next2(mark: string): string { return this.line.marks[this.line.marks.indexOf(mark) + 2] ?? ""; }
  before(mark: string): string { return this.line.marks[this.line.marks.indexOf(mark) - 1] ?? ""; }
  /** The mark before the one that stands at a place in what was typed. */
  beforeAny(at: number): string { return this.line.marks[this.line.at.indexOf(at) - 1] ?? ""; }
  few(mark: string): string | null { const n = this.line.ref(mark, "number")?.n; if (n === undefined || this.top !== undefined || !Number.isInteger(n) || n < 1) return null; this.top = n; return ";"; }
  /** The column that "by" or "which" and a mark mean: something that puts rows together, and not a column of amounts. */
  grouper(mark: string | undefined): number | null {
    const ref = this.line.ref(mark, "col");
    if (!ref) return null;
    const ids = ref.part ? ref.cols.filter((i) => isId(this.sheet, i) && this.kind(i) !== "date") : [];
    if (ids.length) return this.col(mark, (i) => ids.includes(i));
    const will = (i: number): boolean => { const c = this.sheet.columns[i]; return c.kind !== "number" || !(c.adds || c.look.percent); };
    return ref.cols.some(will) ? this.col(mark, will) : null;
  }
  /** One answer for each of these. False when the question already asks for one for each of something else. */
  setBy(column: number, every?: Every): boolean {
    if (this.by) return this.by.column === column && this.by.every === every;
    this.by = { column, ...(every ? { every } : {}) };
    return true;
  }
  /** The column a time is about: the one named beside it, else the only one there is. */
  dateColumn(mark?: string): number | null {
    const dates = this.sheet.columns.flatMap((c, i) => c.kind === "date" ? [i] : []), named = this.line.ref(mark, "col")?.cols.filter((c) => dates.includes(c));
    if (mark && !named?.length) return null;
    let from = named?.length ? named : dates;
    if (from.length > 1) {
      // "Orders by month" is about the order date, not the ship date; and one called just "Date" is the date.
      const said = new Set(this.line.raws.flatMap((r) => plain(r).map(single))), names = (c: number): string[] => splitName(this.sheet.columns[c].name).map(single).filter((w) => !/^(date|day|time|on|at)$/.test(w));
      // "Shipped in March" is the ship date, or at least may be.
      const own = from.filter((c) => names(c).some((w) => [...said].some((x) => x === w || (w.length > 2 && x.startsWith(w)))));
      const main = from.filter((c) => !names(c).some((w) => /^(ship|shipped|shipping|due|delivery|delivered|end|ended|expiry|expires|updated|modified|birth|birthday|return|returned|closed|paid|completed)$/.test(w)));
      if (own.length === 1) {
        from = own;
        // "Shipped" may have been the status all the while.
        if (this.line.marks.some((m, i) => m[0] === "V" && plain(this.line.raws[i]).some((x) => names(own[0]).some((w) => x.startsWith(w))))) this.doubt = true;
      } else if (!own.length && main.length === 1) from = main;
    }
    if (from.length > 1) this.doubt = true;
    return from[0] ?? null;
  }
  yearColumn(): number | null {
    const at = this.sheet.columns.findIndex((c, i) => c.kind === "number" && !canAdd(c) && namedInFull(this.sheet, ["year"]).includes(i));
    return at < 0 ? null : at;
  }
  /** What "how many orders" counts: the different order numbers when lines share one, else the rows. */
  counted(mark: string): Measure | null {
    const { sheet } = this, ref = this.line.ref(mark, "col");
    if (!ref) return null;
    // First and last names say who somebody is only together: such a table has a row for each.
    const parts = ref.cols.filter((i) => isWho(sheet, i) && /\b(first|last|sur|given|family)[ _-]?names?\b/i.test(sheet.columns[i].name));
    if (parts.length > 1) {
      const whole = new Set(Array.from({ length: sheet.rows }, (_, r) => parts.map((i) => sheet.text(r, i).trim().toLowerCase()).join("\n")));
      if (whole.size < sheet.rows) this.doubt = true;
      return { of: "rows" };
    }
    const ids = ref.cols.filter((i) => isRowNumber(sheet, i) && this.kind(i) !== "date"), things = ref.cols.filter((i) => this.kind(i) === "text" && !ids.includes(i));
    const pool = ref.part && !ids.length ? [] : ids.length ? ids : things;
    if (!pool.length) return ref.part ? { of: "rows" } : null;
    if (pool.length > 1 || ref.doubt) this.doubt = true;
    const column = pool[0], { different, filled } = spread(sheet, column);
    return filled === sheet.rows && different === sheet.rows ? { of: "rows" } : { of: "different", column };
  }
  /** Whether the table shows some sign that its rows are these. */
  rowsAre(word: string): boolean {
    const w = single(word);
    if (ROW.has(w)) return true;
    if (this.sheet.columns.some((c) => splitName(c.name).map(single).includes(w))) return true;
    if (w === "contact") return this.sheet.columns.some((c) => splitName(c.name).some((x) => /^(e|email|mail|phone|mobile)$/.test(x)));
    return MONEY_ROW.has(w) && this.sheet.columns.some((_, i) => isMoneyColumn(this.sheet, i));
  }
  /** Money that cannot be added up is in the table, so whatever else would be added up may not be what was meant. */
  private get lost(): boolean { return once(this.sheet, "lost", () => this.sheet.columns.some((_, i) => isLostMoney(this.sheet, i))); }
  /** The one column of figures, when a table has no other. */
  onlyFigure(): { col: number; sure: boolean } | null {
    if (this.lost) this.doubt = true;
    const all = this.sheet.columns.flatMap((c, i) => canAverage(c) && !isId(this.sheet, i) ? [i] : []);
    return all.length === 1 ? { col: all[0], sure: true } : null;
  }
  /** What one of something costs, for "cheapest": the price when the table has one, else what it is about. */
  price(): { col: number; sure: boolean } | null {
    const each = this.sheet.columns.flatMap((c, i) => isMoneyColumn(this.sheet, i) && splitName(c.name).some((w) => /^(price|cost)$/.test(single(w))) ? [i] : []);
    return each.length === 1 ? { col: each[0], sure: true } : this.figure(true);
  }
  /** The figure a table is mostly about, for "how much". `sure` when no other column could be meant. */
  figure(money: boolean, spending = false): { col: number; sure: boolean } | null {
    const { sheet } = this, name = (i: number, words: RegExp): boolean => splitName(sheet.columns[i].name).some((w) => words.test(single(w)));
    const sums = sheet.columns.flatMap((c, i) => canAdd(c) && !isId(sheet, i) && !isLevel(sheet, i) ? [i] : []), rich = sums.filter((i) => isMoneyColumn(sheet, i));
    let pool = rich.length ? rich : money ? [] : sums;
    if (!pool.length) { const levels = sheet.columns.flatMap((c, i) => canAdd(c) && !isId(sheet, i) && (!money || isMoneyColumn(sheet, i)) ? [i] : []); return levels.length ? { col: levels[0], sure: false } : sums.length ? { col: sums[0], sure: false } : null; }
    if (spending) { const out = pool.filter((i) => name(i, /^(out|spent|spend|spending|debit|withdrawal|paid|cost|expense)$/)); if (out.length) pool = out; }
    // The parts a total is made of are not what "how much" asks for.
    const full = pool.filter((i) => !name(i, /^(tax|vat|shipping|tip|fee|discount|subtotal|net)$/));
    if (full.length) pool = full;
    const total = pool.filter((i) => name(i, /^total$/));
    if (total.length === 1 && pool.length > 1 && pool.every((i) => i === total[0] || name(i, /^(price|cost|amount)$/))) pool = total;
    const col = pool[0], { key } = keysOf(sheet, col);
    // Money in and money out in one column: adding them up is a balance, not what was spent (finish.ts settles it).
    if (spending && once(sheet, `both:${col}`, () => key.some((n) => n > 0) && key.some((n) => n < 0))) this.bothWays = true;
    return { col, sure: pool.length === 1 && (isMoneyColumn(sheet, col) || !this.lost) };
  }
}
