// Two windows with one saved list. Each window holds the list in memory and writes it whole, a moment after a change, so the
// later write used to take the other window's change away. Here both are laid together, measured from what was stored when this
// window last read or wrote it: what only one of them changed is kept, and what either took out stays out. When both changed the
// same part of the same thing, this window's stands. Pure.

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/** One thing both windows have, part by part: this window's part where it changed it, else the other's. */
export function mergeParts<T extends object>(was: T, mine: T, theirs: T): T {
  if (mine === was || same(mine, was)) return theirs;
  if (same(theirs, was)) return mine;
  const out: Record<string, unknown> = {}, w = was as Record<string, unknown>, m = mine as Record<string, unknown>, t = theirs as Record<string, unknown>;
  for (const k of new Set([...Object.keys(t), ...Object.keys(m)])) {
    const from = same(m[k], w[k]) ? t : m;
    if (from[k] !== undefined) out[k] = from[k];
  }
  return out as T;
}

/** The list as both windows have it. The other window's order; what is new here goes before what it stood before here. */
export function mergeList<T extends object>(was: readonly T[], mine: readonly T[], theirs: readonly T[], id: (x: T) => string): T[] {
  const old = new Map(was.map((x) => [id(x), x])), here = new Map(mine.map((x) => [id(x), x])), there = new Set(theirs.map(id));
  const out = theirs.flatMap((t) => {
    const m = here.get(id(t)), w = old.get(id(t));
    return m ? [w ? mergeParts(w, m, t) : m] : w ? [] : [t]; // not here: taken out here, or new there
  });
  for (let i = mine.length - 1; i >= 0; i--) {
    const m = mine[i];
    if (!m || there.has(id(m)) || old.has(id(m))) continue; // there too, or taken out there
    const next = mine[i + 1], at = next ? out.findIndex((x) => id(x) === id(next)) : -1;
    if (at < 0) out.push(m); else out.splice(at, 0, m);
  }
  return out;
}

/** What a store keeps on this device, as this window last read or wrote it: the ground another window's change is measured from. */
export class SharedState<S> {
  private raw: string | null = null;
  private was: S;
  constructor(private readonly parse: (raw: string | null) => S, private readonly merge: (was: S, mine: S, theirs: S) => S) { this.was = parse(null); }
  read(raw: string | null): S { this.raw = raw; this.was = this.parse(raw); return this.was; }
  wrote(raw: string, state: S): void { this.raw = raw; this.was = state; }
  /** `mine`, changed here and not written yet, with what another window saved since. */
  laid(raw: string | null, mine: S): S {
    if (raw === null || raw === this.raw) return mine;
    const { was } = this;
    return this.merge(was, mine, this.read(raw));
  }
}
