// What the panel of one row says about it without drawing: the row's name, what a cell is worked out from, and the row as text to paste
// into a message. Pure.
import type { FileSheet, Sheet } from "@mini/tables";
import { workWords } from "../parts";

/** A line for each column that says something: "Owner: Lin". A cell of several lines begins under its name. */
export function rowAsText(sheet: Sheet, row: number): { text: string; html: string } {
  const lines = sheet.columns.flatMap((c, i) => { const t = sheet.text(row, i).trim(); return t ? [{ name: c.name, t }] : []; });
  const safe = (s: string): string => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`).replace(/\r?\n/g, "<br>");
  return {
    text: lines.map((l) => (/\n/.test(l.t) ? `${l.name}:\n${l.t}` : `${l.name}: ${l.t}`)).join("\n"),
    html: `<table>${lines.map((l) => `<tr><th align="left">${safe(l.name)}</th><td>${safe(l.t)}</td></tr>`).join("")}</table>`,
  };
}
/** What works a cell out, in words, or null for one that is typed. */
export function worksOut(sheet: FileSheet, row: number, col: number): string | null {
  const { work } = sheet.columns[col], formula = sheet.formula(row, col);
  if (work) return `Worked out: ${workWords(work, (c) => sheet.columns[c])}`;
  if (sheet.joined?.(row, col)) return "Joined with others in Excel: type in the first of them";
  return formula === null ? null : `Worked out by ${formula.replace(/^=/, "")}`;
}

const LOOKED_AT = 200, LONG = 60;
/** Columns whose cells are read rather than looked at: they get the whole width. Judged from some rows, and the names. */
export function longOnes(sheet: Sheet): ReadonlySet<number> {
  const step = Math.max(1, Math.floor(sheet.rows / LOOKED_AT)), out = new Set<number>();
  sheet.columns.forEach((c, i) => {
    if (c.kind !== "text") return;
    let filled = 0, long = 0;
    for (let r = 0; r < sheet.rows; r += step) { const t = sheet.text(r, i); if (t) { filled++; if (t.length > LONG || t.includes("\n")) long++; } }
    if (long * 5 > filled || (!filled && /\b(notes?|comments?|description|details)\b/i.test(c.name))) out.add(i);
  });
  return out;
}
