/** A value the test needs to exist: fails with a message that names it, instead of a later "cannot read properties of null". */
export function need<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`expected ${what}`);
  return value;
}
