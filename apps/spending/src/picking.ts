// Several entries chosen in a list, to do one thing with all of them. A click or Space takes one in or out; Shift with a click or an arrow
// takes in all from where it began, as lists do on a computer.
import { useRef, useState } from "preact/hooks";

export interface Picking {
  on: boolean;
  has: (id: string) => boolean;
  start: (id?: string) => void;
  toggle: (id: string) => void;
  /** Takes in all between the last one that was pressed (or `from`) and this one. */
  reach: (to: string, from: string) => void;
  all: () => void;
  none: () => void;
  stop: () => void;
}

/** `shown`: the ids on screen, in their order. */
export function usePicking(shown: readonly string[]): Picking {
  const [ids, setIds] = useState<ReadonlySet<string> | null>(null);
  /** The same at once, for a second press before the page is drawn again. */
  const now = useRef(ids);
  const put = (next: ReadonlySet<string> | null): void => { now.current = next; setIds(next); };
  /** Where a reach begins, and what was chosen besides it. */
  const began = useRef<{ id: string; besides: ReadonlySet<string> } | null>(null);
  const set = (next: ReadonlySet<string>, from: string | null): void => { began.current = from === null ? null : { id: from, besides: next }; put(next); };
  return {
    on: ids !== null,
    has: (id) => !!ids?.has(id),
    start: (id) => set(new Set(id === undefined ? [] : [id]), id ?? null),
    toggle: (id) => { const next = new Set(now.current ?? []); if (!next.delete(id)) next.add(id); set(next, id); },
    reach: (to, from) => {
      const b = began.current && now.current && shown.includes(began.current.id) ? began.current : { id: from, besides: now.current ?? new Set<string>() };
      const [a = 0, z = 0] = [shown.indexOf(b.id), shown.indexOf(to)].sort((x, y) => x - y);
      began.current = b;
      put(new Set([...b.besides, ...shown.slice(Math.max(0, a), z + 1)]));
    },
    all: () => set(new Set(shown), null),
    none: () => set(new Set(), null),
    stop: () => { began.current = null; put(null); },
  };
}
