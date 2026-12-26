// Which sites the person opens often, for what leads the front page. It is a count per site on this device and nothing more: no titles, no
// addresses, no times but the last one. A press on a post counts one; half of it is forgotten every 30 days.
import { mini } from "@mini/sdk";

const KEY = "view:opened", HALF = 30 * 86_400_000, MOST = 200;
/** So many posts of a site opened lately make it one that is opened often. */
export const OFTEN = 3;
type Count = [n: number, at: number];
let counts = new Map<string, Count>();

const left = ([n, at]: Count, now: number): number => n * 0.5 ** (Math.max(0, now - at) / HALF);
const isCount = (x: unknown): x is [string, number, number] => Array.isArray(x) && typeof x[0] === "string" && typeof x[1] === "number" && x[1] > 0 && Number.isFinite(x[1]) && typeof x[2] === "number";

export async function readOpened(): Promise<void> {
  try {
    const kept = await mini.kv.get<unknown>(KEY);
    // A press of this visit is newer than what was kept.
    if (Array.isArray(kept)) counts = new Map([...kept.filter(isCount).map(([id, n, at]): [string, Count] => [id, [n, at]]), ...counts]);
  } catch { /* nothing is opened often, then */ }
}
export function noteOpened(siteId: string, now = Date.now()): void {
  const was = counts.get(siteId);
  counts.delete(siteId);
  counts.set(siteId, [Math.round(((was ? left(was, now) : 0) + 1) * 100) / 100, now]);
  while (counts.size > MOST) counts.delete(counts.keys().next().value as string);
  void Promise.resolve().then(() => mini.kv.set(KEY, [...counts].map(([id, c]) => [id, ...c]))).catch(() => { /* it holds for this visit */ });
}
export const openedOften = (now = Date.now()): Set<string> => new Set([...counts].filter(([, c]) => left(c, now) >= OFTEN - 0.5).map(([id]) => id));
/** For tests: as when Articles is opened anew. */
export const forgetOpened = (): void => { counts = new Map(); };
