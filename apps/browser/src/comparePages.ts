// "Compare pages", the live half (Labs, `labsComparePages`; docs/design/compare-pages.md). The rules are core/compare.ts, the page
// scripts core/compareScript.ts, and the way in compareOpen.ts.
//
// Comparisons are kept in the Browser's storage on this device (`KV.comparePages`), per workspace, at most `MAX_COMPARISONS`.
// While one is in front, its pages that are open are read again after a load and every `AGAIN_MS`, and a value that changed says
// what it was. A page that is asleep is opened only when the person asks (making the comparison, or "Read again"): the tab they
// already have, without sound, and back to sleep after. No page is ever pressed or changed, and nothing leaves the device.
import { effect, signal } from "@preact/signals";
import {
  asMarkdown, MAX_PAGES, MIN_PAGES, NO_COMPARISONS, bounded, comparisonTitle, compareUrl, editIn, ownKey, parseComparisons, sameReading, takePicked, takeReading, withPages,
  type ComparePage, type Comparison, type Comparisons, type OwnCell,
} from "./core/compare";
import { pageFacts, type Fact, type PageFacts } from "./core/compareFacts";
import { comparePageScript, showValueScript, type ShowOutcome } from "./core/compareScript";
import { samePlace } from "./core/place";
import { findWordsScript } from "./core/siteCardScript";
import { MAX_PARTS, type CardPart } from "./core/siteCards";
import { KV, type Tab } from "./core/types";
import { hostOf } from "./core/url";
import { mayCompare, nameCompareTab, compareOn } from "./compareOpen";
import { validSelector } from "./elementView";
import { quietToast } from "./live";
import { mini } from "./mini";
import { ensurePage, evalIn, iframeSrc, pages, setTabMuted, sleepTab, visible, waitLoaded } from "./pages";
import { askPage, readPage } from "./siteCards";
import { dispatch, tabs, uid } from "./state";
import { activate, openTab, openToolTab } from "./tabActions";

/** How often the open pages of the comparison in front are read again; it slows down while nothing changes. */
export const AGAIN_MS = 15_000;
export const AGAIN_SLOW_MS = 60_000;
/** A page that says less than before, right after a load, is still drawing itself: it gets this long before it is believed. */
export const SETTLE_MS = 2_000;
const LOAD_MS = 15_000;

export const comparisons = signal<Comparisons>(NO_COMPARISONS);
/** The comparisons of this workspace have been read. */
export const compareLoaded = signal(false);
/** How each page of a comparison stands: being read, open here, asleep, closed, open in another view, or not readable. */
export type PageState = "reading" | "open" | "asleep" | "closed" | "elsewhere" | "unread";
export const pageStates = signal<Readonly<Record<string, PageState>>>({});
const setState = (pageId: string, s: PageState): void => { if (pageStates.peek()[pageId] !== s) pageStates.value = { ...pageStates.peek(), [pageId]: s }; };

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const tabOf = (id: string): Tab | undefined => tabs.peek().tabs.find((t) => t.id === id);
const workspaceNow = (): string | undefined => mini.context?.workspace;

// ---------------------------------------------------------------- what is kept

let loadedFor: { workspace: string | undefined } | null = null;
export async function loadComparisons(): Promise<void> {
  const workspace = workspaceNow();
  try {
    const next = parseComparisons(await mini.kv.get<unknown>(KV.comparePages));
    if (workspace !== workspaceNow()) return;
    comparisons.value = next; loadedFor = { workspace };
  } catch { if (loadedFor?.workspace !== workspace) comparisons.value = NO_COMPARISONS; }
  compareLoaded.value = true;
}
let writes: Promise<unknown> = Promise.resolve();
/** Change what is kept, over what another Browser view may have kept since. False when it could not be saved: nothing changed then. */
export function change(fn: (s: Comparisons) => Comparisons): Promise<boolean> {
  const workspace = workspaceNow();
  const run = writes.then(async () => {
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const raw = await mini.kv.get<unknown>(KV.comparePages);
        if (workspace !== workspaceNow()) return false;
        const before = parseComparisons(raw), next = fn(before);
        if (next === before) return true;
        const kept = bounded(next), swapped = await mini.kv.compareExchange?.(KV.comparePages, raw, kept);
        if (swapped === false) continue;
        if (swapped === undefined) await mini.kv.set(KV.comparePages, kept);
        if (workspace === workspaceNow()) { comparisons.value = kept; loadedFor = { workspace }; }
        return true;
      }
    } catch { /* said by the caller */ }
    return false;
  });
  writes = run;
  return run;
}
/** Change one comparison, and say so when it could not be saved. */
export async function edit(id: string, fn: (c: Comparison) => Comparison | null): Promise<boolean> {
  const ok = await change((s) => editIn(s, id, fn));
  if (!ok) mini.ui.toastError("Couldn't save this comparison. Try again in a moment.");
  return ok;
}
export const comparisonOf = (id: string): Comparison | undefined => comparisons.value.items.find((c) => c.id === id);
export const removeComparison = (id: string): Promise<boolean> => edit(id, () => null);

/**
 * Clear browsing data and Forget this site: with sites named, the pages from them (and from anything under them: www, shop…) read
 * since `since` (or ever) leave every comparison; without, every comparison made or used in that time goes.
 */
export const forgetCompared = (o: { origins?: readonly string[]; since?: number }): Promise<boolean> => change((s) => {
  if (!s.items.length) return s;
  if (!o.origins) return { v: 1, items: s.items.filter((c) => o.since !== undefined && Math.max(c.at, c.used) < o.since) };
  const sites = o.origins.map((x) => hostOf(x).replace(/^www\./, ""));
  const from = (p: ComparePage) => { const h = hostOf(p.url); return (o.since === undefined || p.readAt >= o.since) && sites.some((x) => !!x && (h === x || h.endsWith(`.${x}`))); };
  return { v: 1, items: s.items.map((c) => ({ ...c, pages: c.pages.filter((p) => !from(p)) })).filter((c) => c.pages.length) };
});

// ---------------------------------------------------------------- reading a page

/** The tab that shows a page of the comparison: its own while it is still there, else another of the person's at the same address. */
export function tabFor(p: Pick<ComparePage, "tabId" | "url" | "profile">): Tab | undefined {
  const fits = (t: Tab | undefined) => mayCompare(t) && samePlace(t.url, p.url) && (t.profile ?? undefined) === p.profile;
  const own = tabOf(p.tabId);
  return fits(own) ? own : tabs.peek().tabs.find(fits);
}
const isOpen = (tabId: string): boolean => { const p = pages.peek()[tabId]; return !!p && !p.failed && !p.elsewhere && (!!p.wvId || !!iframeSrc.peek()[tabId]); };
/** This document of this page: another load is another one. */
const documentOf = (tabId: string): string => { const p = pages.peek()[tabId]; return p ? `${p.wvId ?? "f"}|${p.loadStart ?? 0}|${p.loadCompletion ?? 0}|${tabOf(tabId)?.url ?? ""}` : ""; };

/** What each open page said last, with where it said it. Memory only, and only for the document it was read from. */
const readings = new Map<string, { doc: string; facts: PageFacts }>();
const heldFor = (tabId: string): PageFacts | undefined => { const r = readings.get(tabId); return r && r.doc === documentOf(tabId) ? r.facts : undefined; };

/** Read the page a tab has open. Null when it is not open here, still loading, or did not answer. Never a private or agent's tab. */
export async function readTab(tabId: string): Promise<PageFacts | null> {
  const tab = tabOf(tabId);
  if (!compareOn.peek() || !mayCompare(tab) || !isOpen(tabId) || pages.peek()[tabId]?.loading) return null;
  const doc = documentOf(tabId), facts = await askPage(tabId, comparePageScript(), (raw) => pageFacts(raw, tab.url));
  if (!facts || !compareOn.peek() || documentOf(tabId) !== doc) return null;
  readings.set(tabId, { doc, facts });
  if (readings.size > 60) readings.delete(readings.keys().next().value as string);
  return facts;
}

/** Open a sleeping tab's page for one look, without sound, and put it back. The person asked for it. */
async function readAsleep(tabId: string): Promise<PageFacts | null> {
  const muted = tabOf(tabId)?.muted, away = () => tabs.peek().activeId !== tabId;
  try {
    if (!muted) await setTabMuted(tabId, true);
    await dispatch({ type: "wake", id: tabId });
    const t = tabOf(tabId);
    if (!mayCompare(t)) return null;
    await ensurePage(t);
    if (!(await waitLoaded(tabId, LOAD_MS))) return null;
    const first = await readTab(tabId);
    if (first?.facts.length) return first;
    await sleep(SETTLE_MS);
    return (await readTab(tabId)) ?? first;
  } catch { return null; } finally {
    if (away() && tabOf(tabId)) await sleepTab(tabId, away).catch(() => {});
    if (!muted && tabOf(tabId)?.muted) await setTabMuted(tabId, false).catch(() => {});
  }
}

/** What the parts the person pointed at say now, by row. */
async function readPicked(c: Comparison, pageId: string, tabId: string): Promise<Record<string, string>> {
  const rows = c.own.flatMap((r) => { const find = r.cells[pageId]?.find; return find ? [{ id: r.id, find }] : []; }), said: Record<string, string> = {};
  for (let i = 0; i < rows.length; i += MAX_PARTS) {
    const some = rows.slice(i, i + MAX_PARTS), got = await readPage(tabId, some.map((r): CardPart => ({ id: r.id, label: "", as: "text", find: r.find })));
    some.forEach((r, n) => { const p = got?.parts[n]; if (p?.found && p.text) said[r.id] = p.text; });
  }
  return said;
}

const busy = new Set<string>();
/** Read one page of a comparison again. `wake`: also when its tab is asleep. True when something it says changed. */
export async function readAgain(id: string, pageId: string, wake = false): Promise<boolean> {
  const c = comparisonOf(id), page = c?.pages.find((p) => p.id === pageId), tab = page && tabFor(page);
  if (!c || !page || busy.has(pageId) || !compareOn.peek()) return false;
  if (!tab) { setState(pageId, "closed"); return false; }
  const info = pages.peek()[tab.id];
  if (info?.elsewhere) { setState(pageId, "elsewhere"); return false; }
  const asleep = !!tab.sleeping || !isOpen(tab.id);
  if (asleep && !wake) { setState(pageId, info?.failed ? "unread" : "asleep"); return false; }
  if (info?.loading && !asleep) { setState(pageId, "reading"); return false; } // the load's end brings it back here
  busy.add(pageId);
  if (asleep || !page.readAt) setState(pageId, "reading");
  try {
    let read = asleep ? await readAsleep(tab.id) : await readTab(tab.id);
    // Less than before may be a page still drawing itself: look once more before saying that something is gone.
    if (read && !asleep && (!read.facts.length || page.facts.some((f) => !read?.facts.some((n) => n.key === f.key)))) { await sleep(SETTLE_MS); read = (await readTab(tab.id)) ?? read; }
    const picked = asleep || !read ? {} : await readPicked(c, pageId, tab.id);
    if (!read) { setState(pageId, tabFor(page) ? (isOpen(tab.id) ? "unread" : "asleep") : "closed"); return false; }
    const got = read, now = Date.now();
    let changed = false;
    await change((s) => editIn(s, id, (cur) => {
      const with_ = takePicked(cur, pageId, picked), old = with_.pages.find((p) => p.id === pageId);
      if (!old) return cur;
      const next = { ...takeReading(old, got, now), tabId: tab.id };
      changed = with_ !== cur || !sameReading(old, next);
      // Nothing new: only a stale age is worth a write.
      if (!changed && now - old.readAt < 5 * 60_000) return cur;
      return { ...with_, pages: with_.pages.map((p) => (p.id === pageId ? next : p)) };
    }));
    setState(pageId, asleep && tabOf(tab.id)?.sleeping ? "asleep" : "open");
    return changed;
  } finally { busy.delete(pageId); }
}
/** Read every page again, one sleeping tab at a time. */
export async function readAllAgain(id: string): Promise<void> {
  const all = comparisonOf(id)?.pages ?? [], asleep = (p: ComparePage) => { const t = tabFor(p); return !!t && (!!t.sleeping || !isOpen(t.id)); };
  await Promise.all(all.filter((p) => !asleep(p)).map((p) => readAgain(id, p.id)));
  for (const p of all.filter(asleep)) await readAgain(id, p.id, true);
}

/**
 * While a comparison is in front: read its open pages now, after each load and every little while, so a new price shows, and open
 * the ones never read yet. Stops with the view, while the Browser is hidden, and with the switch.
 */
export function followComparison(id: string): () => void {
  const docs = new Map<string, string>(), asked = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined, still = 0, live = true, first: Promise<unknown> = Promise.resolve();
  const look = (): void => {
    const c = comparisonOf(id);
    if (!c || !live) return;
    for (const p of c.pages) {
      const tab = tabFor(p);
      if (!tab || tab.sleeping || !isOpen(tab.id)) {
        docs.delete(p.id);
        // Never read yet: the person just picked it, so its page is opened for a look, one at a time.
        if (tab && !p.readAt && !asked.has(p.id) && !pages.peek()[tab.id]?.elsewhere) { asked.add(p.id); setState(p.id, "reading"); first = first.then(() => (live ? readAgain(id, p.id, true) : false)); }
        else if (!busy.has(p.id) && !(asked.has(p.id) && !p.readAt)) void readAgain(id, p.id);
        continue;
      }
      const doc = documentOf(tab.id);
      if (docs.get(p.id) === doc || pages.peek()[tab.id]?.loading) continue;
      docs.set(p.id, doc);
      void readAgain(id, p.id);
    }
  };
  const again = (): void => {
    timer = setTimeout(async () => {
      const c = comparisons.peek().items.find((x) => x.id === id);
      if (live && c && visible.peek()) {
        const got = await Promise.all(c.pages.filter((p) => { const t = tabFor(p); return !!t && !t.sleeping && isOpen(t.id); }).map((p) => readAgain(id, p.id)));
        still = got.some(Boolean) ? 0 : still + 1;
      }
      if (live) again();
    }, still >= 4 ? AGAIN_SLOW_MS : AGAIN_MS);
  };
  const stop = effect(() => { void tabs.value.tabs; void pages.value; void comparisons.value; if (compareOn.value && visible.value && compareLoaded.value) look(); });
  again();
  void change((s) => editIn(s, id, (c) => (Date.now() - c.used > 60_000 ? { ...c, used: Date.now() } : c)));
  return () => { live = false; stop(); clearTimeout(timer); };
}

// ---------------------------------------------------------------- making one

const newPage = (t: Tab): ComparePage => {
  const held = heldFor(t.id), blank: ComparePage = { id: uid("p"), tabId: t.id, url: t.url, name: t.name || t.title || hostOf(t.url), site: hostOf(t.url), readAt: 0, facts: [], ...(t.profile ? { profile: t.profile } : {}) };
  return held ? takeReading(blank, held, Date.now()) : blank;
};
const pagesOf = (ids: readonly string[]): ComparePage[] => {
  const seen: string[] = [];
  return ids.map(tabOf).filter(mayCompare).filter((t) => !seen.some((u) => samePlace(u, t.url)) && !!seen.push(t.url)).slice(0, MAX_PAGES).map(newPage);
};
/** Make a comparison of these tabs. Null when fewer than two of them can be compared, or it could not be kept. */
export async function makeComparison(ids: readonly string[]): Promise<string | null> {
  const list = pagesOf(ids), now = Date.now();
  if (!compareOn.peek() || list.length < MIN_PAGES) return null;
  const c: Comparison = { id: uid("cmp"), at: now, used: now, pages: list, top: [], hidden: [], own: [] };
  return (await change((s) => ({ v: 1, items: [c, ...s.items] }))) ? c.id : null;
}
/** Make one and open its tab. False when more pages were named than a table holds, so the person picks. */
export async function openComparison(ids: readonly string[]): Promise<boolean> {
  if (pagesOf(ids).length < MIN_PAGES || new Set(ids).size > MAX_PAGES) return false;
  const id = await makeComparison(ids);
  if (!id) { mini.ui.toastError("Couldn't keep this comparison. Try again in a moment."); return true; }
  await nameCompareTab(await openToolTab(compareUrl(id)), comparisonTitle(comparisonOf(id)?.pages ?? []));
  return true;
}
export const addPages = (id: string, ids: readonly string[]): Promise<boolean> => { const list = pagesOf(ids); return edit(id, (c) => withPages(c, list)); };

/** The tabs that can be compared, at most `max`, each address once: the most recently used first. */
export function comparableTabs(max = 60): Tab[] {
  const seen = new Set<string>();
  return tabs.value.tabs.filter(mayCompare).sort((a, b) => b.lastActive - a.lastActive).filter((t) => !seen.has(t.url) && !!seen.add(t.url)).slice(0, max);
}
/** What the open pages are, for the picker's groups. Read on this device from the pages that are awake; nothing of it is kept. */
export const tabKinds = signal<Readonly<Record<string, PageFacts["kind"]>>>({});
export async function lookAtTabs(): Promise<void> {
  await Promise.all(comparableTabs(24).filter((t) => !t.sleeping && isOpen(t.id)).map(async (t) => {
    const kind = (heldFor(t.id) ?? (await readTab(t.id)))?.kind;
    if (tabKinds.peek()[t.id] !== kind) tabKinds.value = { ...tabKinds.peek(), [t.id]: kind };
  }));
}

// ---------------------------------------------------------------- back to the page

let jumps = 0;
/** Bring the page's tab forward; its own, or opened again when it was closed. Null when the person went elsewhere meanwhile. */
async function toPage(p: ComparePage): Promise<{ tabId: string; here: () => boolean } | null> {
  const mine = ++jumps, tab = tabFor(p), from = tabs.peek().activeId ?? undefined;
  const tabId = tab ? tab.id : await openTab(p.url, { ...(from ? { after: from } : {}), group: null, profile: p.profile ?? null });
  if (tab) await activate(tab.id);
  const here = () => mine === jumps && compareOn.peek() && tabs.peek().activeId === tabId && !!tabOf(tabId) && samePlace(tabOf(tabId)?.url ?? "", p.url);
  await waitLoaded(tabId, LOAD_MS);
  return here() ? { tabId, here } : null;
}
const show = async (tabId: string, find: CardPart["find"], words: string): Promise<ShowOutcome> => {
  const said = await evalIn<unknown>(tabId, showValueScript(find, words)).catch(() => null);
  return said === "shown" || said === "other" || said === "closed" ? said : "gone";
};
const named = (label: string): string => `“${label}”`;

/** A value was pressed: its tab comes forward, scrolled to the place that says it, lit for a moment. Says so when it is gone. */
export async function goToValue(id: string, pageId: string, key?: string): Promise<void> {
  const c = comparisonOf(id), page = c?.pages.find((p) => p.id === pageId);
  if (!c || !page) return;
  const own = c.own.find((r) => ownKey(r.id) === key), cell = own?.cells[pageId], kept = page.facts.find((f) => f.key === key);
  const at = await toPage(page);
  if (!at || !key) return;
  const label = own?.name ?? kept?.label ?? "";
  if (own) {
    if (!cell?.find) return;
    const r = await show(at.tabId, cell.find, "");
    if (r !== "shown" && at.here()) quietToast(r === "closed" ? `${named(label)} is in a closed part of this page.` : `The part you picked for ${named(label)} is gone from this page.`);
    return;
  }
  let fact: Fact | undefined, last: ShowOutcome = "gone", read = false;
  // A page that was just opened may still be drawing itself: it gets a few looks.
  for (const wait of [0, 700, SETTLE_MS]) {
    if (wait) await sleep(wait);
    if (!at.here()) return;
    const facts = ((wait ? undefined : heldFor(at.tabId)) ?? (await readTab(at.tabId)))?.facts;
    read ||= !!facts;
    fact = facts?.find((f) => f.key === key);
    if (!at.here()) return;
    if (fact?.at) last = await show(at.tabId, { path: fact.at }, fact.words ?? fact.text);
    if (last === "shown") return;
    if (last === "closed" || fact?.data) break;
  }
  if (last !== "closed" && !fact?.at) {
    const words = fact?.text ?? kept?.text ?? "", found = words ? await evalIn<unknown>(at.tabId, findWordsScript([{ label, text: words }])).catch(() => null) : null, path: unknown = Array.isArray(found) ? found[0] : null;
    if (!at.here()) return;
    if (validSelector(path)) last = await show(at.tabId, { path }, words);
  }
  if (!at.here() || last === "shown") return;
  if (!read) { quietToast("Mini couldn't look at this page just now."); return; }
  quietToast(last === "closed" ? `${named(label)} is in a closed part of this page.`
    : fact?.data ? `This page doesn't show ${named(label)} itself. It says so in its data for search engines.`
    : `This page no longer shows ${named(label)}.`);
}

export const PICK_TIP = "Click the value to compare · ↑ wider · Esc to cancel";
/** Let the person point at a value on the page for a row of their own, with the picker live cards use, then come back. */
export async function pickValue(id: string, rowId: string, pageId: string): Promise<void> {
  const back = tabs.peek().activeId, page = comparisonOf(id)?.pages.find((p) => p.id === pageId), at = page && await toPage(page);
  if (!at) return;
  const [{ pickElement }, { partsAt }] = await Promise.all([import("./elementPop"), import("./siteCardEdit")]);
  const got = await pickElement(at.tabId, { tip: PICK_TIP });
  if (got.state === "unavailable") { mini.ui.toastError("Mini can't point at parts of this page here. Type a note instead."); return; }
  if (got.state === "picked" && at.here()) {
    const [part] = await partsAt(at.tabId, [got.selector]), text = part && (await readPage(at.tabId, [part]))?.parts[0]?.text;
    if (part && text) { const cell: OwnCell = { find: part.find, text }; await edit(id, (c) => ({ ...c, own: c.own.map((r) => (r.id === rowId ? { ...r, cells: { ...r.cells, [pageId]: cell } } : r)) })); }
    else quietToast("That part has no words to compare. Try a part around it.");
  }
  if (back && tabOf(back) && tabs.peek().activeId === at.tabId) await activate(back);
}

/** Save to Notes: the same sheet as the Browser's "Save page to Notes", where the person looks it over and presses Save. */
export function saveToNotes(title: string, text: string): void {
  try { mini.ui.openView({ app: "dev.mini.notes", view: "capture", slot: "pane", params: { capture: { title, text, app: "Browser", prefer: "page" } } }); }
  catch (e) { quietToast((e as Error).message); }
}

/** How much of a page's words go along when the Agent is asked: as much as "Ask the agent about this page" takes. */
const ASK_TEXT = 4000;
/**
 * "Ask the Agent about these": the table, and each page with its address and, while it is open here, its words. The Agent opens with the
 * question filled in and all of it as chips the person can take out; nothing is asked before they send it.
 */
export async function askAgentAbout(id: string): Promise<void> {
  const c = comparisonOf(id);
  if (!c) return;
  const texts = await Promise.all(c.pages.map(async (p) => {
    const t = tabFor(p), said = t && isOpen(t.id) ? await evalIn<unknown>(t.id, `String(document.body?.innerText ?? "").slice(0, ${ASK_TEXT})`).catch(() => "") : "";
    return typeof said === "string" ? said : "";
  }));
  const now = comparisonOf(id);
  if (!now) return;
  const r = await mini.intents.send({ intent: "ask.agent", data: {
    prompt: `Compare these ${now.pages.length} pages. What are the differences that matter, and what does one page leave out that the others say?`,
    attachments: [{ kind: "text", title: "What the pages say, side by side", text: asMarkdown(now) }, ...c.pages.map((p, i) => ({ kind: "page", title: p.name, url: p.url, text: texts[i] ?? "" }))],
  } });
  if (r.ok || r.status === "cancelled") return;
  if (r.status === "none") quietToast("No Agent app is available for this action."); else if (r.error) quietToast(r.error.message);
}

/** Listen for the workspace changing and for what another Browser view keeps. Returns the stop. */
export function watchComparisons(): () => void {
  void loadComparisons();
  const stops = [
    mini.on("context", () => { if (loadedFor?.workspace !== workspaceNow()) { compareLoaded.value = false; comparisons.value = NO_COMPARISONS; void loadComparisons(); } }),
    mini.on("storage.changed", (e: { appId?: string; workspace?: string; key?: string } | undefined) => { if (e?.appId === mini.app.id && e.workspace === workspaceNow() && e.key === KV.comparePages) void loadComparisons(); }),
  ];
  return () => { for (const s of stops) s(); };
}

/** Tests: start over. */
export function resetCompareForTests(): void { readings.clear(); busy.clear(); writes = Promise.resolve(); loadedFor = null; compareLoaded.value = false; comparisons.value = NO_COMPARISONS; pageStates.value = {}; tabKinds.value = {}; jumps++; }
