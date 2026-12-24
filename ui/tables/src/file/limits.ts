// How much of a file is opened, and the sentences that say so.

import { TableError } from "../types";

export const MAX_BYTES = 60 * 1024 * 1024;
export const MAX_ROWS = 200_000;
export const MAX_COLS = 200;
/** The rows of a sheet in Excel, and the characters of one of its cells. */
export const EXCEL_ROWS = 1_048_576;
export const EXCEL_CHARS = 32_767;

export const damaged = (): TableError => new TableError("damaged", "This file is damaged, so it can't be opened.");
export const tooBig = (): TableError => new TableError("too-big", "This file is too big to open here. Files up to 60 MB can be opened.");
export const cannotSave = (message: string): TableError => new TableError("cannot-save", message);

export function leftOut(rows: boolean, cols: boolean): string[] {
  if (rows && cols) return ["Only the first 200,000 rows and 200 columns are open."];
  return rows ? ["Only the first 200,000 rows are open."] : cols ? ["Only the first 200 columns are open."] : [];
}
/** Title lines are passed over, which a person who looks for them should know. */
export const passedOver = (lines: number): string[] => (lines > 0 ? [lines === 1 ? "The line above the table is not shown." : `The ${lines} lines above the table are not shown.`] : []);
