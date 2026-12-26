// Where on its page the person stopped reading in each PDF, so it opens again at that line and not at the top of the page. The page
// itself is kept with the recent PDFs. Kept as ownView.ts keeps a PDF's view: on this device, for each workspace and signed-in
// person, under a fingerprint of the file's place or bytes, never its name or words. Best effort: without it a PDF opens at its page.
import type { Place } from "./jumpBack";
import type { ViewShelf } from "./ownView";

/** The page and, of the page view, how far down it; of the reading view, the paragraph (an id made for it, not its words). */
export interface Spot { page: number; y?: number; block?: string }
interface Kept extends Spot { id: string; at: number }

/** PDFs whose place is kept; the ones read longest ago go first. */
export const MAX_SPOTS = 300;
const TRIES = 5;

export const spotsKey = (account: string | undefined): string => `mini.reader.spots.v1:${encodeURIComponent(account ?? "")}`;

export const spotOf = ({ page, at, block }: Place): Spot =>
  at ? { page: at.page, ...(at.y > 0 ? { y: Math.round(at.y * 1000) / 1000 } : {}) } : { page, ...(block ? { block } : {}) };
export const sameSpot = (a: Spot | null, b: Spot | null): boolean => a?.page === b?.page && a?.y === b?.y && a?.block === b?.block;

/** A stored list read back defensively: malformed lines are dropped, the newest first. */
export function readSpots(raw: unknown): Kept[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((e): e is Kept => !!e && typeof e.id === "string" && /^[0-9a-f]{32}$/.test(e.id) && Number.isFinite(e.at) && Number.isSafeInteger(e.page) && e.page >= 1)
    .map(({ id, at, page, y, block }) => ({ id, at, page,
      ...(typeof y === "number" && y > 0 && y <= 1 ? { y } : {}), ...(typeof block === "string" && block.length <= 80 ? { block } : {}) }))
    .sort((a, b) => b.at - a.at).slice(0, MAX_SPOTS);
}

export async function readSpot({ kv, workspace, account, id }: ViewShelf): Promise<Spot | null> {
  const kept = readSpots(await kv.get(spotsKey(account), workspace)).find((k) => k.id === id);
  if (!kept) return null;
  const { id: _id, at: _at, ...spot } = kept;
  return spot;
}

/** Keep it, over what another window kept meanwhile. */
export async function keepSpot({ kv, workspace, account, id }: ViewShelf, spot: Spot, now = Date.now()): Promise<void> {
  const key = spotsKey(account);
  for (let i = 0; i < TRIES; i++) {
    const cur = await kv.get(key, workspace);
    const next = [{ ...spot, id, at: now }, ...readSpots(cur).filter((k) => k.id !== id)].slice(0, MAX_SPOTS);
    const swapped = kv.compareExchange ? await kv.compareExchange(key, cur ?? undefined, next, workspace) : undefined;
    if (swapped === undefined) await kv.set(key, next, workspace);
    if (swapped !== false) return;
  }
}
