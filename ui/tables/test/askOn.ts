// Short ways to write a question down by the names of a table's columns, for the tests of the plain-words reader.
import type { Every, Filter, Question, Sheet } from "../src/types";

/** Monday 20 April 2026, at noon. */
export const NOW = Date.UTC(2026, 3, 20, 12), DAY = 86_400_000;
export const d = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);

/** Short ways to write a question down, by the names of the columns. */
export function on(sheet: Sheet) {
  const at = (name: string): number => { const i = sheet.columns.findIndex((c) => c.name === name); if (i < 0) throw new Error(`no column ${name}`); return i; };
  const q = (measure: Question["measure"]) => ({ by, every, only, ...rest }: Partial<Omit<Question, "by" | "measure">> & { by?: string; every?: Every } = {}): Question => ({
    measure, ...(by ? { by: { column: at(by), ...(every ? { every } : {}) } } : {}), only: only ?? [], ...rest,
  });
  return {
    rows: q({ of: "rows" }), sum: (c: string) => q({ of: "sum", column: at(c) }), average: (c: string) => q({ of: "average", column: at(c) }), middle: (c: string) => q({ of: "middle", column: at(c) }),
    highest: (c: string) => q({ of: "highest", column: at(c) }), lowest: (c: string) => q({ of: "lowest", column: at(c) }), different: (c: string) => q({ of: "different", column: at(c) }),
    any: (c: string, ...values: string[]): Filter => ({ column: at(c), is: "any", values }), none: (c: string, ...values: string[]): Filter => ({ column: at(c), is: "none", values }),
    has: (c: string, text: string): Filter => ({ column: at(c), is: "has", text }), empty: (c: string): Filter => ({ column: at(c), is: "empty" }), filled: (c: string): Filter => ({ column: at(c), is: "filled" }),
    from: (c: string, from: number): Filter => ({ column: at(c), is: "between", from }), to: (c: string, to: number): Filter => ({ column: at(c), is: "between", to }), span: (c: string, from: number, to: number): Filter => ({ column: at(c), is: "between", from, to }),
    /** Whole days, both included. */
    days: (c: string, from: string, to = from): Filter => ({ column: at(c), is: "between", from: d(from), to: d(to) + DAY - 1 }),
    notDays: (c: string, from: string, to = from): Filter => ({ column: at(c), is: "outside", from: d(from), to: d(to) + DAY - 1 }),
    /** 0 is Monday. */
    weekday: (c: string, ...days: number[]): Filter => ({ column: at(c), is: "weekday", days }),
    /** The rows with the highest (or lowest) of a column. */
    most: (c: string, top = 1): Pick<Question, "pick"> => ({ pick: { column: at(c), down: true, top } }), least: (c: string, top = 1): Pick<Question, "pick"> => ({ pick: { column: at(c), down: false, top } }),
    beside: (c: string, a: [string, string], b: [string, string]): Pick<Question, "compare"> => ({ compare: { column: at(c), of: [{ from: d(a[0]), to: d(a[1]) + DAY - 1 }, { from: d(b[0]), to: d(b[1]) + DAY - 1 }] } }),
  };
}
