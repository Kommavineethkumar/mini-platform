// Two groups of an answer that are most likely one: the only thing "Tidy up" says without being asked. Pure.
import type { Answer, Sheet } from "../types";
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
