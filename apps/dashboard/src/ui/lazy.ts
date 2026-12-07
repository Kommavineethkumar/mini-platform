import { useEffect, useState } from "preact/hooks";

const cache = new WeakMap<() => Promise<unknown>, unknown>();
const inflight = new WeakMap<() => Promise<unknown>, Promise<unknown>>();

export function useLazy<T>(load: () => Promise<T>, active: boolean): T | null {
  const cached = cache.get(load) as T | undefined;
  const [mod, setMod] = useState<T | null>(() => cached ?? null);
  useEffect(() => {
    if (!active || mod) return;
    const hit = cache.get(load) as T | undefined;
    if (hit) { setMod(() => hit); return; }
    let cancelled = false;
    let p = inflight.get(load) as Promise<T> | undefined;
    if (!p) {
      p = load().then((m) => { cache.set(load, m); inflight.delete(load); return m; });
      inflight.set(load, p);
    }
    void p.then((m) => { if (!cancelled) setMod(() => m); });
    return () => { cancelled = true; };
  }, [active, load, mod]);
  return cached ?? mod;
}
