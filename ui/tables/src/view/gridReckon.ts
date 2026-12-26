// What the grid has to read a whole column for: the figures under the columns and of the groups, and the two ends of a colour scale.
// A short table is read as it is drawn. A long one is read when it has been left alone for a moment, so that typing in it stays as
// quick as without any of this; until then the last figures stand.
import { useEffect, useMemo, useReducer, useRef } from "preact/hooks";
import { keysOf, wordsOf } from "../ask";
import type { Sheet } from "../types";
import { type Figure, figureOf, type GridLayout, grouped, type RowGroup, listed } from "./gridLayout";
import { endsIn, painter, whole } from "./gridRules";

const NONE: readonly number[] = [];
const colsWith = (totals: GridLayout["totals"]): number[] => (totals ?? []).flatMap((t, c) => (t ? [c] : []));
const LONG = 20_000, REST_MS = 350;
interface Calm { sheet: Sheet; rows: readonly number[] }
/** The sheet and its rows as they were when it was last quiet. Null while a long table has not been read yet, or nothing is asked of it. */
function useCalm(sheet: Sheet, rows: readonly number[], cols: readonly number[]): Calm | null {
  const asked = cols.length > 0, which = cols.join();
  const held = useRef<Calm | null>(null), [, paint] = useReducer((n: number) => n + 1, 0);
  const fresh = held.current?.sheet === sheet && held.current.rows === rows;
  if (!asked) held.current = null; else if (!fresh && sheet.rows <= LONG) held.current = { sheet, rows };
  useEffect(() => {
    if (!asked || (held.current?.sheet === sheet && held.current.rows === rows)) return;
    // One column at a time, with room between them for a key or a wheel: what is read is kept with the sheet.
    let next = 0, timer = 0;
    const read = () => {
      const c = cols[next++];
      if (c === undefined) { held.current = { sheet, rows }; paint(0); return; }
      if (sheet.columns[c]) { if (sheet.columns[c].kind === "text") wordsOf(sheet, c); else keysOf(sheet, c); }
      timer = window.setTimeout(read, 0);
    };
    timer = window.setTimeout(read, held.current ? REST_MS : 30);
    return () => clearTimeout(timer);
  }, [sheet, rows, which]);
  return held.current;
}

/** The figure under each of the sheet's columns, or null when none was asked for. */
export function useFeet(sheet: Sheet, rows: readonly number[], totals: GridLayout["totals"]): readonly (Figure | undefined)[] | null {
  const asked = !!totals?.some((t) => t), calm = useCalm(sheet, rows, colsWith(totals)), as = JSON.stringify(totals ?? null);
  return useMemo(() => (!asked ? null : sheet.columns.map((_, c) => (calm ? figureOf(calm.sheet, totals, c, calm.rows) : totals?.[c] ? { of: totals[c], shown: "…" } : undefined))), [calm, as, sheet.columns.length]);
}

export interface Groups {
  list: readonly number[];
  headings: readonly RowGroup[];
  places: readonly number[];
  /** Every group there is, closed or not. */
  keys: readonly string[];
  figures: (group: RowGroup) => readonly (Figure | undefined)[] | null;
  /** The closed groups that hide a row. */
  under: (row: number) => string[];
}
/** The rows with their headings among them, or null when they are not grouped. Like the order, the groups stand while someone types: a row goes to another group when the rows are put together again. */
export function useGroups(sheet: Sheet, rows: readonly number[], by: readonly number[] | undefined, shut: readonly string[] | undefined, totals: GridLayout["totals"]): Groups | null {
  const on = by?.filter((c) => !!sheet.columns[c]) ?? [], as = on.join(), sums = JSON.stringify(totals ?? null), asked = on.length > 0;
  const groups = useMemo(() => (asked ? grouped(sheet, rows, on) : null), [rows, as, sheet.columns.length]);
  const calm = useCalm(sheet, rows, asked ? colsWith(totals) : NONE), closed = shut?.join("\u0002") ?? "";
  // Reckoned for the groups in sight only, and once.
  const kept = useMemo(() => new WeakMap<readonly number[], (Figure | undefined)[]>(), [calm, sums]);
  return useMemo(() => {
    if (!groups) return null;
    const set = new Set(shut), { list, headings, keys } = listed(groups, set, on.length - 1), places: number[] = [];
    list.forEach((r, v) => { if (r < 0) places.push(v); });
    return {
      list, headings, places, keys,
      figures: (g) => {
        if (!calm || calm.rows !== rows) return null;
        let had = kept.get(g.rows);
        if (!had) { had = sheet.columns.map((_, c) => figureOf(calm.sheet, totals, c, g.rows)); kept.set(g.rows, had); }
        return had;
      },
      under: (row) => { if (!set.size) return []; const over = groups.filter((g) => set.has(g.key) && g.rows.includes(row)); return over.map((g) => g.key); },
    };
  }, [groups, closed, calm, kept]);
}

/** How the rules paint a cell, by the sheet's own columns, or null when there are none. */
export function usePaint(sheet: Sheet, rules: GridLayout["rules"]): ReturnType<typeof painter> {
  const as = JSON.stringify(rules ?? []), ranged = [...new Set((rules ?? []).filter((r) => !r.off && r.by !== "value").map((r) => r.col))], calm = useCalm(sheet, NONE, ranged);
  const ends = useMemo(() => new Map(calm ? ranged.map((c) => [c, calm.sheet.columns[c]?.kind === "text" ? null : endsIn(calm.sheet, c)] as const) : []), [calm, as]);
  return useMemo(() => painter((rules ?? []).filter(whole), ends), [as, ends]);
}
