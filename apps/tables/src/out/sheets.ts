// What is taken out of Tables, as a sheet of its own: the table with the rows and the order it has on screen, or its summary. Every way
// out (files.ts, paper.ts) reads one of these, so a file and a page of paper cannot say different things. Pure.
import type { Column, FileSheet } from "@mini/tables";
import type { Cross } from "@mini/tables/ask";
import { type Asked, byName, colsIn, figureName, type Shown } from "../views/summary/asked";

export interface OutSheet extends FileSheet { /** Totals: written in bold. */ strong?: (row: number) => boolean }

const plain = (c: Column): Column => { const { work: _, ...rest } = c; return rest; };
const bare = { name: "", formulas: false, notes: [], whole: true, formula: () => null } as const;

/** The table as it is on screen; `cols`: the columns there, in their order, where some are hidden or moved. What a formula or a worked-out column comes to is written as what it reads. */
export const tableOut = (shown: FileSheet, rows: readonly number[], cols: readonly number[] = shown.columns.map((_, c) => c)): OutSheet => ({ ...bare, columns: cols.map((c) => plain(shown.columns[c])), rows: rows.length, text: (r, c) => shown.text(rows[r], cols[c]), key: (r, c) => shown.key(rows[r], cols[c]) });

const LOOK = { prefix: "", suffix: "", decimals: 0, percent: false };
/** Figures are shown with a true minus, which no spreadsheet reads as one. */
const typed = (s: string): string => s.replace(/^\u2212/, "-");

/** The summary with the lines that are on screen: a closed group is one line. `totals`: with every total, or only what adds up to them. */
export function summaryOut(sheet: FileSheet, asked: Asked, x: Cross, lines: readonly Shown[], totals: boolean): OutSheet {
  const two = asked.rows.length > 1, cols = colsIn(x).filter((c) => totals || c.c >= 0 || !x.ask.across), many = x.ask.figures.length > 1;
  const columns = [...asked.rows.map((b): Column => ({ name: byName(sheet, b), kind: "text", adds: false, look: LOOK })), ...cols.map(({ c, figure }): Column => {
    const f = x.ask.figures[figure], m = f.measure, from = m.of === "rows" || m.of === "different" ? undefined : sheet.columns[m.column], own = figureName(sheet, f), name = !x.ask.across ? own : `${c < 0 ? "Total" : x.acrossLabel(c)}${many ? `, ${own}` : ""}`;
    if (f.part && !x.mixed(figure)) return { name, kind: "number", adds: false, look: { ...LOOK, suffix: "%", decimals: 1, percent: true } };
    return from?.kind === "date" ? { name, kind: "date", adds: false, look: LOOK, ...(from.timed ? { timed: true } : {}) } : { name, kind: "number", adds: true, look: from?.look ?? LOOK };
  })];
  // A group that stands open is told by its own lines; without totals it would be counted twice.
  const kept = [...lines.filter((l) => totals || !l.open).map((l) => l.line), ...(totals ? [x.all] : [])], first = new Map(x.first.map((l) => [l.a, l.label])), heads = asked.rows.length;
  const cellOf = (r: number, c: number) => { const { c: over, figure } = cols[c - heads], v = x.cell(kept[r], over, figure); return { v, percent: columns[c].look.percent && v.part !== undefined }; };
  return {
    ...bare, columns, rows: kept.length, strong: (r) => kept[r].a < 0 || (two && kept[r].b < 0),
    text(r, c) {
      const l = kept[r];
      if (c < heads) return l.a < 0 ? (c ? "" : "Total") : c ? (l.b < 0 ? "Total" : l.label) : first.get(l.a) ?? "";
      const { v, percent } = cellOf(r, c);
      return !v.n ? "" : percent ? `${((v.part ?? 0) * 100).toFixed(1)}%` : v.value === null ? "" : typed(v.shown === "–" ? "" : v.shown);
    },
    key(r, c) { if (c < heads) return null; const { v, percent } = cellOf(r, c); return !v.n ? null : percent ? (v.part ?? 0) * 100 : v.shown === "–" ? null : v.value; },
  };
}
