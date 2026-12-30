// A page of Builder whose code comes when it is first needed. `load` is one function for each page (`() => import("./Ship")`), and what
// it brought is kept for as long as Builder is open.
import { useEffect, useState } from "preact/hooks";

const moduleCache = new WeakMap<() => Promise<unknown>, unknown>();
const inflightCache = new WeakMap<() => Promise<unknown>, Promise<unknown>>();
/** How long after a try that failed the next one is. */
export const AGAIN_MS = 2000;

/** The page once `active`, or null until it is there. Without a connection to Mini it is asked for again until it comes. */
export function useLazy<T>(load: () => Promise<T>, active: boolean): T | null {
  const cached = moduleCache.get(load) as T | undefined;
  const [mod, setMod] = useState<T | null>(() => cached ?? null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!active || mod) return;
    const hit = moduleCache.get(load) as T | undefined;
    if (hit) { setMod(() => hit); return; }
    let cancelled = false, again: ReturnType<typeof setTimeout> | undefined;
    let p = inflightCache.get(load) as Promise<T> | undefined;
    if (!p) {
      p = load().then((m) => { moduleCache.set(load, m); return m; }).finally(() => { inflightCache.delete(load); });
      inflightCache.set(load, p);
    }
    p.then((m) => { if (!cancelled) setMod(() => m); }, () => { if (!cancelled) again = setTimeout(() => setTries((n) => n + 1), AGAIN_MS); });
    return () => { cancelled = true; clearTimeout(again); };
  }, [active, load, mod, tries]);
  return cached ?? mod;
}
