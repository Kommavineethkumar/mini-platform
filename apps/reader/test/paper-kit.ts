// Test helper for "Put a PDF where it belongs": papers laid out as they are printed, through the real model builder. Everything
// in them is made up.
import { dayNumber } from "../src/labs/facts";
import type { PageItems } from "../src/pdf";
import { buildModel, type PageInput, type ReadingModel } from "../src/reading/model";

/** The day the tests are read on: 24 December 2026. */
export const TODAY = dayNumber(2026, 11, 24) as number;
export const on = (y: number, m: number, d: number): number => dayNumber(y, m - 1, d) as number;

/** A line of a page: "# " for a big one, a row of cells, or "" for a gap. Cells stand in columns, the last ones to the right. */
export type Row = string | readonly string[];
const COLUMNS: Record<number, number[]> = { 2: [50, 430], 3: [50, 300, 460], 4: [50, 200, 330, 460], 5: [50, 170, 270, 370, 480] };
export function page(rows: readonly Row[], pageNumber = 1): PageInput {
  const items: PageInput["items"] = [];
  let y = 760;
  for (const r of rows) {
    if (r === "") { y -= 16; continue; }
    const big = typeof r === "string" && r.startsWith("# "), h = big ? 18 : 10, cells = typeof r === "string" ? [big ? r.slice(2) : r] : r;
    y -= big ? 14 : 0;
    cells.forEach((str, i) => { if (str) items.push({ str, transform: [h, 0, 0, h, COLUMNS[cells.length]?.[i] ?? 50, y], width: str.length * h * 0.48, fontName: big ? "Helvetica-Bold" : "Helvetica" }); });
    y -= big ? 24 : 15;
  }
  return { pageNumber, width: 612, height: 792, items };
}
export interface Pages { model: ReadingModel; items(page: number): PageItems | undefined }
export function paper(...pages: (readonly Row[])[]): Pages {
  const inputs = pages.map((p, i) => page(p, i + 1));
  // As pdf.js gives them: a line ends where the next item stands lower.
  const items = inputs.map(({ items: all }) => ({ strs: all.map((t) => t.str), eol: all.map((t, i) => all[i + 1]?.transform[5] !== t.transform[5]) }));
  return { model: buildModel(inputs), items: (n) => items[n - 1] };
}
