// The shapes the parts of Mini's tables share: a file read into rows (file/), a question asked of them (ask/) and what is drawn
// (view/). Types only. Rows are counted from 0 under the heading row and columns from 0, everywhere, in the file's own order.

/** What nearly every filled cell of a column is. */
export type Kind = "text" | "number" | "date" | "yesno";

/** How a column writes its numbers, so an answer about it is written the same way. */
export interface Look {
  /** "$" or "₹ " before, "%" or " kg" after; "" when the cells carry none, or not all the same. */
  prefix: string;
  suffix: string;
  decimals: number;
  /** Digits after the point that most of its cells are written with, so that 959.9 in such a column is "959.90". Left out for whole numbers. */
  usual?: number;
  /** Its large numbers stand in lakhs and crores: "12,34,567". */
  lakh?: true;
  /** Percentages have an average, but adding them up says nothing. Their `key` is the number as read: 12 for "12%". */
  percent: boolean;
}

export interface Column {
  /** The heading as written, or "Column 3" where the file gives none. Two columns may share a name. */
  name: string;
  kind: Kind;
  /** Whether adding the cells up means something: not for ids, years, phone numbers and codes, nor for prices in several currencies. */
  adds: boolean;
  look: Look;
  /** A date column whose cells carry a time of day. */
  timed?: boolean;
  /** A column of a new table that was given no name yet: `name` is then only what it is called meanwhile. */
  unnamed?: boolean;
  /** How the column works itself out, by the places of the sheet's columns (-1: one that was taken out). Its cells cannot be typed over. */
  work?: Work;
}

/** One table: named columns over rows of cells. Cheap to read cell by cell, never changed in place. */
export interface Sheet {
  readonly columns: readonly Column[];
  readonly rows: number;
  /** The cell as the person reads it. "" for an empty one. */
  text(row: number, col: number): string;
  /**
   * The cell to reckon with: a number; for a date, ms since 1970 with the written clock read as UTC (no zone is ever applied);
   * for yes/no, 1 or 0. Null for an empty cell, for one that does not fit its column, and in a text column.
   */
  key(row: number, col: number): number | null;
}

// ---------------------------------------------------------------------------------------------- a file on disk

export type FileKind = "csv" | "xlsx";

/** A sheet as it is in a file. */
export interface FileSheet extends Sheet {
  readonly name: string;
  /** The formula behind a cell ("SUM(B2:B9)"), or null. Such a cell shows what the file last worked out, and cannot be typed over. */
  formula(row: number, col: number): string | null;
  /** Whether any cell on this sheet is worked out by a formula. */
  readonly formulas: boolean;
  /** Plain sentences on what is not shown ("Only the first 200,000 rows are open."). Empty when everything is. */
  readonly notes: readonly string[];
  /** False when `notes` says that rows or columns were left out: totals then cover only what is open. */
  readonly whole: boolean;
  /**
   * What the file holds in a cell, as a formula of a workbook would see it: a day is a number, 12% is 0.12. Null for nothing, and
   * undefined for an error or a formula without a result. Left out: the file keeps only text.
   */
  raw?(row: number, col: number): Raw;
  /** Whether some of `formulas` are not of the kind that Tables works out again by itself (`Column.work`). Left out: as `formulas`. */
  readonly foreign?: boolean;
  /** Whether a workbook keeps this cell as text though it could keep a number there: "1200" that nothing adds up. Left out for a file that keeps everything as text. */
  asWords?(row: number, col: number): boolean;
  /** Whether this cell is under one that Excel joined it with: only the first of them shows, so nothing can be typed in the others. Left out: none is. */
  joined?(row: number, col: number): boolean;
}
/** Whether something can be typed there: not over what a formula works out, nor under a joined cell. */
export const canHold = (sheet: Pick<FileSheet, "formula" | "joined">, row: number, col: number): boolean => sheet.formula(row, col) === null && !sheet.joined?.(row, col);
export type Raw = number | string | boolean | null | undefined;

export interface TableFile {
  readonly kind: FileKind;
  /** The sheets a person can see, in order. A CSV has one, named after nothing (""). */
  readonly sheets: readonly { readonly name: string }[];
  /** Reads one sheet; kept once read. */
  sheet(index: number): Promise<FileSheet>;
  /**
   * The file with these changes made and every other byte that can stay as it was: a CSV keeps its separator, quoting, line
   * ends and byte order mark; a workbook keeps its styles, charts, other sheets, formulas and everything Mini cannot read.
   * Throws a TableError, in words for the person, when a change cannot be made without spoiling something.
   */
  save(changes: readonly SheetChanges[]): Promise<Uint8Array>;
  /**
   * Why rows or columns cannot be taken out, put in or renamed like this without spoiling something in the file, in one sentence
   * for the person; null when they can. `save` with the same changes then keeps to the same answer. Left out: nothing stands in the way.
   */
  refuses?(change: SheetChanges): Promise<string | null>;
}

/** Rows that stand one under the other: the number of the first, and how many. */
export type RowRun = readonly [first: number, count: number];

/**
 * What the person changed on one sheet. Rows and columns are called by their number in the sheet as it was opened, and keep it
 * whatever is taken out or put in around them; new ones are called by numbers from `sheet.rows` and `sheet.columns.length` on.
 */
export interface SheetChanges {
  sheet: number;
  /** New text of cells that exist (`row < sheet.rows`), or of new rows (`row >= sheet.rows`). The last word on a cell wins. */
  cells: readonly { row: number; col: number; text: string }[];
  /** The rows there are now, from the top. Rows of the file are never put in another order. Left out: all of the file's, then the new ones. */
  rows?: readonly RowRun[];
  /**
   * The columns there are now, from the left, new ones last, with the names they have now. Left out: as in the file. `work`: the
   * column works itself out, from columns called by the numbers they keep, one that is no longer in the list among them.
   */
  columns?: readonly { col: number; name: string; work?: Work }[];
}

/** Something went wrong, in one plain sentence for the person (docs/dev/CONVENTIONS.md, Copy and UX writing). */
export class TableError extends Error {
  readonly code: "not-a-table" | "too-big" | "locked" | "damaged" | "cannot-save" | "stopped";
  constructor(code: TableError["code"], message: string) { super(message); this.name = "TableError"; this.code = code; }
}

// ---------------------------------------------------------------------------------------------- a question

/** A condition on one column. All of a question's conditions must hold. */
export type Filter =
  /** The cell reads as one of these, whatever the case and the space around it. "" is an empty cell. */
  | { column: number; is: "any"; values: string[] }
  | { column: number; is: "none"; values: string[] }
  | { column: number; is: "has"; text: string }
  /** From and to, both included; either may be left out. Numbers, or ms of a date column (`to` is then the last ms wanted). */
  | { column: number; is: "between"; from?: number; to?: number }
  /** Every row that "between" would not keep ("except March"), those with nothing in the cell among them. */
  | { column: number; is: "outside"; from?: number; to?: number }
  /** Dates on these days of the week: 0 is Monday and 6 is Sunday. */
  | { column: number; is: "weekday"; days: number[] }
  | { column: number; is: "empty" }
  | { column: number; is: "filled" };

export type Measure =
  | { of: "rows" }
  | { of: "sum" | "average" | "middle" | "lowest" | "highest" | "different"; column: number };

/** "weekday" puts all Mondays together, all Tuesdays, and so on: seven groups, Monday first. The others are steps of time that follow each other. */
export type Every = "day" | "week" | "month" | "quarter" | "year" | "weekday";

/**
 * A question about a sheet, as data: "Add up Amount for each Category, only where Month is March, highest first". The person
 * builds one by pressing its words, or types it plainly and it is worked out; either way this is all that is ever reckoned with.
 */
export interface Question {
  measure: Measure;
  /** One answer for each value of this column; dates in steps of `every`. Left out: one answer for all the rows. */
  by?: { column: number; every?: Every };
  only: Filter[];
  /** The order of the groups. "own" is the order of time, of size for numbers, and of the alphabet for words. "latest" is that of time turned round, for dates and months only. */
  order?: "most" | "least" | "own" | "latest";
  /** The first of the groups is what was asked for: "which month was the best", and not "every month, the best one first". Only with `order` "most" or "least". Changes no figure. */
  first?: boolean;
  /** Only the first so many groups; the rest are put together as "Everything else". */
  top?: number;
  /** Each group's figure is also given as a part of the whole (`Group.part`). Only with `by`, and for "rows" and "sum". */
  share?: boolean;
  /** The groups the person named, so that they stand out: "Lunch" in "what percentage of the spending is lunch". Changes no figure. */
  mark?: string[];
  /**
   * Of the rows that `only` keeps, just these: the `top` with the highest (`down`) or lowest number or date in a column. They are then
   * the kept rows, in that order, and everything else is worked out from them. "The 5 biggest orders" counts them (`measure` rows).
   */
  pick?: { column: number; down: boolean; top: number };
  /** Only groups whose own figure lies here, both ends included: "people who spent over 100 in total". Only with `by`. */
  groupsWhere?: { from?: number; to?: number };
  /** Two stretches of one date column side by side, the earlier one first. They are the two groups, and `Answer.change` is the difference. Not with `by`. */
  compare?: { column: number; of: [Period, Period] };
  /** The figure on top is the average of the groups' figures ("average per month"), in `Answer.mean`. Only with `by`, and for "rows", "sum" and "different". */
  mean?: boolean;
}

/** A stretch of time in ms, both ends included. */
export interface Period { from: number; to: number }

export interface Group {
  /** What the group is, as a person reads it: "March 2026", "Lin", "No category". */
  label: string;
  /** Null when there was nothing to work with, such as an average of no numbers. */
  value: number | null;
  /** `value` as written, in the column's own look: "$1,204.50". "–" for null. */
  shown: string;
  /** The rows it was worked out from, in the file's order. */
  rows: readonly number[];
  /** The groups put together because of `top`. */
  rest?: boolean;
  /** With `share`: the group's figure as a part of `Answer.all`, from 0 to 1. Left out when a share would say nothing (`Answer.unshared`). */
  part?: number;
  /** `part` as written: "23%", "under 1%", "over 99%". */
  partShown?: string;
  /** Named in `Question.mark`. */
  marked?: boolean;
}

export interface Answer {
  question: Question;
  /** One answer for all the rows the conditions keep. */
  all: Group;
  /** Empty when the question has no `by`. */
  groups: readonly Group[];
  /** The rows the conditions keep, in the file's order. */
  rows: readonly number[];
  /** Kept rows whose cell in the measured column was empty, or was not a number: they are in `rows` but not in the figures. */
  left: { empty: number; other: number };
  /** With `share`, why no group has a part: some figures are below zero and others above ("mixed"), or it all comes to nothing ("nothing"). */
  unshared?: "mixed" | "nothing";
  /** With `pick`: rows that were not kept though they have the same value as the last one that was. Left out when there are none. */
  tied?: { rows: readonly number[]; /** That value, as written. */ shown: string };
  /** With `groupsWhere`: what it left out. Left out when that is nothing. `all` and `rows` still cover these. */
  dropped?: { groups: number; rows: number };
  /** With `groupsWhere`: how many groups lie within the limit, of how many there are. */
  kept?: { groups: number; of: number };
  /** With `compare`: the later stretch less the earlier one. */
  change?: Change;
  /** With `mean`: the average of the groups' figures, and over how many. Steps of time nothing happened in count as nought; rows without a value to group by are in no group. */
  mean?: { value: number | null; shown: string; groups: number; /** Kept rows that are in none of them. */ out: number };
}

/** How far the later of two figures is from the earlier. */
export interface Change {
  /** Null when either figure is. */
  value: number | null;
  /** The difference in words that go with the figure: "$98.60 less", "3 more", "0.4 higher", "the same". "–" for null. */
  shown: string;
  /** The size of the difference as a part of the earlier figure: "34%", "under 1%". Left out where that says nothing: from zero, below zero, or between percentages. */
  percent?: string;
  /** All of it as one sentence: "Apr 2026 is $98.60 less than Mar 2026 (34% less)." */
  words: string;
}

// ---------------------------------------------------------------------------------------------- a column that works itself out

/** A number: that of another column in the same row, or one the person gave. `percent`: 18 for "18%". */
export type Term = { col: number } | { n: number; percent?: boolean };
/** What a cell is held against, for "when". A cell with nothing to go by gives no result, but where the test is about just that. */
export type Test =
  /** Words, whatever the case; "yes" and "no" in a yes/no column. "" is an empty cell. */
  | { is: "any" | "none"; values: string[] }
  | { is: "has"; text: string }
  /** Numbers as they are read (12 for "12%"), or ms of a date. Both ends are included, but for those that are `over` and `under`. */
  | { is: "between" | "outside"; from?: number; to?: number; over?: boolean; under?: boolean }
  | { is: "weekday"; days: number[] }
  | { is: "empty" | "filled" };
/**
 * How a column works itself out, as data. The person presses its words together or types them plainly; the counting is code
 * (work/reckon.ts), the same whether it is shown, written as values, or as a formula of Excel (work/formula.ts).
 */
export type Work =
  /** `a` op `b`. "of" is a percentage of a column. A percentage put on or taken off is one of `a`: 100 plus 18% is 118. */
  | { do: "math"; op: "plus" | "minus" | "times" | "by" | "of"; a: Term; b: Term; /** Rounded to so many digits after the point. */ digits: number }
  /** What part of the column's whole each row has, as a percentage. */
  | { do: "share"; col: number; digits: number }
  /** Whole days from one date to another. */
  | { do: "days"; from: number; to: number }
  | { do: "part"; part: "month" | "monthyear" | "year" | "weekday"; col: number }
  | { do: "join"; a: number; b: number; between: string }
  | { do: "word"; which: "first" | "last"; col: number }
  | { do: "when"; col: number; test: Test; say: string; other: string };

/** An order for the rows on screen. */
export interface RowSort { column: number; down: boolean; /** Where that leaves rows equal, the columns that decide next, in their turn. */ also?: readonly { column: number; down: boolean }[] }
