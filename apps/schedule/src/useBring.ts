// Keeping what was brought to meetings (bring.ts) in storage.kv, on this device. One record for each event, read when its dialog
// opens or its card comes up. Several windows can hold the same event: every change is made on what is stored at that moment, one
// after the other, and a window reads again when it comes back on screen.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { NOTHING_KEPT, bringKey, changeKept, followed, readKept, type Kept } from "./bring";

const readStored = async (key: string): Promise<unknown> => (await mini.cap<{ value?: unknown }>("storage.kv", "get", { key }))?.value ?? undefined;
const read = async (key: string): Promise<Kept> => readKept(await readStored(key));

export interface BringStore {
  /** What is kept for an event of this schedule; undefined until it was read. */
  of: (event: string) => Kept | undefined;
  /** Reads it, once while it is held. `again`: also when it is. */
  load: (event: string, again?: boolean) => void;
  /** What is kept for an event right now, straight from this device. */
  read: (event: string) => Promise<Kept>;
  /** Changes it and answers what `fn` said. Throws, in plain words, when it cannot be kept. */
  change: <T>(event: string, fn: (kept: Kept) => { kept: Kept; said: T }) => Promise<T>;
  /** One date of an event became another event, or every date from it on did, or the event moved between Only me and everyone (`day` left out). */
  follow: (from: string, to: string, at?: { day: string; onwards: boolean }) => Promise<void>;
}

const NOT_KEPT = "This device could not keep that just now. Try again.";

/** `scope`: the schedule on screen, by its key; null while there is none, or while the lab is off. */
export function useBring(scope: string | null): BringStore {
  const [held, setHeld] = useState<{ of: string | null; map: ReadonlyMap<string, Kept> }>({ of: null, map: new Map() });
  const now = useRef(scope);
  now.current = scope;
  const asked = useRef(new Set<string>());
  /** Changes go one after the other, so two quick presses never write over each other. */
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const hold = useCallback((of: string, event: string, kept: Kept) => {
    if (now.current === of) setHeld((h) => ({ of, map: new Map([...(h.of === of ? h.map : []), [event, kept]]) }));
  }, []);
  useEffect(() => { asked.current.clear(); }, [scope]);

  const load = useCallback((event: string, again = false) => {
    if (!scope || (!again && asked.current.has(event))) return;
    asked.current.add(event);
    // After what is being written, so an old answer never takes its place.
    line.current = line.current.then(async () => hold(scope, event, await read(bringKey(scope, event)))).catch(() => { asked.current.delete(event); hold(scope, event, NOTHING_KEPT); });
  }, [scope, hold]);

  const write = useCallback(<T,>(event: string, fn: (kept: Kept) => { kept: Kept; said: T }): Promise<T> => {
    if (!scope) return Promise.reject(new Error(NOT_KEPT));
    const key = bringKey(scope, event);
    const work = line.current.catch(() => {}).then(async () => {
      const stored = await readStored(key).catch(() => { throw new Error(NOT_KEPT); });
      const { kept, said, store } = changeKept(stored, fn);
      if (store !== stored) {
        try {
          if (store !== undefined) await mini.cap("storage.kv", "set", { key, value: store }); else await mini.cap("storage.kv", "delete", { key });
        } catch { throw new Error(NOT_KEPT); }
      }
      asked.current.add(event);
      hold(scope, event, kept);
      return said;
    });
    line.current = work.catch(() => {});
    return work;
  }, [scope, hold]);

  const follow = useCallback<BringStore["follow"]>(async (from, to, at) => {
    if (!scope || from === to) return;
    const was = await read(bringKey(scope, from)).catch(() => NOTHING_KEPT);
    const go = at ? followed(was, at.day, at.onwards) : was;
    if (go.items.length > 0) await write(to, () => ({ kept: go, said: undefined }));
  }, [scope, write]);

  return { of: (event) => (scope && held.of === scope ? held.map.get(event) : undefined), load, read: async (event) => (scope ? read(bringKey(scope, event)) : NOTHING_KEPT), change: write, follow };
}
