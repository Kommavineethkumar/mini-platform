// Spreadsheets in Builder (docs/design/builder-app-import.md): open one, and see what its columns hold.
//
//   const book = await openSheet(bytes);              // .xlsx, .csv; throws a sentence for the person
//   const sheet = await book.sheet(0);                 // or readSheetText(pasted)
//   const table = sheetTable(sheet);                   // names of the columns found, rows under them
//   const columns = inferColumns([table.headers, ...table.rows]);
import { columnReader, type SheetColumn, type SheetTable } from "./columns";
import { SHEET_LIMITS, sheetReader, type Book, type Sheet } from "./read";

export { columnReader, sheetReader, SHEET_LIMITS };
export type { Book, Sheet, SheetColumn, SheetTable };
export type { ColumnType } from "./columns";
export type { SheetLimits } from "./read";

/** What a file input takes. */
export const SHEET_ACCEPT = ".xlsx,.xlsm,.csv,.tsv,.txt,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

const reader = sheetReader(SHEET_LIMITS);
const own = (lang?: string) => columnReader(lang ?? (typeof navigator === "undefined" ? "en-GB" : navigator.language));

export const openSheet = (bytes: Uint8Array): Promise<Book> => reader.open(bytes);
export const readSheetText = (text: string): Sheet => reader.text(text);
/** The table in a sheet. `named`: which row holds the names of the columns, -1 for none; without it, it is found. */
export const sheetTable = (sheet: Pick<Sheet, "rows"> & { at?: number[] }, named?: number): SheetTable => own().table(sheet, named);
/** What each column holds. The first row names them. */
export const inferColumns = (rows: string[][], lang?: string): SheetColumn[] => own(lang).columns({ headers: rows[0] ?? [], rows: rows.slice(1) });
