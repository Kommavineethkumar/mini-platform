// "Add to project…" on the Browser's own things (Labs: Projects; docs/design/projects.md, "From inside an app"), the pure part: how a page is
// named to Mini. An open tab goes by its id, as its sidebar row does. A page no tab is open for (a link, a bookmark, a visit, a page saved for
// later) goes by its address, cleaned the way a project keeps one, so Mini finds it as it finds a page that was closed. What has no address
// that would open again (a file, one of Mini's own pages, an address that is too long) is left out.
import { pageUrl } from "@mini/types/pageAddress";
import { PICK_MAX, type PickNamed } from "@mini/types/projectPick";
import type { Tab } from "./types";
import { laterTitle } from "./readLater";
import { displayUrl } from "./url";

export interface PageToAdd { url: string; title: string; /** The tab it is open in, when that is what is meant. */ tabId?: string; /** The project profile it is from; absent is the personal one. */ profile?: string | null }

/** Nothing of a private tab, or of one an agent opened, goes in a project from here; a list shown in such a tab offers nothing either. */
export const mayAddFrom = (from: Pick<Tab, "private" | "agent"> | null | undefined): boolean => !from?.private && !from?.agent;

/** An open tab as a page to add. A preview has no row of its own yet, so it goes by its address. */
export const tabToAdd = (t: Pick<Tab, "id" | "url" | "title" | "peek" | "profile">, title = t.title): PageToAdd =>
  ({ url: t.url, title, ...(t.peek ? { profile: t.profile } : { tabId: t.id }) });

export interface Named { item: PickNamed; /** Its address as a project keeps it. */ url: string; profile?: string }
/** The pages Mini can be asked to add, each once, as many as one ask holds. `left`: how many have no address a project can keep. */
export function namedPages(pages: readonly PageToAdd[]): { named: Named[]; left: number; more: number } {
  const by = new Map<string, Named>();
  let left = 0;
  for (const p of pages) {
    const url = pageUrl(p.url);
    if (!url) { left++; continue; }
    // A title that only repeats the address could carry the part of it that was taken out.
    const title = laterTitle(p.title, p.url) || displayUrl(url) || url;
    if (!by.has(url)) by.set(url, { url, item: p.tabId ? { id: p.tabId, title } : { url, title }, ...(p.profile && !p.tabId ? { profile: p.profile } : {}) });
  }
  return { named: [...by.values()].slice(0, PICK_MAX.items), left, more: Math.max(0, by.size - PICK_MAX.items) };
}

/** The words of the row, when it is about several pages: said before the press when not all of them can go at once. */
export const addLabel = (n: number, what?: string): string =>
  n > PICK_MAX.items ? `Add the first ${PICK_MAX.items} to a project…` : what ? `Add ${what} to a project…` : "Add to project…";
/** What could not be asked for. */
export const leftWords = (left: number, of: number): string =>
  `${left} of ${of} ${left === 1 ? "is left out, because a project can't keep its address" : "are left out, because a project can't keep their addresses"}.`;
