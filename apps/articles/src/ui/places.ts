// Where the person stopped in a post that is not saved. A saved page keeps its own place (articles.saved.progress.v1); these are
// kept on this device, for the posts read last.
import { mini } from "@mini/sdk";

const KEY = "view:places", MOST = 60, AFTER_MS = 600;
let places = new Map<string, number>(), timer: ReturnType<typeof setTimeout> | undefined;

/** Reads what the last visit kept. A place of this visit is newer. */
export async function readPlaces(): Promise<void> {
  try {
    const kept = await mini.kv.get<unknown>(KEY);
    const old = Array.isArray(kept) ? kept.filter((x): x is [string, number] => Array.isArray(x) && typeof x[0] === "string" && typeof x[1] === "number" && x[1] > 0 && x[1] < 1) : [];
    places = new Map([...old, ...places]);
  } catch { /* this visit's own are enough */ }
}
export const placeIn = (key: string): number => places.get(key) ?? 0;
/** `at` from 0 to 1. At the start or the end there is nothing to come back to: 0 forgets it. */
export function keepPlace(key: string, at: number): void {
  if (!at && !places.has(key)) return;
  places.delete(key);
  if (at) places.set(key, Math.round(at * 1000) / 1000);
  while (places.size > MOST) places.delete(places.keys().next().value as string);
  clearTimeout(timer);
  timer = setTimeout(() => { void Promise.resolve().then(() => mini.kv.set(KEY, [...places])).catch(() => { /* it holds for this visit */ }); }, AFTER_MS);
}
/** For tests: as when Articles is opened anew. */
export const forgetPlaces = (): void => { places = new Map(); };
