// A colour for each value of a column, the same in every view and after every change: one of the eight the kit draws people in
// (`--peer-0` to `--peer-7`). A value starts at a hue of its own, worked out from its words; while a column has eight values or fewer,
// one that meets another there takes the next free hue, so no two share one. Case and outer spaces do not count. A colour the person
// gave a value (cells/kinds.ts) goes before all of it: the app says which with `giveHues`, once for a sheet as it reads now.
import type { Sheet } from "@mini/tables";
import { once, wordsOf } from "@mini/tables/ask";

const HUES = 8;
const own = (fold: string): number => { let h = 0; for (const c of fold) h = (Math.imul(h, 31) + (c.codePointAt(0) ?? 0)) | 0; return (h ^ (h >>> 15)) & (HUES - 1); };

/** The hue the person chose for a value, by its words in small letters. */
export type ChosenHue = (col: number, fold: string) => number | undefined;
const chosen = new WeakMap<Sheet, ChosenHue>();
export const giveHues = (sheet: Sheet, by: ChosenHue): void => { chosen.set(sheet, by); };

/** The hue of a value of a column, 0 to 7, or null for an empty one. */
export function huesOf(sheet: Sheet, col: number): (value: string) => number | null {
  const taken = once(sheet, `hues:${col}`, () => {
    const { folds, counts } = wordsOf(sheet, col), values = folds.filter((f, i) => f && counts[i] > 0), hues = new Map<string, number>();
    if (values.length > HUES) return hues;
    const free = new Set(Array.from({ length: HUES }, (_, i) => i));
    for (const v of values.sort()) { let h = own(v); while (!free.has(h)) h = (h + 1) % HUES; free.delete(h); hues.set(v, h); }
    return hues;
  });
  return (value) => { const fold = value.trim().toLowerCase(); return fold ? chosen.get(sheet)?.(col, fold) ?? taken.get(fold) ?? own(fold) : null; };
}
