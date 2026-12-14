// Round two hundred and ninety-eight: a list read again whole (the Trust ledger's lines on `trust.changed`) keeps the very object it
// held for each item whose read is the same, so a row drawn again only when its item changes (`memo` on the item) is not drawn
// again for a read that changed nothing in it, as Activity keeps its events since round two hundred and ninety-five. No imports.

/** Whether two values read from JSON (or built from it) hold the same: plain objects, arrays and primitives, compared all through. */
export function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return Number.isNaN(a) && Number.isNaN(b);
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameData(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  const ra = a as Record<string, unknown>, rb = b as Record<string, unknown>;
  for (const k of ka) if (!Object.prototype.hasOwnProperty.call(rb, k) || !sameData(ra[k], rb[k])) return false;
  return true;
}

/**
 * `next`, in its own order and with only its own items, but with the object `held` had under the same id wherever it holds the
 * same (`sameData`). An item `next` lacks is gone: this keeps objects, never items.
 */
export function keepHeld<T extends { id: string }>(held: readonly T[] | undefined, next: T[]): T[] {
  if (!held?.length || !next.length) return next;
  const was = new Map<string, T>();
  for (const x of held) was.set(x.id, x);
  return next.map((x) => { const h = was.get(x.id); return h !== undefined && h !== x && sameData(h, x) ? h : x; });
}
