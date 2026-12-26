// "Open in Tables" for a table on a page (ui/PageTablesDialog.tsx) and for a comparison (ui/ComparePages.tsx): the ticked columns go to whichever app takes the `open.table`
// intent (docs/CONTRACT.md § 3.8), with the page's title and address without its query. The Browser never names that app to the
// shell and never requires it. Never from a private tab: the table would outlive it in another app.
import { mini } from "./mini";
import type { PageTable } from "./core/pageTables";
import type { TablePick } from "./core/tableExport";

/**
 * The host takes 3 MB with an intent, but a view is opened by an event, and WebKit on Linux loses one somewhere between 0.83 and
 * 1.43 MB (measured) while the host still answers "opened". Up to this size it arrives, and Tables can keep it until it is saved.
 */
export const MAX_HANDED = 850 * 1024 - 4096;

export interface HandedTable { name: string; columns: string[]; rows: string[][]; source?: { url: string; title: string; at: number; part?: true } }
/** A table to hand over. A comparison is made of several pages, so it is from none (`page` is left out) and nothing of it was cut. */
type Handed = Pick<PageTable, "name" | "cut" | "total">;
type Cells = Pick<TablePick, "columns" | "header" | "rows">;

/** An address as it goes along: without its query, which may hold more than where the page is. */
export const bare = (url: string): string => { try { const u = new URL(url); return `${u.origin}${u.pathname}`; } catch { return ""; } };
/** What is sent, or null when it is too big to arrive. */
export function handedTable(table: Handed, pick: Cells, page: { url: string; title: string } | undefined, at: number): HandedTable | null {
  const part = table.cut.rows || table.cut.cols || table.total !== undefined;
  const data: HandedTable = { name: table.name, columns: pick.header ? pick.columns : pick.columns.map(() => ""), rows: pick.rows, ...(page && { source: { url: bare(page.url), title: page.title, at, ...(part ? { part: true as const } : {}) } }) };
  return new TextEncoder().encode(JSON.stringify(data)).length <= MAX_HANDED ? data : null;
}

/** Hands the table over. "" once it is open, else what to tell the person. */
export async function openInTables(table: Handed, pick: Cells, page?: { url: string; title: string }): Promise<string> {
  const data = handedTable(table, pick, page, Date.now());
  if (!data) return "This table is too big to hand over. Save it as CSV, then open that file in Tables.";
  const sent = await mini.intents.send({ intent: "open.table", data: { ...data } }).catch(() => null);
  if (sent?.ok || sent?.status === "cancelled") return "";
  return sent?.status === "none" ? "Add Tables from the Library to open this table in Mini." : "Mini couldn't open the table. Try again.";
}
