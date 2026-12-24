// The rows of a table an app was made from, read as Tables reads them: the same row of names, dates and numbers, .csv and .xlsx.
// A chunk of its own, asked for only for an app made from a table (ui/bringRows.tsx).
//
// The reader is Mini's own (`@mini/tables/file`, no imports outside itself). Builder has no dependency on that package yet, so it
// is named by its place here, as is how it reads one cell, which the package does not hand out.
import { openTable } from "../../../../ui/tables/src/file";
import { localDayFirst, readNumber, readWhen } from "../../../../ui/tables/src/file/values";
import type { SourceRows } from "./bringRows";

type Sheet = Omit<SourceRows, "date" | "number">;

/** Tables reads a column with a few odd cells in it as words. Its other cells still say a day or an amount, and an app's field takes those. */
function cellByCell(sheet: Sheet): SourceRows {
  const known = new Map<number, { dayFirst: boolean; comma: boolean }>();
  /** How this column writes 03/04/2026 and 1.234: as its cells that can be read only one way do, else as people do here. */
  const habit = (col: number) => {
    const had = known.get(col);
    if (had) return had;
    let days = 0, commas = 0;
    for (let r = 0; r < sheet.rows; r++) {
      const text = sheet.text(r, col), when = readWhen(text);
      if (when) { days += Number(when.day !== null) - Number(when.month !== null); continue; }
      commas += Number(readNumber(text, true) !== null) - Number(readNumber(text) !== null);
    }
    const is = { dayFirst: days === 0 ? localDayFirst() : days > 0, comma: commas > 0 };
    known.set(col, is);
    return is;
  };
  return {
    columns: sheet.columns, rows: sheet.rows, text: (r, c) => sheet.text(r, c), key: (r, c) => sheet.key(r, c),
    date: (r, c) => {
      if (sheet.columns[c]?.kind === "date") return sheet.key(r, c);
      const when = readWhen(sheet.text(r, c));
      return when && (habit(c).dayFirst ? when.day : when.month);
    },
    number: (r, c) => (sheet.columns[c]?.kind === "number" ? sheet.key(r, c) : readNumber(sheet.text(r, c), habit(c).comma)?.n ?? null),
  };
}

/** The sheet the app was made from. Null for a workbook with several sheets when its title no longer says which. */
export async function readRows(bytes: Uint8Array, path: string, title: string): Promise<SourceRows | null> {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const file = await openTable(bytes, name);
  // Tables names a sheet after the file and its tab: "Costs, March" (apps/tables/src/makeAppFrom.ts).
  const at = file.sheets.length === 1 ? 0 : file.sheets.findIndex((s) => title === `${name.replace(/\.[a-z]+$/i, "")}, ${s.name}`);
  return at < 0 ? null : cellByCell(await file.sheet(at));
}
