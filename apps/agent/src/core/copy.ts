// One deep copy for everything Agent keeps or hands on. A background run works in Mini's own worker engine, and before
// Agent 1.37 that engine had no `structuredClone`: a line that called it passed every test, which run in Node, and stopped
// the person's run. Agent is updated on its own, so it still meets an older Mini. Call this, never `structuredClone` itself.

/** The copy where the engine has none: plain values, lists, dates, maps and sets, with what is `undefined` kept as it is. */
function copied(v: unknown, seen: Map<object, unknown>): unknown {
  if (typeof v === "function" || typeof v === "symbol") throw new TypeError(`A ${typeof v} cannot be copied.`);
  if (v === null || typeof v !== "object") return v;
  if (seen.has(v)) return seen.get(v);
  if (v instanceof Date) return new Date(v.getTime());
  if (v instanceof Map) {
    const out = new Map<unknown, unknown>();
    seen.set(v, out);
    for (const [k, x] of v) out.set(copied(k, seen), copied(x, seen));
    return out;
  }
  if (v instanceof Set) {
    const out = new Set<unknown>();
    seen.set(v, out);
    for (const x of v) out.add(copied(x, seen));
    return out;
  }
  if (Array.isArray(v)) {
    const out: unknown[] = [];
    seen.set(v, out);
    for (const x of v) out.push(copied(x, seen));
    return out;
  }
  if (Object.prototype.toString.call(v) !== "[object Object]") throw new TypeError("Only plain values can be copied.");
  const out: Record<string, unknown> = {};
  seen.set(v, out);
  // Defined, not assigned: a key named `__proto__` in stored JSON stays a key.
  for (const k of Object.keys(v)) Object.defineProperty(out, k, { value: copied((v as Record<string, unknown>)[k], seen), writable: true, enumerable: true, configurable: true });
  return out;
}

/** A deep copy that shares nothing with `v`. Throws on a function, as the standard one does. */
export function deepCopy<T>(v: T): T {
  return typeof globalThis.structuredClone === "function" ? globalThis.structuredClone(v) : (copied(v, new Map()) as T);
}
