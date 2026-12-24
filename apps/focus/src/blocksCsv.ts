// The finished focus blocks Focus still has, as a CSV file for a spreadsheet. Pure.
import { toCsv } from "@mini/bring/csv";
import type { Spent } from "./spentTime";

export const BLOCK_COLUMNS = ["Date", "Finished", "Title", "Category", "Focused minutes", "Planned minutes"] as const;
const two = (n: number): string => String(n).padStart(2, "0");

/** Newest first, a row for each block. Dates and times are the person's own. */
export function blocksCsv(spent: readonly Spent[]): string {
  return toCsv([BLOCK_COLUMNS, ...spent.map((s) => {
    const d = new Date(s.at);
    return [`${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`, `${two(d.getHours())}:${two(d.getMinutes())}`, s.title, s.category ?? "", s.minutes, s.planned ?? ""];
  })]);
}
