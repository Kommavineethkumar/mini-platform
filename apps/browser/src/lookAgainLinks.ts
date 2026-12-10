// Look again (Labs), the links on a page: the runtime. Once a tab's page has been read (src/lookAgain.ts, the same reading that
// keeps its text), the Browser reads the page's links (core/lookAgainLinks.ts LINKS_SCRIPT, read only), reads the Look again index
// once, and for each link whose page Mini kept in the tab's profile (at most LINK_LOOKUPS) one local read of what it kept
// (src/lookAgainBar.ts readChange). The pages holding changes the person has not looked at are listed by the address bar
// (ui/LookAgainLinks.tsx): "3 linked pages changed", and a press on one opens it at the change (src/lookAgainReload.ts).
//
// Nothing is drawn in the page and nothing is fetched: the site never learns which of its links Mini kept. Nothing is read for a
// private or Agent tab, with the switch off, or on a page Look again may not keep (the never-store list, sign-in and account
// addresses); linked pages Look again may not keep are never looked up. What was found goes with the tab's next load, the tab, the
// switch going off and forgetting (a forgotten page leaves the list at once).
import { signal } from "@preact/signals";
import { mayKeep, normalisePageUrl } from "./core/lookAgain";
import { barCount } from "./core/lookAgainBar";
import { LINKS_SCRIPT, keptLinks, readPageLinks, type LinkChange } from "./core/lookAgainLinks";
import type { Tab } from "./core/types";
import { lookAgainListeners, lookAgainOn, neverHosts, snapshots, type PageEval } from "./lookAgain";
import { readChange } from "./lookAgainBar";
import { tabs } from "./state";

/** What a tab's page links to that changed: the page it was read on and the rows, in page order. */
export interface PageLinkChanges { tabId: string; url: string; profile?: string; rows: LinkChange[] }

/** By tab id. Only tabs whose page links to a changed page. */
export const linkChanges = signal<Record<string, PageLinkChanges>>({});
/** The tab whose list is open (one at a time, like the diff panel). */
export const linksPanel = signal<string | null>(null);

/** Each lookup gets a number per tab, so one overtaken by a load or another lookup drops its answer. */
const runs = new Map<string, number>();
const tabOf = (tabId: string): Tab | undefined => tabs.peek().tabs.find((t) => t.id === tabId);

function drop(tabId: string): void {
  runs.set(tabId, (runs.get(tabId) ?? 0) + 1);
  const cur = linkChanges.peek();
  if (tabId in cur) { const { [tabId]: _gone, ...rest } = cur; linkChanges.value = rest; }
  if (linksPanel.peek() === tabId) linksPanel.value = null;
}

/** Take rows away wherever `gone` says (pages forgotten, a site put on the never-store list); a list left empty goes. */
function forget(gone: (url: string, profile?: string) => boolean): void {
  const cur = linkChanges.peek();
  let changed = false;
  const next: Record<string, PageLinkChanges> = {};
  for (const [id, l] of Object.entries(cur)) {
    if (gone(l.url, l.profile)) { changed = true; runs.set(id, (runs.get(id) ?? 0) + 1); continue; }
    const rows = l.rows.filter((r) => !gone(r.url, l.profile));
    if (rows.length !== l.rows.length) changed = true;
    if (rows.length) next[id] = rows.length === l.rows.length ? l : { ...l, rows };
  }
  if (!changed) return;
  linkChanges.value = next;
  const open = linksPanel.peek();
  if (open && !next[open]) linksPanel.value = null;
}

/**
 * Look up the changed pages a tab's page links to, with `evaluate` running scripts in that page. Answers how many it found
 * (0 when it may not look, the page moved on, or none changed).
 */
export async function lookUpLinks(tabId: string, evaluate: PageEval): Promise<number> {
  const run = (runs.get(tabId) ?? 0) + 1;
  runs.set(tabId, run);
  const tab = tabOf(tabId);
  const url = tab ? normalisePageUrl(tab.url) : null;
  if (!tab || !url || !mayKeep(tab, lookAgainOn.peek(), neverHosts.peek())) return 0;
  const profile = tab.profile;
  const still = () => {
    const now = tabOf(tabId);
    return runs.get(tabId) === run && lookAgainOn.peek() && !!now && !now.private && !now.agent
      && normalisePageUrl(now.url) === url && (now.profile ?? "") === (profile ?? "");
  };
  let raw: unknown;
  try { raw = await evaluate(LINKS_SCRIPT); } catch { return 0; }
  if (!still()) return 0;
  const links = readPageLinks(raw, url, neverHosts.peek());
  if (!links?.length) return 0;
  const kept = await snapshots().keptKeys().catch(() => new Set<string>());
  if (!still()) return 0;
  const ask = keptLinks(links, kept, profile);
  if (!ask.length) return 0;
  const found = await Promise.all(ask.map((l) => readChange(l.url, profile).then((c) => (c && barCount(c) > 0 ? { ...l, change: c } : null)).catch(() => null)));
  if (!still()) return 0;
  // Read the never-store list again: a site put on it while the reads ran is not listed.
  const rows = found.filter((r): r is LinkChange => !!r && mayKeep({ url: r.url }, true, neverHosts.peek()));
  const cur = linkChanges.peek();
  if (!rows.length) {
    if (tabId in cur) { const { [tabId]: _gone, ...rest } = cur; linkChanges.value = rest; }
    return 0;
  }
  linkChanges.value = { ...cur, [tabId]: { tabId, url, ...(profile ? { profile } : {}), rows } };
  return rows.length;
}

/** The changed pages a tab's page links to, while it still shows that page and they may be shown; undefined with none. */
export function linkChangesFor(tab: Pick<Tab, "id" | "url" | "private" | "agent" | "profile"> | null | undefined): PageLinkChanges | undefined {
  if (!tab || !lookAgainOn.value || tab.private || tab.agent) return undefined;
  const l = linkChanges.value[tab.id];
  if (!l || normalisePageUrl(tab.url) !== l.url || (tab.profile ?? "") !== (l.profile ?? "")) return undefined;
  const never = neverHosts.value;
  if (!mayKeep({ url: l.url }, true, never)) return undefined;
  const rows = l.rows.filter((r) => mayKeep({ url: r.url }, true, never));
  if (!rows.length) return undefined;
  return rows.length === l.rows.length ? l : { ...l, rows };
}

export const openLinks = (tabId: string): void => { linksPanel.value = tabId; };
export const closeLinks = (): void => { linksPanel.value = null; };

/** After a row was opened: it leaves the list (opening it at the change is looking at it). */
export function linkOpened(tabId: string, url: string): void {
  const l = linkChanges.peek()[tabId];
  if (!l) return;
  const rows = l.rows.filter((r) => r.url !== url);
  if (rows.length === l.rows.length) return;
  if (!rows.length) { drop(tabId); return; }
  linkChanges.value = { ...linkChanges.peek(), [tabId]: { ...l, rows } };
}

lookAgainListeners.add({
  loaded: (tabId) => drop(tabId),
  read: (tabId, _url, evaluate) => { void lookUpLinks(tabId, evaluate).catch(() => 0); },
  forgot: (match) => forget(match),
});

/** Tests: start again. */
export function resetLinksForTests(): void {
  for (const id of Object.keys(linkChanges.peek())) drop(id);
  runs.clear();
  linkChanges.value = {};
  linksPanel.value = null;
}
