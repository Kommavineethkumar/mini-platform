// Runs a routine from a view that shows how it went (../showing.ts), so that the run is not told in a pop-up as well.
import { mini } from "@mini/sdk";
import { SHOWING, SHOWING_BEAT_MS } from "../showing";

/** `run`, while the worker knows that its result shows here. The run starts with the press, and nothing about this can hold it up or fail it. */
export function showHere<T>(routineId: string, run: () => Promise<T>): Promise<T> {
  const key = SHOWING + routineId;
  let over = false;
  // Not kept: the run is told as always.
  const keep = (to: () => Promise<unknown>) => void Promise.resolve().then(to).catch(() => undefined);
  const say = () => { if (!over) keep(() => (mini.visible ? mini.kv.set(key, Date.now()) : mini.kv.delete(key))); };
  say();
  const beat = setInterval(say, SHOWING_BEAT_MS);
  const off = mini.on("visibility", say);
  const end = () => { over = true; clearInterval(beat); off?.(); keep(() => mini.kv.delete(key)); };
  const going = run();
  going.then(end, end);
  return going;
}
