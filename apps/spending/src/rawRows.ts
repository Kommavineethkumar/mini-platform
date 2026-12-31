// What every reader of a file hands on, whatever the file is: rows with their words as written. csv.ts then decides which day,
// which amount and which way the money went, in one place for all of them.

export type Way = "debit" | "credit";

export type LeftReason = "date" | "amount" | "in" | "zero" | "currency" | "move" | "start" | "excluded" | "kind" | "failed";

export interface RawRow {
  line: number;
  date: string;
  amount: string;
  /** For a file with a column for each way: what came in. `amount` is then what went out. */
  into?: string;
  /** The file says it in words. */
  way?: Way | undefined;
  what: string;
  note?: string;
  category?: string;
  /** A wider name for the same category, for when the exact one is not here. */
  wider?: string;
  /** Which of the two becomes a category here when neither is. */
  makes?: string;
  currency: string;
  /** The bank's own id for this payment, with the account it is of. */
  ref?: string;
  /** What else the row says, for an entry that was named by another column of it. */
  others?: string[];
  /** Known already to be no spending. */
  skip?: LeftReason | undefined;
  /** Money that came in is a refund here, not income. */
  refund?: boolean;
}

export interface RawFile {
  rows: RawRow[];
  /** Whose file it is, when that is known: "YNAB", "Quicken". */
  from?: string;
  /** Its categories are ones the person made or chose, so they may come along. */
  theirs?: boolean;
  /**
   * How the file says which way money went. "minus" and "plus": the format settles which sign is spending. "way": in words.
   * "split": in two columns. "ask": the signs are looked at, and the person is asked when there are both.
   */
  signs: "minus" | "plus" | "way" | "split" | "ask";
  /** How this tool writes days, for a file where nothing settles it. */
  dayFirst?: boolean;
}
