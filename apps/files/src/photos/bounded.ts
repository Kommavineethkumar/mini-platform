// Go through photos (Labs): a shelf that holds up to so many bytes. What was not asked for the longest goes first, and nothing goes while
// somebody holds it. Pure but for what `drop` does.
export interface Shelf<T> {
  get(key: string): T | undefined;
  has(key: string): boolean;
  put(key: string, value: T, bytes: number): T;
  /** Keep `key` while it is on screen; the answer lets go of it. */
  hold(key: string): () => void;
  clear(): void;
  readonly bytes: number;
  readonly count: number;
}
export function makeShelf<T>(limit: number, drop: (value: T) => void = () => {}): Shelf<T> {
  const all = new Map<string, { value: T; bytes: number }>(), held = new Map<string, number>();
  let bytes = 0;
  const remove = (key: string) => { const one = all.get(key); if (!one) return; all.delete(key); bytes -= one.bytes; drop(one.value); };
  const tidy = () => { for (const key of all.keys()) { if (bytes <= limit) return; if (!held.get(key)) remove(key); } };
  return {
    get(key) { const one = all.get(key); if (!one) return undefined; all.delete(key); all.set(key, one); return one.value; },
    has: (key) => all.has(key),
    put(key, value, size) {
      remove(key);
      all.set(key, { value, bytes: size }); bytes += size;
      // What was just put here is about to be used: it stays even when it alone is over the limit.
      const free = this.hold(key); tidy(); free();
      return value;
    },
    hold(key) {
      let on = true;
      held.set(key, (held.get(key) ?? 0) + 1);
      return () => { if (!on) return; on = false; const n = (held.get(key) ?? 1) - 1; if (n > 0) held.set(key, n); else held.delete(key); };
    },
    clear() { for (const key of [...all.keys()]) remove(key); held.clear(); },
    get bytes() { return bytes; }, get count() { return all.size; },
  };
}
