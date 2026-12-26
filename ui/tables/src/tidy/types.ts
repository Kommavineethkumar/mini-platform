// What "Tidy up" finds in a table, as data: what is untidy, what each cell reads now and what it would read. Nothing here changes a
// table: a person ticks and presses, and `fixOf` (fix.ts) then says what to type or take out. Rows are places in the sheet looked at.

export type What = "numbers" | "repeated" | "spelling" | "dates" | "spaces" | "empty-rows" | "empty-columns";

/** One thing that can be put right or left out: one way of writing in one column, one set of equal rows, one column. */
export interface Part {
  /** The same in the next look at the table, so that what the person left out stays left out. */
  id: string;
  /** -1 where whole rows are meant. */
  column: number;
  /** What the cells read now; for equal rows, how the row begins. */
  from: string;
  to: string;
  rows: readonly number[];
  /** False: it may well be meant, so it starts unticked. */
  sure: boolean;
  /** Of equal rows, the one that stays. */
  kept?: number;
}

export interface Finding {
  id: string;
  what: What;
  /** The column it is about, or -1 for several of them or whole rows. */
  column: number;
  parts: readonly Part[];
  /** How much it can spoil an answer: the most first. */
  weight: number;
  /** One word written in several ways: the ways, the most used first. The first is what the others would become. */
  ways?: readonly { text: string; rows: number }[];
  /** Cells that answers leave out today, for they are not read as numbers. */
  uncounted?: number;
  /** The figures become numbers of a workbook, which text that only looks the same is not. */
  asNumbers?: boolean;
  /** Cells that can be read in two ways. They are only told about: nothing guesses which one was meant. */
  unclear?: { rows: readonly number[]; such: string };
}

/** What a press of "Fix" does, in the words of the sheet looked at. */
export type Fix =
  | { is: "cells"; cells: { row: number; col: number; text: string }[] }
  | { is: "rows"; rows: number[] }
  | { is: "columns"; columns: number[] };
