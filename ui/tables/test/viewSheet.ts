// A small table written out as text, for the tests of the drawn parts.
import type { Column, FileSheet, Kind } from "../src/types";

const cols = (list: [string, Kind, Partial<Column>?][]): Column[] => list.map(([name, kind, more]) => ({ name, kind, adds: kind === "number", look: { prefix: "", suffix: "", decimals: 0, percent: false }, ...more }));
const DAY = /^(\d{4})-(\d\d)-(\d\d)$/;
export function sheetOf(columns: [string, Kind, Partial<Column>?][], cells: string[][], formulas: Record<string, string> = {}): FileSheet {
  const list = cols(columns);
  return {
    name: "", columns: list, rows: cells.length, notes: [], whole: true, formulas: Object.keys(formulas).length > 0,
    text: (r, c) => cells[r]?.[c] ?? "",
    key: (r, c) => {
      const t = cells[r]?.[c] ?? "", d = DAY.exec(t);
      if (list[c]?.kind === "date") return d ? Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3])) : null;
      if (list[c]?.kind === "yesno") return t === "Yes" ? 1 : t === "No" ? 0 : null;
      const n = Number(t.replace(/[$,]/g, ""));
      return list[c]?.kind === "number" && t && Number.isFinite(n) ? n : null;
    },
    formula: (r, c) => formulas[`${r}:${c}`] ?? null,
  };
}
const money = { look: { prefix: "$", suffix: "", decimals: 2, percent: false } };
export const spending = (): FileSheet => sheetOf(
  [["Item", "text"], ["Category", "text"], ["Date", "date"], ["Amount", "number", money], ["Tax", "number", money]],
  [
    ["Bread", "Food", "2026-01-04", "$4.00", "$0.40"], ["Train", "Travel", "2026-01-09", "$30.00", "$3.00"], ["Soup", "Food", "2026-02-02", "$6.50", "$0.65"],
    ["Refund", "Travel", "2026-03-10", "-$12.00", "-$1.20"], ["Lamp", "Home", "2026-03-12", "", ""], ["Rug", "Home", "2026-03-20", "ask Lin", ""],
  ], { "0:4": "D2/10", "1:4": "D3/10" });

/** Many rows and columns, worked out as they are read: nothing is kept. */
export const huge = (rows: number, columns: number): FileSheet => ({
  name: "", rows, notes: [], whole: true, formulas: false, formula: () => null,
  columns: Array.from({ length: columns }, (_, i) => ({ name: `Column ${i + 1}`, kind: i ? "number" as const : "text" as const, adds: i > 0, look: { prefix: "", suffix: "", decimals: 0, percent: false } })),
  text: (r, c) => (c ? String(r * c) : `row ${r + 1}`), key: (r, c) => (c ? r * c : null),
});
