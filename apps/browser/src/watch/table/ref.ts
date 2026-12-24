// Which table of a page is kept up to date (docs/design/page-tables.md): how it is remembered, how it is found again on a page that has
// moved on, and what the watcher takes of it. Pure; link.ts hands the table over to Tables.
import { cellText, type PageTable, TABLE_LIMITS } from "../../core/pageTables";
import { MEMORY_CHARS } from "../core/types";

/** One table of a page. Its words are the page's. */
export interface TableRef {
  name: string;
  /** All its columns, also those the person did not take. */
  columns: string[];
  header: boolean;
  /** Its place among the page's tables, and how many rows it had. */
  at: number;
  rows: number;
  /** Its first rows as the person saw them. */
  says: string[][];
}
const SAYS = 3, SAID = 80, NAME = 200;

export const refOf = (t: PageTable, at: number): TableRef => ({ name: t.name.slice(0, NAME), columns: t.columns.map((c) => c.slice(0, NAME)), header: t.header, at, rows: t.rows.length, says: t.rows.slice(0, SAYS).map((r) => r.map((c) => c.slice(0, SAID))) });

/** A reference as it is kept or handed over, or null when it is none. */
export function readTableRef(v: unknown): TableRef | null {
  const r = v as Partial<Record<keyof TableRef, unknown>> | null, whole = (n: unknown, max: number): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= max;
  if (!r || typeof r !== "object" || !Array.isArray(r.columns) || !r.columns.length || r.columns.length > TABLE_LIMITS.cols || !Array.isArray(r.says) || !whole(r.at, TABLE_LIMITS.tables) || !whole(r.rows, TABLE_LIMITS.rows)) return null;
  const line = (c: unknown, max: number): string => cellText(c, max).replace(/\n/g, " ");
  return { name: line(r.name, NAME), columns: r.columns.map((c) => line(c, NAME)), header: r.header !== false, at: r.at, rows: r.rows, says: r.says.slice(0, SAYS).map((x) => (Array.isArray(x) ? x.slice(0, TABLE_LIMITS.cols).map((c) => line(c, SAID)) : [])) };
}
/** The same table of the same page, whatever it says now. */
export const sameTable = (a: TableRef | undefined, b: TableRef | undefined): boolean => (!a || !b ? a === b : a.name === b.name && a.columns.join("\n") === b.columns.join("\n") && a.at === b.at);

/** The name of a table the page gives none: only its place. */
const MADE_UP = /^Table \d+$/;
const fold = (s: string): string => s.replace(/\s+/g, " ").trim().toLowerCase();
/** How much of the first rows' own words is in this table still, wherever they stand now. */
function saidIn(t: PageTable, says: readonly (readonly string[])[]): number {
  const cells = new Set(t.rows.flatMap((r) => r.map((c) => fold(c.slice(0, SAID))))), all = says.flat().map(fold).filter((s) => /\p{L}{2}/u.test(s));
  return all.length ? all.filter((s) => cells.has(s)).length / all.length : 0;
}

/**
 * The table again. Its columns say most, then its name, its first rows and its place, so that one of several alike tables (a group of a
 * cup, a day of a timetable) is not taken for another. A table with other columns under the same name is the table still: Tables says
 * then what is different about it. Null when none is like it.
 */
export function findTable(tables: readonly PageTable[], ref: TableRef): { table: PageTable; at: number } | null {
  const mine = new Set(ref.columns.map(fold));
  let best: { table: PageTable; at: number } | null = null, most = 0;
  tables.forEach((table, at) => {
    const both = table.columns.filter((c) => mine.has(fold(c))).length, columns = ref.header && table.header ? both / Math.max(mine.size, 1) : !ref.header && !table.header && table.columns.length === ref.columns.length ? 0.6 : 0;
    const name = !!ref.name && !MADE_UP.test(ref.name) && fold(table.name) === fold(ref.name), said = saidIn(table, ref.says);
    // Neither the columns nor the name and the rows are its own.
    if (columns < 0.5 && !(name && said >= 0.3) && !(ref.header !== table.header && said >= 0.6)) return;
    const score = columns * 4 + (name ? 2 : 0) + said * 2 + (at === ref.at ? 0.5 : 0);
    if (score > most) { best = { table, at }; most = score; }
  });
  return best;
}

const EMPTY = /^(?:|[-–—.…?]+|n\/a|0|loading.*)$/i;
/**
 * Whether a page's text holds the table the person saw. Its script may put the values in, and then the text has dashes, or a few rows of
 * many: such a page has to be opened. Prices may have moved on since, so not every cell has to be the same.
 */
export function asSeen(t: PageTable, ref: TableRef): boolean {
  if (t.rows.length < ref.rows * 0.5) return false;
  let had = 0, same = 0, lost = 0;
  for (const [r, row] of ref.says.entries()) for (const [c, was] of row.entries()) {
    if (EMPTY.test(was)) continue;
    const at = ref.columns[c] === undefined ? -1 : t.header ? t.columns.findIndex((n) => fold(n) === fold(ref.columns[c] ?? "")) : c, now = t.rows[r]?.[at] ?? "";
    had++;
    if (fold(now.slice(0, SAID)) === fold(was)) same++;
    else if (EMPTY.test(now)) lost++;
  }
  return !had || (same / had >= 0.3 && lost / had <= 0.2);
}
/** More than a third of what the person saw reads otherwise: the site shows them, signed in, something else. */
export function readsOtherwise(t: PageTable, ref: TableRef): boolean {
  const cells = ref.says.flatMap((row, r) => row.flatMap((was, c) => (was ? [fold(was) === fold((t.rows[r]?.[c] ?? "").slice(0, SAID))] : [])));
  return cells.filter((ok) => !ok).length > cells.length / 3;
}

/** The rows as lines, for telling whether the page changed and what to say of it. Tables compares the cells themselves. */
export function tableLines(t: PageTable): string[] {
  const out: string[] = [];
  let left = MEMORY_CHARS;
  for (const r of t.rows) {
    const line = r.filter(Boolean).join(" · ").replace(/\n/g, " ").slice(0, 400);
    left -= line.length + 1;
    if (left < 0) break;
    if (line) out.push(line);
  }
  return out;
}
