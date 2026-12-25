// Site searches, the live half: the stored list (per workspace, as bookmarks are), what the person's own history adds to it, and reading
// the page in front when they ask to add its search. The rules are in core/siteSearch.ts and core/siteSearchPage.ts, the list on
// screen in ui/SiteSearches.tsx.
//
// Learned sites are worked out from history when a list is asked for and kept in memory only, so a private tab (which has no history)
// gets the kept list alone, and deleting history deletes them. Only the person changes the list; no agent action reads or writes it.
import { signal } from "@preact/signals";
import { historyFor } from "./core/identity";
import { learnSites, readSiteSearches, siteHost, siteSearchesOver, startingList, withLearned, type SiteSearch, type SiteSearchList } from "./core/siteSearch";
import { DESCRIPTION_WAIT_MS, fetchDescriptionScript, readDescription, readPageFacts, siteFromPage, siteSearchScript, takeDescriptionScript } from "./core/siteSearchPage";
import { TAB_WRITE_ATTEMPTS, tabWriter } from "./core/tabStore";
import { KV, type HistoryEntry, type Tab } from "./core/types";
import { hostOf, isWebUrl, searchUrl } from "./core/url";
import { capturePageActionSource, isCurrentPageActionSource } from "./integrations";
import { mini } from "./mini";
import { evalIn } from "./pages";
import { history, searchChoice, uid } from "./state";

export const siteSearches = signal<SiteSearchList>(startingList());
/** What the panel shows: the list, or the form for the page of a tab. Null while it is closed. */
export const siteSearchPanel = signal<{ view: "list" } | { view: "page"; tabId: string } | null>(null);

// ---------------------------------------------------------------- store

let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
};
const workspaceNow = () => mini.context?.workspace;

export function loadSiteSearches(): Promise<void> {
  const ws = workspaceNow();
  return serial(async () => {
    let list: SiteSearchList | null = null;
    // A list that could not be read leaves the built-in sites working; a change reads it again and refuses to write over it.
    try { list = readSiteSearches(await mini.kv.get<unknown>(KV.siteSearches, ws)); } catch { /* the sites Mini starts with */ }
    if (workspaceNow() === ws && list) siteSearches.value = list;
  });
}

/** Change the stored list on top of what is stored now: another Browser view may have changed it. `fn` answers null to leave it be. */
export function changeSiteSearches(fn: (s: SiteSearchList) => SiteSearchList | null): Promise<boolean> {
  const ws = workspaceNow();
  return serial(async () => {
    const write = tabWriter((cap, op, args) => mini.cap?.(cap, op, { ...args, expectedWorkspace: ws }), (key, value) => mini.kv.set(key, value, ws));
    const same = () => { if (workspaceNow() !== ws) throw new Error("The workspace changed."); };
    for (let attempt = 0; attempt < TAB_WRITE_ATTEMPTS; attempt++) {
      same();
      const raw = await mini.kv.get<unknown>(KV.siteSearches, ws);
      same();
      const cur = readSiteSearches(raw);
      if (!cur) throw new Error("The saved list of site searches could not be read.");
      const next = fn(cur);
      if (!next) return false;
      if (!await write(KV.siteSearches, raw, siteSearchesOver(raw, next))) continue;
      same();
      siteSearches.value = next;
      return true;
    }
    throw new Error("The list of site searches kept changing while saving.");
  });
}

/** Read the list now, and again when another view changes it or the workspace switches. */
export function startSiteSearches(): () => void {
  const load = () => { void loadSiteSearches(); };
  let hadHistory = history.peek().length > 0;
  const stops = [
    mini.on?.("context", () => { siteSearches.value = startingList(); load(); }),
    mini.on?.("storage.changed", (e: { appId?: string; workspace?: string; key?: string }) => {
      if (e.appId === mini.app?.id && e.workspace === workspaceNow() && e.key === KV.siteSearches) load();
    }),
    // Once history is deleted nothing can be learned from it, so the hosts that were not to be learned are forgotten with it.
    history.subscribe((h) => {
      const cleared = hadHistory && !h.length;
      hadHistory = h.length > 0;
      if (cleared && siteSearches.peek().gone.length) void changeSiteSearches((s) => (s.gone.length ? { ...s, gone: [] } : null)).catch(() => {});
    }),
  ];
  load();
  return () => { for (const stop of stops) stop?.(); };
}

// ---------------------------------------------------------------- the list for a tab

/** The tab the list is for: whether it is private, and its profile. */
type Viewer = { private?: boolean; agent?: boolean; profile?: string } | null | undefined;
type Learned = ReturnType<typeof learnSites>;
let learnedFrom: { visits: readonly HistoryEntry[]; engine: string; byScope: Map<string, Learned> } | null = null;
/** What a tab's own history teaches. Worked out once per history list, so a key press costs a lookup. */
function learnedFor(tab: Viewer): Learned {
  if (tab?.private) return [];
  const visits = history.value, engine = hostOf(searchUrl("x", searchChoice.value));
  if (learnedFrom?.visits !== visits || learnedFrom.engine !== engine) learnedFrom = { visits, engine, byScope: new Map() };
  const scope = tab?.profile ?? "";
  let found = learnedFrom.byScope.get(scope);
  if (!found) { found = learnSites(historyFor(visits, tab ? { agent: false, ...tab, private: false } : null), new Set([engine])); learnedFrom.byScope.set(scope, found); }
  return found;
}

let listed: { list: SiteSearchList; learned: Learned; all: SiteSearch[] } | null = null;
/** Every site a tab knows, the ones turned off included (what the panel lists). */
export function allSitesFor(tab: Viewer): SiteSearch[] {
  const list = siteSearches.value, learned = learnedFor(tab);
  if (listed?.list !== list || listed.learned !== learned) listed = { list, learned, all: withLearned(list, learned) };
  return listed.all;
}
/** The site searched under `id` from this tab, or undefined when it was turned off or taken away meanwhile. */
export const siteFor = (tab: Viewer, id: string | null | undefined): SiteSearch | undefined => (id ? allSitesFor(tab).find((s) => s.id === id && !s.off) : undefined);

// ---------------------------------------------------------------- the page in front

/** The menu offers it on a web page of the person's own: a private tab never adds to the list, and an agent's tab is not theirs. */
export const canAddSite = (t: Tab | null | undefined): t is Tab => !!t && !t.private && !t.agent && isWebUrl(t.url);
/** The kept search of this page's site, which the menu then offers to change. */
export const keptSiteOf = (url: string): SiteSearch | undefined => { const host = hostOf(url); return siteSearches.value.items.find((s) => siteHost(s) === host); };
export const siteMenuLabel = (url: string): string => (keptSiteOf(url) ? "Change this site’s search…" : "Add this site’s search…");

export type PageSite = { state: "found"; url: string; name: string; template: string } | { state: "none" | "loading" | "failed" | "gone" };
const wait = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); });
const inTime = <T>(p: Promise<T>): Promise<T | null> => Promise.race([p.catch(() => null), wait(8000).then(() => null)]);

/** Read what the tab's page says about searching its site. The answer counts only for the very page that was asked. */
export async function readPageSite(tabId: string): Promise<PageSite> {
  const source = capturePageActionSource(tabId);
  if (!source || source.private) return { state: "gone" };
  if (source.loading) return { state: "loading" };
  const current = () => isCurrentPageActionSource(source);
  const facts = readPageFacts(await inTime(evalIn<unknown>(tabId, siteSearchScript())));
  if (!current()) return { state: "gone" };
  if (!facts || hostOf(facts.url) !== hostOf(source.url)) return { state: "failed" };
  let description: ReturnType<typeof readDescription> = null;
  for (const url of facts.open) {
    const key = `__${uid("mini")}`;
    if (await inTime(evalIn<unknown>(tabId, fetchDescriptionScript(key, url))) !== true) break;
    for (let waited = 0; waited < DESCRIPTION_WAIT_MS && !description; waited += 200) {
      await wait(200);
      if (!current()) return { state: "gone" };
      const got = await inTime(evalIn<{ wait?: boolean; text?: unknown }>(tabId, takeDescriptionScript(key)));
      if (got?.wait) continue;
      if (typeof got?.text === "string") description = readDescription(got.text, facts.url);
      break;
    }
    if (description) break;
  }
  if (!current()) return { state: "gone" };
  const site = siteFromPage(facts, description);
  return site ? { state: "found", url: source.url, ...site } : { state: "none" };
}
