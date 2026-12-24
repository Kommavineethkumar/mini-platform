// The line under a table sorted by a column of numbers: what the rows found add up to, their average, and the ends. Pure.
import { isId } from "./columns";
import { str } from "./views";

const said = (n: number): string => Number(n.toPrecision(12)).toLocaleString("en-US", { maximumFractionDigits: 6 });
const averageSaid = (n: number): string => (Math.abs(n) >= 1 ? n.toLocaleString("en-US", { maximumFractionDigits: 2 }) : said(Number(n.toPrecision(3))));

/**
 * "sold: sum 19 · average 9.5 · smallest 7 · largest 12", or null when the column holds anything but numbers in these rows, or fewer
 * than two. It reads the records, so nothing is lost to how a number is drawn; a cell the script words its own way (`at` is where the
 * column's cell is) gets no line. An id is a name in digits, so it gets no line.
 */
export function columnFoot(column: string, rows: readonly { cells: readonly string[]; value: unknown }[], at: number): string | null {
  if (rows.length < 2 || isId(column)) return null;
  let n = 0, sum = 0, low = Infinity, high = -Infinity;
  for (const { cells, value } of rows) {
    let x: unknown;
    try {
      if (Object.prototype.toString.call(value) !== "[object Object]" || !Object.hasOwn(value as object, column)) continue;
      x = (value as Record<string, unknown>)[column];
      if (cells[at] !== str(x)) return null;
    } catch { return null; }
    if (x === null || x === undefined || x === "") continue;
    if (typeof x !== "number" || !Number.isFinite(x)) return null;
    n++; sum += x; low = Math.min(low, x); high = Math.max(high, x);
  }
  if (n < 2) return null;
  const empty = rows.length - n;
  return `${column}: ${[`sum ${said(sum)}`, `average ${averageSaid(sum / n)}`, `smallest ${said(low)}`, `largest ${said(high)}`, ...(empty ? [`${empty.toLocaleString("en-US")} empty`] : [])].join(" · ")}`;
}
