// What is Notion's own in its Markdown export: a 32-letter id at the end of every name, the lines of properties under a page's title,
// and each database as a CSV file (twice: as it was shown, and `_all`). Written from memory of its exports. Pure.
import { readTable, unguard } from "@mini/bring/csv";
import { timeOf } from "./frontMatter";
import { wiki, type Finder } from "./links";

const ID = / ?[0-9a-f]{32}(?=_all|\.|$)/;
const NAMED = / [0-9a-f]{32}(_all)?(\.[a-z0-9]+)?$/i;

export const isNotionPath = (path: string): boolean => path.split("/").some((part) => NAMED.test(part));
/** "Q3 plan 0f3c….md" is "Q3 plan.md". */
export const withoutId = (name: string): string => name.replace(ID, "").trim() || name;

/** Dates among the properties Notion writes under the title ("Created: August 16, 2025 3:22 PM"). */
export function notionTimes(text: string): { createdAt?: number; updatedAt?: number } {
  const block = /^# [^\n]*\n\n((?:[^\n:]{1,60}: [^\n]*\n)+)/.exec(text)?.[1] ?? "";
  const of = (names: RegExp): number | undefined => timeOf(block.split("\n").map((l) => names.exec(l)?.[1]).find((v) => v !== undefined));
  const createdAt = of(/^(?:created|created time|date created): (.+)$/i), updatedAt = of(/^(?:last edited|last edited time|updated|last updated): (.+)$/i);
  return { ...(createdAt === undefined ? {} : { createdAt }), ...(updatedAt === undefined ? {} : { updatedAt }) };
}

/** Past this a table in a note is no longer something to read. */
export const TABLE_ROWS = 200, TABLE_COLUMNS = 12;

/** A database as a note with a table, or why not. A row whose page is in the export too links to it. */
export function databaseText(title: string, csv: string, find: Finder): { text: string } | { reason: string } {
  const table = readTable(csv);
  if (!table.columns.length || !table.rows.length || table.unclosedAt !== undefined) return { reason: "It is a database with nothing in it that can be read" };
  if (table.rows.length > TABLE_ROWS || table.columns.length > TABLE_COLUMNS) return { reason: `It is a database with more than ${table.rows.length > TABLE_ROWS ? `${TABLE_ROWS} rows` : `${TABLE_COLUMNS} columns`}, too large for a table in a note` };
  const cell = (s: string): string => unguard(s).replace(/\s+/g, " ").trim().replace(/\\?\|/g, "\\|");
  const row = (cells: readonly string[]): string => `| ${table.columns.map((_, i) => cells[i] ?? "").join(" | ")} |`;
  const rows = table.rows.map(({ cells }) => row(cells.map((c, i) => {
    const page = i === 0 && c.trim() ? find(c.trim(), []) : null;
    return page ? wiki(page, "").replace(/\|/g, "\\|") : cell(c);
  })));
  return { text: [`# ${title}`, "", row(table.columns.map(cell)), `|${" --- |".repeat(table.columns.length)}`, ...rows].join("\n") };
}
