// Keeping how long the way to an event and back takes (travel.ts) in storage.kv, on this device. One record for all events: an event's id is
// its own in every schedule, and what is kept is a few numbers. Several windows can hold it, so a change is made on what is stored at that
// moment, one after the other, and a window reads again when it comes back on screen.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { NO_WAYS, TRAVEL_KEY, readWays, storedWays, withWay, type Way, type Ways } from "./travel";

const AGAIN_MS = 10 * 60_000;
const read = async (): Promise<Ways> => readWays((await mini.cap<{ value?: unknown }>("storage.kv", "get", { key: TRAVEL_KEY }))?.value);

export interface TravelStore {
  ways: Ways;
  /** Keeps the way of these events; null takes it away. Shown at once. Throws, in plain words, when this device cannot keep it. */
  keep: (ids: readonly string[], way: Way | null) => Promise<void>;
}

export function useTravel(on: boolean): TravelStore {
  const [ways, setWays] = useState<Ways>(NO_WAYS);
  const line = useRef<Promise<unknown>>(Promise.resolve()), writing = useRef(0);
  useEffect(() => {
    if (!on) return;
    let alive = true;
    const again = () => { void line.current.then(read).then((kept) => { if (alive && writing.current === 0) setWays((was) => (JSON.stringify(storedWays(was)) === JSON.stringify(storedWays(kept)) ? was : kept)); }, () => { /* nothing is drawn beside the events then */ }); };
    const stop = mini.activeInterval(again, AGAIN_MS, { immediate: true, resume: "always" });
    return () => { alive = false; stop(); };
  }, [on]);
  const keep = useCallback((ids: readonly string[], way: Way | null): Promise<void> => {
    const set = (from: Ways) => ids.reduce((w, id) => withWay(w, id, way), from);
    setWays(set);
    writing.current++;
    const work = line.current.then(async () => {
      const next = set(await read());
      await mini.cap("storage.kv", "set", { key: TRAVEL_KEY, value: storedWays(next) });
    }).catch(() => { throw new Error("This device could not keep your travel time. Try again."); }).finally(() => { writing.current--; });
    line.current = work.catch(() => {});
    return work;
  }, []);
  return { ways, keep };
}
