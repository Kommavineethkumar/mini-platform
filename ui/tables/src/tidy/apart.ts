// What makes an answer wrong and can be put right: figures that are not counted for the way they are written, and two groups that are
// most likely one. The only things "Tidy up" says without being asked. Pure.
import { readNumber, saysNothing } from "../file/values";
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

/** A column of figures that is not added up, and why: a few cells that are no number like the others, or more than one currency. */
export interface Unadded { column: number; odd: { row: number; text: string }[]; more: number; signs: string[] }
const FIGURE = /\b(?:how much|totals?|sum|add(?:ed)? up|average|mean|spend|spent|costs?|paid|earn(?:ed)?|highest|lowest|largest|smallest|biggest)\b/i;
const SHOWN = 2, LOOK_ROWS = 200;

/** Why the words of a question got no figure, when a column they ask for looks like one: named in them, or the only one there is. */
export function unadded(sheet: Sheet, words: string): Unadded | null {
  const typed = ` ${words.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `, found: Unadded[] = [];
  const named = (name: string): boolean => { const n = name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim(); return n !== "" && typed.includes(` ${n} `); };
  // A figure that can be asked for is what the words are about, unless they name another column.
  const others = sheet.columns.some((c) => c.kind === "number" && c.adds);
  for (const [c, column] of sheet.columns.entries()) {
    const said = named(column.name);
    if ((!said && (others || !FIGURE.test(words))) || (column.kind !== "text" && (column.kind !== "number" || column.adds))) continue;
    const u = column.kind === "text" ? oddOnes(sheet, c) : signsOf(sheet, c);
    if (!u) continue;
    if (said) return u;
    found.push(u);
  }
  return found.length === 1 ? found[0] ?? null : null;
}

function oddOnes(sheet: Sheet, column: number): Unadded | null {
  let points = 0, commas = 0, filled = 0;
  const point: number[] = [], comma: number[] = [];
  for (let r = 0; r < sheet.rows; r++) {
    const s = sheet.text(r, column).trim();
    if (!s || saysNothing(s)) continue;
    filled++;
    if (readNumber(s)) points++; else if (point.length <= filled / 2) point.push(r);
    if (readNumber(s, true)) commas++; else if (comma.length <= filled / 2) comma.push(r);
    // A column of words is told by its first cells.
    if (filled === LOOK_ROWS && Math.max(points, commas) * 2 < filled) return null;
  }
  const numbers = Math.max(points, commas), odd = points >= commas ? point : comma;
  // Most of it figures, and at least three of them: "3" and "12" among words are no amounts.
  if (numbers < 3 || numbers * 2 <= filled || !odd.length) return null;
  return { column, odd: odd.slice(0, SHOWN).map((row) => ({ row, text: sheet.text(row, column).trim() })), more: filled - numbers - Math.min(SHOWN, odd.length), signs: [] };
}

function signsOf(sheet: Sheet, column: number): Unadded | null {
  const signs = new Set<string>();
  for (let r = 0; r < sheet.rows && signs.size < 3; r++) { const n = readNumber(sheet.text(r, column)); if (n?.sign && !n.unit && n.sign !== "%") signs.add(n.sign); }
  return signs.size > 1 ? { column, odd: [], more: 0, signs: [...signs] } : null;
}
