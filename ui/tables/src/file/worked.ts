// A column that works itself out, as a sheet shows it: each result as it will read in the file, worked out when it is looked at and
// not before, so that a table of 200,000 rows opens and changes as quickly with it as without. (work/ says what the results are.)

import type { Column, Work } from "../types";
import { type Cells, groupsIn, leadOf, reckon, shapeOf, written } from "../work/reckon";
import { namesThings } from "./column";
import { makeFormat } from "./formats";

/** What stands around it, by the numbers that rows and columns keep. */
export interface Around extends Cells {
  rows(): Iterable<number>;
  /** The columns there are. */
  columns(): readonly number[];
  /** Whether this column has a comma for the point. */
  comma(col: number): boolean;
  /** Figures are written by a number format, as Excel does. */
  workbook: boolean;
}
export interface Worked { column: Column; /** The number format its results are written with. */ code: string; value(row: number): number | string | null; text(row: number): string; key(row: number): number | null }

/** How far down a column is looked at for a number with its thousands apart, and how many columns are asked. */
const LOOK = 500, ASKED = 8;
type Groups = ReturnType<typeof groupsIn>;
/** Whether thousands stand apart: as the leading column writes them, or where it has none, as another does. Money without a hint has them apart. */
function groupsOf(from: Around, lead: number): Groups {
  const numbers = [lead, ...from.columns().filter((c) => c !== lead && from.column(c)?.kind === "number" && from.column(c)?.adds)].slice(0, ASKED);
  for (const c of numbers) {
    let looked = 0;
    for (const r of from.rows()) { if (++looked > LOOK) break; if (Math.abs(from.key(r, c) ?? 0) >= 1000) return groupsIn(from.text(r, c)); }
  }
  return from.column(lead)?.look.prefix.trim() ? "three" : "";
}

export function worked(w: Work, from: Around, name: string): Worked {
  const value = reckon(w, from, () => from.rows()), lead = leadOf(w, from);
  const groups = w.do === "math" ? groupsOf(from, lead) : "";
  const shape = shapeOf(w, from, groups !== ""), comma = from.comma(lead), { percent } = shape.look, format = from.workbook ? makeFormat(shape.code, false) : null;
  return {
    column: { name, kind: shape.kind, adds: shape.adds && !namesThings(name), look: shape.look }, value, code: shape.code,
    text: (r) => { const v = value(r); return v === null ? "" : typeof v === "string" ? v : format ? format.show(v) : written(percent ? Number((v * 100).toPrecision(15)) : v, shape, groups, comma); },
    key: (r) => { const v = value(r); return v === null || shape.kind === "text" ? null : typeof v === "string" ? (/^yes$/i.test(v) ? 1 : 0) : percent ? Number((v * 100).toPrecision(15)) : v; },
  };
}
