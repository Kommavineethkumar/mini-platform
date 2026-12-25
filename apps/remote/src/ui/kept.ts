// What is being written on a card of the phone, kept while another tab is on show: the cards of a tab go when it does, and half a
// message must not go with them. Mobile holds it, in memory only, so it ends with the page. Without one around it, a card keeps its own.
import { createContext } from "preact";
import { useCallback, useContext, useLayoutEffect, useState } from "preact/hooks";

export class KeptWords {
  readonly #all = new Map<string, unknown>();
  readonly #heard = new Set<(key: string, value: unknown) => void>();
  get<T>(key: string, start: T): T { return this.#all.has(key) ? (this.#all.get(key) as T) : start; }
  set(key: string, value: unknown): void { this.#all.set(key, value); for (const f of [...this.#heard]) f(key, value); }
  listen(f: (key: string, value: unknown) => void): () => void { this.#heard.add(f); return () => { this.#heard.delete(f); }; }
}
export const Kept = createContext<KeptWords | null>(null);

/**
 * `useState`, whose value is still there the next time a card with this `key` is drawn. An answer that comes to a card that has gone
 * counts for the one drawn since. `start` is a plain value that never changes.
 */
export function useKept<T>(key: string, start: T): [T, (next: T | ((was: T) => T)) => void] {
  const shared = useContext(Kept), [own] = useState(() => new KeptWords()), all = shared ?? own;
  const [value, paint] = useState<T>(() => all.get(key, start));
  useLayoutEffect(() => all.listen((k, v) => { if (k === key) paint(() => v as T); }), [all, key]);
  const set = useCallback((next: T | ((was: T) => T)) => { all.set(key, typeof next === "function" ? (next as (was: T) => T)(all.get(key, start)) : next); }, [all, key]);
  return [value, set];
}
