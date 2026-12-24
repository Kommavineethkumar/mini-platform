import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { NO_PREFS, type StartPrefs, readStartPrefs } from "../core/startPrefs";

/** Where the choices are kept. Absent outside Mini, where they last as long as Builder is open. */
export interface PrefsStore { get(): Promise<unknown>; set(prefs: StartPrefs): Promise<void> }

/**
 * Start's choices, read each time Start opens (`shown`), and a way to change them. A change shows at once and is made again on
 * what is kept, one after the other, so two Builder windows do not undo each other's pins. A write that fails still holds here.
 */
export function useStartPrefs(store: PrefsStore | undefined, shown: boolean): [StartPrefs, (change: (now: StartPrefs) => StartPrefs) => void] {
  const [prefs, setPrefs] = useState<StartPrefs>(NO_PREFS);
  const line = useRef<Promise<void>>(Promise.resolve());
  /** Counts the changes made here: what was read before a newer one is not shown over it. */
  const seq = useRef(0);
  useEffect(() => {
    if (!store || !shown) return;
    let live = true;
    line.current = line.current.then(async () => {
      const at = seq.current;
      const kept = readStartPrefs(await store.get());
      if (live && seq.current === at) setPrefs(kept);
    }).catch(() => {});
    return () => { live = false; };
  }, [store, shown]);
  const change = useCallback((how: (now: StartPrefs) => StartPrefs) => {
    const at = ++seq.current;
    setPrefs(how);
    if (!store) return;
    line.current = line.current.then(async () => {
      const next = how(readStartPrefs(await store.get()));
      await store.set(next);
      if (seq.current === at) setPrefs(next);
    }).catch(() => {});
  }, [store]);
  return [prefs, change];
}
