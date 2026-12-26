// Questions and conditions name columns by their place. When a column comes or goes the places move: `to` says where each is now,
// or -1 where it is gone. A question that needs a column that is gone is no question any more. Pure.
import type { Filter, RowSort } from "@mini/tables";
import type { Asked } from "./asking";

export const filtersTo = (list: readonly Filter[], to: (column: number) => number): Filter[] => list.filter((f) => to(f.column) >= 0).map((f) => ({ ...f, column: to(f.column) }));

/** An order by several columns goes on without one that is gone; the next one then decides first. */
export function sortTo(sort: RowSort | null, to: (column: number) => number): RowSort | null {
  const [first, ...also] = sort ? [sort, ...(sort.also ?? [])].filter((s) => to(s.column) >= 0).map((s) => ({ column: to(s.column), down: s.down })) : [];
  return first ? { ...first, ...(also.length ? { also } : {}) } : null;
}

export function questionTo(q: Asked, to: (column: number) => number): Asked | null {
  const { measure, by, pick, compare } = q, needs = [measure.of === "rows" ? undefined : measure.column, by?.column, pick?.column, compare?.column];
  if (needs.some((c) => c !== undefined && to(c) < 0)) return null;
  return {
    ...q, measure: measure.of === "rows" ? measure : { ...measure, column: to(measure.column) },
    ...(by ? { by: { ...by, column: to(by.column) } } : {}), ...(pick ? { pick: { ...pick, column: to(pick.column) } } : {}), ...(compare ? { compare: { ...compare, column: to(compare.column) } } : {}),
  };
}
