// Rows that are ordered by a live number trade places by themselves. While a person's pointer or keyboard is on them they keep
// the order they had, so the row under the hand is still that row when it is pressed; the numbers in them go on. Pure.

/** `rows` in the order `was` names. One that is new stands at the end; one that is gone leaves the others where they are. */
export function inOrder<T>(rows: readonly T[], was: readonly string[], id: (row: T) => string): T[] {
  const at = new Map(was.map((x, i) => [x, i]));
  return [...rows].sort((a, b) => (at.get(id(a)) ?? was.length) - (at.get(id(b)) ?? was.length));
}
