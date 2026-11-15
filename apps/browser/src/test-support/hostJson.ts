/**
 * A value as the host's KV hands it back: the host stores JSON and reads it into serde_json maps, which keep their
 * keys sorted, so an object comes back with its keys in alphabetical order whatever order they were written in (at
 * every depth). A test double that returns what was written, in the order it was written, hides every comparison
 * that depends on key order (`JSON.stringify(stored) === JSON.stringify(mine)` is false on the real host for any
 * record whose keys were not written sorted).
 */
export function asHostRead<T>(value: T): T {
  if (Array.isArray(value)) return value.map(asHostRead) as T;
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => [k, asHostRead(v)])) as T;
  }
  return value;
}
