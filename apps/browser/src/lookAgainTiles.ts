// Look again (Labs) on Mini's own lists of pages (browse.html#look-again, "every visited link ... wears '2 changes since Tue', and
// Enter or a click opens the page at the change"): the new tab's Bookmarks and Recently visited tiles, and the rows of the
// Bookmarks page. These are the pages a person reads every day, so a tile for one whose kept reading holds changes not looked at yet
// wears the address bar's chip, and a plain click opens it at the change (the diff and the marks); Option-click opens it as it is now.
//
// Each page is looked up in the profile it would open in: the profile of the tab the list is shown in (a tile opens in that tab, a
// Bookmarks row in a new tab beside it, which takes the same profile). One local read per page, at most TILE_LOOKUPS, afresh each
// time the list is shown. Nothing is read with the switch off, in a private or Agent tab, or for a page Look again may not keep (the
// never-store list, sign-in and account addresses). Nothing is fetched, nothing is drawn in any page, nothing leaves the device.
//
// When kept text is forgotten (a Forget here or in History, the site panel, Forget what Mini saw, or another Browser view, heard
// through src/lookAgain.ts `lookAgainListeners`), the tiles and rows of those pages lose their chips at once, and a read still under
// way for one of them is dropped, so no tile offers to open a forgotten page at a change.
import { signal } from "@preact/signals";
import { barCount, barKey, type BarChange } from "./core/lookAgainBar";
import { historyLookups } from "./core/lookAgainHistory";
import type { Tab } from "./core/types";
import { readChange } from "./lookAgainBar";
import { lookAgainListeners, lookAgainOn, neverHosts } from "./lookAgain";

/** The tab a list of tiles is shown in; with none (no tab at all) no tile wears a chip. */
export type TileViewer = Pick<Tab, "private" | "agent" | "profile"> | null | undefined;

/** Most pages looked up per showing: the new tab shows at most 8 bookmarks and 6 recent sites; the Bookmarks page lists more. */
export const TILE_LOOKUPS = 60;

/** What each looked-up page found, by `barKey` (address and profile): its unseen changes, or null for none. */
const found = signal<Record<string, BarChange | null>>({});
const pending = new Map<string, Promise<BarChange | null | undefined>>();
let round = 0;

const viewerMay = (v: TileViewer): v is NonNullable<TileViewer> => !!v && !v.private && !v.agent;

/** The pages behind `urls` that may wear a chip, in the viewer's profile, each once. */
const lookups = (urls: readonly string[], v: NonNullable<TileViewer>, never: readonly string[], max = TILE_LOOKUPS) =>
  historyLookups(urls.map((url) => ({ url, by: "you" as const, ...(v.profile ? { profile: v.profile } : {}) })), never, max);

/** Start again: forget what was looked up (the list is shown afresh, in another tab or profile, or a tile was opened at its change). */
export function resetTileChanges(): void {
  round++;
  pending.clear();
  if (Object.keys(found.peek()).length) found.value = {};
}

/** Look up the unseen changes of the pages behind `urls`, one local read each. Answers when all are in. */
export async function lookUpTileChanges(urls: readonly string[], viewer: TileViewer): Promise<void> {
  if (!lookAgainOn.peek() || !viewerMay(viewer)) return;
  const r = round;
  const have = found.peek();
  const todo = lookups(urls, viewer, neverHosts.peek()).filter((p) => !(barKey(p.url, p.profile) in have));
  if (!todo.length) return;
  const results = await Promise.all(todo.map(async (page) => {
    const key = barKey(page.url, page.profile);
    let read = pending.get(key);
    if (!read) {
      read = readChange(page.url, page.profile).catch(() => undefined);
      pending.set(key, read);
    }
    return { key, read, value: await read };
  }));
  if (r !== round) return;
  const got: Record<string, BarChange | null> = {};
  for (const { key, read, value } of results) {
    if (pending.get(key) !== read) continue;
    pending.delete(key);
    if (value !== undefined) got[key] = value;
  }
  if (lookAgainOn.peek() && Object.keys(got).length) found.value = { ...found.peek(), ...got };
}

/** A tile's unseen changes, once looked up; undefined with none, while looking, or where none may be shown. */
export function tileChangeFor(url: string, viewer: TileViewer): BarChange | undefined {
  if (!lookAgainOn.value || !viewerMay(viewer)) return undefined;
  // Read the never-store list here too, so a site put on it after the lookup loses its chip at once.
  const page = lookups([url], viewer, neverHosts.value, 1)[0];
  if (!page) return undefined;
  const c = found.value[barKey(page.url, page.profile)];
  return c && barCount(c) > 0 ? c : undefined;
}

/** Drop the chips (and reads under way) of the pages `match` names: their kept text was forgotten. Keys are `profile\nurl`. */
export function dropTileChanges(match: (url: string, profile?: string) => boolean): void {
  const gone = (key: string) => {
    const i = key.indexOf("\n");
    const profile = key.slice(0, i);
    return match(key.slice(i + 1), profile || undefined);
  };
  for (const key of [...pending.keys()]) if (gone(key)) pending.delete(key);
  const was = found.peek();
  const keep = Object.entries(was).filter(([key]) => !gone(key));
  if (keep.length !== Object.keys(was).length) found.value = Object.fromEntries(keep);
}

lookAgainListeners.add({ forgot: dropTileChanges });

/** Tests: start again. */
export function resetTilesForTests(): void {
  resetTileChanges();
}
