// Moving about the table with the keyboard: which cell a key goes to. Rows are as drawn, so a group's heading and the row that adds a
// task are stops on the way, and the column is kept past them. Pure.
export interface Place { /** `TableRow.id`. */ row: string; /** A column key. */ col: string }
export const PAGE = 10;

/** The place `key` goes to from `at`, or null when the key is not a move. `mod`: Control or Command goes all the way. */
export function moveTo(key: string, mod: boolean, at: Place, rows: readonly string[], cols: readonly string[]): Place | null {
  const r = Math.max(0, rows.indexOf(at.row)), c = Math.max(0, cols.indexOf(at.col)), lastRow = rows.length - 1, lastCol = cols.length - 1;
  const to = (row: number, col: number): Place => ({ row: rows[Math.max(0, Math.min(lastRow, row))] ?? at.row, col: cols[Math.max(0, Math.min(lastCol, col))] ?? at.col });
  switch (key) {
    case "ArrowUp": return to(mod ? 0 : r - 1, c);
    case "ArrowDown": return to(mod ? lastRow : r + 1, c);
    case "ArrowLeft": return to(r, mod ? 0 : c - 1);
    case "ArrowRight": return to(r, mod ? lastCol : c + 1);
    case "Home": return to(mod ? 0 : r, 0);
    case "End": return to(mod ? lastRow : r, lastCol);
    case "PageUp": return to(r - PAGE, c);
    case "PageDown": return to(r + PAGE, c);
    default: return null;
  }
}
export const samePlace = (a: Place | null, b: Place | null): boolean => !!a && !!b && a.row === b.row && a.col === b.col;
