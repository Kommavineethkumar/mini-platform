// A way of looking at a page (cards or roadmap, an order) that comes back as the person left it. Kept in this app's kv, on
// this device; a value a link asks for shows without being remembered.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";

export const choiceKey = (id: string) => `portal.choice.${id}`;

// The last known choice for this session: it answers at once when a page is opened again, and when kv is missing or fails.
const remembered = new Map<string, string>();

/** Test hook: forget every remembered choice. */
export function forgetChoices() { remembered.clear(); }

/** One of `allowed`: the one a link asks for, else the person's last pick, else `fallback`. */
export function useChoice<T extends string>(id: string, allowed: readonly T[], fallback: T, linked?: T): [T, (next: T) => void] {
  const known = (v: unknown): v is T => (allowed as readonly unknown[]).includes(v);
  const [value, setValue] = useState<T>(() => {
    if (linked !== undefined) return linked;
    const last = remembered.get(id);
    return known(last) ? last : fallback;
  });
  // A pick made while kv is still being read wins over what kv says.
  const settled = useRef(linked !== undefined);
  useEffect(() => {
    if (settled.current || remembered.has(id)) return;
    let live = true;
    void (async () => {
      try {
        const v = await mini.kv.get<string>(choiceKey(id));
        if (!known(v)) return;
        if (!remembered.has(id)) remembered.set(id, v);
        if (live && !settled.current) setValue(v);
      } catch { /* kv unavailable: the page opens with its default */ }
    })();
    return () => { live = false; };
  }, [id]);
  const pick = useCallback((next: T) => {
    settled.current = true;
    remembered.set(id, next);
    setValue(next);
    void (async () => { try { await mini.kv.set(choiceKey(id), next); } catch { /* it stands for this session */ } })();
  }, [id]);
  return [value, pick];
}
