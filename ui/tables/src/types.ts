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
}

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
}

/** What the person typed on one sheet. */
export interface SheetChanges {
  sheet: number;
  /** New text of cells that exist (`row < sheet.rows`), or of rows added at the end (`row >= sheet.rows`). The last word on a cell wins. */
  cells: readonly { row: number; col: number; text: string }[];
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
  | { column: number; is: "empty" }
  | { column: number; is: "filled" };

export type Measure =
  | { of: "rows" }
  | { of: "sum" | "average" | "middle" | "lowest" | "highest" | "different"; column: number };

export type Every = "day" | "week" | "month" | "quarter" | "year";

/**
 * A question about a sheet, as data: "Add up Amount for each Category, only where Month is March, highest first". The person
 * builds one by pressing its words, or types it plainly and it is worked out; either way this is all that is ever reckoned with.
 */
export interface Question {
  measure: Measure;
  /** One answer for each value of this column; dates in steps of `every`. Left out: one answer for all the rows. */
  by?: { column: number; every?: Every };
  only: Filter[];
  /** The order of the groups. "own" is the order of time, of size for numbers, and of the alphabet for words. */
  order?: "most" | "least" | "own";
  /** Only the first so many groups; the rest are put together as "Everything else". */
  top?: number;
}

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
}

/** An order for the rows on screen. */
export interface RowSort { column: number; down: boolean }
