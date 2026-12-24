// What makes an answer wrong and can be put right: figures that are not counted for the way they are written, and two groups that are
// most likely one. The only things "Tidy up" says without being asked. Pure.
import type { Answer, Sheet } from "../types";
import { reading } from "./numbers";
import { spellings } from "./spelling";

export interface Apart { column: number; from: string; to: string; /** How many other groups are like it. */ more: number }
const MOST = 400;

/** Groups of words that are written nearly alike. `left`: the ways of writing the person has said are meant (parts' own ids). */
export function apart(sheet: Sheet, a: Answer, left?: (column: string, from: string) => boolean): Apart | null {
  const by = a.question.by, column = by && sheet.columns[by.column];
  if (!by || !column || column.kind !== "text" || a.groups.length > MOST) return null;
  const groups = a.groups.filter((g) => !g.rest && g.label !== `No ${column.name}`);
  const slips = spellings(column.name, { list: groups.map((g) => g.label), counts: groups.map((g) => g.rows.length) }).flatMap((s) => s.slips.map((x) => ({ from: groups[x.word]?.label ?? "", to: s.to })))
    .filter((x) => x.from !== x.to && !left?.(column.name, x.from));
  const [first] = slips;
  return first ? { column: by.column, ...first, more: slips.length - 1 } : null;
}

/** How many of the rows an answer had to leave out hold a figure after all, and in which column. */
export function uncounted(sheet: Sheet, a: Answer): { column: number; cells: number } | null {
  const m = a.question.measure, column = m.of === "rows" ? undefined : sheet.columns[m.column];
  if (m.of === "rows" || !a.left.other || column?.kind !== "number" || !column.adds) return null;
  let cells = 0;
  for (const r of a.rows) {
    if (sheet.key(r, m.column) !== null) continue;
    const one = reading(sheet.text(r, m.column));
    if (one && (!one.point || !one.comma || one.point.n === one.comma.n)) cells++;
  }
  return cells ? { column: m.column, cells } : null;
}
