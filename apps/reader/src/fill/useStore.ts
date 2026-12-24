import { useEffect, useRef, useState } from "preact/hooks";
import type { FillStore } from "./store";

/** What `pick` reads from the store, drawn again only when that changes: typing in one box redraws that box. */
export function useStore<T>(store: FillStore, pick: (s: FillStore) => T): T {
  const [, redraw] = useState(0);
  const value = pick(store);
  const last = useRef({ value, pick });
  last.current = { value, pick };
  useEffect(() => {
    const on = () => { if (!Object.is(last.current.pick(store), last.current.value)) redraw((n) => n + 1); };
    on(); // it may have changed between the first drawing and now
    return store.subscribe(on);
  }, [store]);
  return value;
}
