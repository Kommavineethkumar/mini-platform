// How each PDF was last looked at: its size on the screen, and pages or the reading view. A contract in small print stays
// large and an invoice stays whole, whichever was open in between. Kept as bookmarks.ts keeps its pages: in the Reader's own
// storage on this device, for each workspace and signed-in person, under a fingerprint of the file's place or bytes, never
// its name. Best effort: when storage refuses, a PDF opens in the view last used, as one never opened does.
import { cleanPrefs, type Prefs } from "./core";
import type { PlaceKv } from "./filePlace";

export type OwnView = Pick<Prefs, "fit" | "zoom" | "view">;
interface Kept extends OwnView { id: string; at: number }
export interface ViewShelf { kv: PlaceKv; workspace: string; account: string | undefined; id: string }

/** PDFs whose view is kept; the ones changed longest ago go first. */
export const MAX_VIEWS = 300;
const TRIES = 5;

export const viewsKey = (account: string | undefined): string => `mini.reader.views.v1:${encodeURIComponent(account ?? "")}`;
export const ownOf = ({ fit, zoom, view }: Prefs): OwnView => ({ fit, zoom, view });
/** Whether a change to the preferences is one a PDF keeps for itself. */
export const touchesOwn = (edits: Partial<Prefs>): boolean => "fit" in edits || "zoom" in edits || "view" in edits;

/** A stored list read back defensively: malformed lines are dropped, the newest first. */
export function readViews(raw: unknown): Kept[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((e): e is Kept => !!e && typeof e.id === "string" && /^[0-9a-f]{32}$/.test(e.id) && typeof e.at === "number" && Number.isFinite(e.at))
    .map((e) => ({ ...ownOf(cleanPrefs(e)), id: e.id, at: e.at }))
    .sort((a, b) => b.at - a.at).slice(0, MAX_VIEWS);
}

/** The view this PDF was left in, or null for one that was never given its own. */
export async function readOwn({ kv, workspace, account, id }: ViewShelf): Promise<OwnView | null> {
  const kept = readViews(await kv.get(viewsKey(account), workspace)).find((k) => k.id === id);
  return kept ? { fit: kept.fit, zoom: kept.zoom, view: kept.view } : null;
}

/** Keep it, over what another window kept meanwhile. */
export async function keepOwn({ kv, workspace, account, id }: ViewShelf, own: OwnView, now = Date.now()): Promise<void> {
  const key = viewsKey(account);
  for (let i = 0; i < TRIES; i++) {
    const cur = await kv.get(key, workspace);
    const next = [{ ...own, id, at: now }, ...readViews(cur).filter((k) => k.id !== id)].slice(0, MAX_VIEWS);
    const swapped = kv.compareExchange ? await kv.compareExchange(key, cur ?? undefined, next, workspace) : undefined;
    if (swapped === undefined) await kv.set(key, next, workspace);
    if (swapped !== false) return;
  }
}

/** The same file is at another path now (home/): its line in `key`'s list goes along, unless there is one for the new path. Answers whether it went. */
export async function moveLine({ kv, workspace }: Pick<ViewShelf, "kv" | "workspace">, key: string, read: (raw: unknown) => { id: string }[], from: string, to: string): Promise<boolean> {
  for (let i = 0; i < TRIES; i++) {
    const cur = await kv.get(key, workspace), all = read(cur);
    if (!all.some((k) => k.id === from) || all.some((k) => k.id === to)) return false;
    const next = all.map((k) => (k.id === from ? { ...k, id: to } : k));
    const swapped = kv.compareExchange ? await kv.compareExchange(key, cur ?? undefined, next, workspace) : undefined;
    if (swapped === undefined) await kv.set(key, next, workspace);
    if (swapped !== false) return true;
  }
  return false;
}
