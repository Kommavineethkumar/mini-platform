// Which row names the columns. A file made for people often starts with a title, a date and an empty line; one made by a program
// may have no names at all.

import type { Kind } from "../types";
import { hasDigit, readNumber, readWhen, saysNothing } from "./values";

/** A cell as the choice sees it. */
export interface Peek { text: string; kind: Kind | "" }

export function peekText(text: string): Peek {
  const s = text.trim();
  if (!s || saysNothing(s)) return { text: s, kind: "" };
  if (!hasDigit(s)) return { text: s, kind: "text" };
  return { text: s, kind: readNumber(s) || readNumber(s, true) ? "number" : readWhen(s) ? "date" : "text" };
}

/** Rows looked at, and how far down a heading may start. */
export const LOOKED_AT = 200;
const FURTHEST = 20;

const isYear = (s: string): boolean => /^(?:19|20)\d\d$/.test(s);

/**
 * `at` is the row of names, or -1 where there is none; `from` is the first row of the table under it. Rows are those with
 * something in them; `line` says where each stands in the file.
 */
export function findHeading(cell: (row: number, col: number) => Peek, rows: number, cols: number, line: (row: number) => number): { at: number; from: number } {
  const n = Math.min(rows, LOOKED_AT);
  if (n === 0) return { at: -1, from: 0 };
  const seen: Peek[][] = [], filled: number[] = [];
  for (let r = 0; r < n; r++) {
    const row: Peek[] = [];
    let count = 0;
    for (let c = 0; c < cols; c++) { const p = cell(r, c); row.push(p); if (p.text) count++; }
    seen.push(row); filled.push(count);
  }
  const wide = [...filled].sort((a, b) => a - b)[Math.floor(n / 2)];
  const words = (r: number): boolean => seen[r].every((p) => p.kind === "" || p.kind === "text");
  const start = (r: number): number => seen[r].findIndex((p) => p.text !== "");
  const title = (r: number): boolean => {
    if (wide < 2) return false;
    // A list of names and figures may leave its first name empty; only a lone first cell is a title there.
    if (wide === 2) return filled[r] === 1 && filled[r + 1] >= 2 && start(r) <= start(r + 1);
    if (filled[r] < wide / 2) return true;
    return filled[r] < wide * 0.75 && filled[r + 1] >= wide * 0.9 && words(r + 1) && r + 2 < n && filled[r + 2] >= wide * 0.75 && !words(r + 2);
  };
  let top = 0;
  while (top < Math.min(FURTHEST, n - 1) && title(top)) top++;
  if (!isData(seen, top)) return { at: top, from: top + 1 };
  // Data right under a row that names only some of its columns.
  if (top > 0 && filled[top - 1] >= 2 && words(top - 1) && line(top - 1) + 1 === line(top)) return { at: top - 1, from: top };
  return { at: -1, from: top };
}

/** Whether a row looks like the ones under it rather than like their names. */
function isData(seen: readonly (readonly Peek[])[], top: number): boolean {
  const row = seen[top], under = seen.slice(top + 1);
  if (!under.length) return row.every((p) => p.kind === "" || p.kind === "number" || p.kind === "date");
  let same = 0, years = 0, again = false;
  for (let c = 0; c < row.length; c++) {
    const p = row[c];
    if (!p.kind) continue;
    let number = 0, date = 0, text = 0, yearly = 0;
    for (const u of under) {
      const q = u[c];
      if (q.kind === "number") { number++; if (isYear(q.text)) yearly++; } else if (q.kind === "date") date++; else if (q.kind === "text") text++;
      if (p.kind === "text" && q.text === p.text && u.some((x, i) => x.text !== row[i].text)) again = true;
    }
    const most = Math.max(number, date, text);
    if (!most) continue;
    const kind = most === number ? "number" : most === date ? "date" : "text";
    if (kind === "text") continue;
    // A name over figures settles it. So does a year or a month over amounts.
    if (p.kind !== kind) { if (most >= under.length * 0.5 || most > 2) return false; continue; }
    if (kind === "number" && isYear(p.text) && yearly * 2 < number) years++; else same++;
  }
  return same > 0 || (years === 0 && again);
}
