// What this person deleted (deleted.ts), read from this device for the rooms that are open, and changed one at a time over what is
// stored right then. Keeping a copy never stands in the way of a delete: when it cannot be kept, the delete and its Undo are as before.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { deletedKey, readDeleted, writeDeleted, type Deleted } from "./deleted";

export interface DeletedList {
  shared: Deleted[];
  own: Deleted[];
  add: (own: boolean, d: Deleted | null) => void;
  /** Takes some off the list for good. Throws when that could not be stored. */
  drop: (own: boolean, keys: readonly string[]) => Promise<void>;
  look: () => void;
}
const EMPTY = { shared: [] as Deleted[], own: [] as Deleted[] };

export function useDeleted(shared: string | null, own: string | null): DeletedList {
  const [held, setHeld] = useState(EMPTY), at = useRef({ shared, own }), queue = useRef<Promise<unknown>>(Promise.resolve());
  at.current = { shared, own };
  const keyOf = (mine: boolean): string | null => { const r = mine ? at.current.own : at.current.shared; return r && deletedKey(r, mine); };
  const read = async (key: string) => readDeleted((await mini.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value, Date.now());
  const look = useCallback(() => {
    for (const mine of [false, true]) {
      const key = keyOf(mine);
      if (key) read(key).then((list) => { if (keyOf(mine) === key) setHeld((h) => ({ ...h, [mine ? "own" : "shared"]: list })); }, () => { /* the list stays as it was */ });
    }
  }, []);
  useEffect(() => { setHeld(EMPTY); look(); }, [shared, own, look]);
  const change = (mine: boolean, to: (now: Deleted[]) => Deleted[]): Promise<void> => {
    const key = keyOf(mine);
    if (!key) return Promise.resolve();
    const run = queue.current.then(async () => {
      const list = to(await read(key));
      await mini.cap("storage.kv", "set", { key, value: writeDeleted(list) });
      if (keyOf(mine) === key) setHeld((h) => ({ ...h, [mine ? "own" : "shared"]: list }));
    });
    queue.current = run.catch(() => undefined);
    return run;
  };
  return {
    ...held, look,
    add: (mine, d) => { if (d) change(mine, (now) => readDeleted(writeDeleted([d, ...now]), Date.now())).catch(() => { /* its Undo is still there */ }); },
    drop: (mine, keys) => change(mine, (now) => now.filter((d) => !keys.includes(d.key))),
  };
}
