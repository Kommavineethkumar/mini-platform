// Find pages by what they said (Labs, `labsPageWords`; docs/design/find-by-words.md): the part that loads with the switch. It
// watches the page in front, reads it once the person has been on it for a moment, keeps its words (core/pageWordsStore.ts), lets
// them go with History, and answers History's search. What reads the kept words is this file and what it draws on the person's own
// screen (ui/PageWords*.tsx): there is no action for it, the worker does not know it, and nothing is sent.
import { computed, effect, signal, untracked } from "@preact/signals";
import { MIN_WORDS, NEVER_KV_KEY, normalisePageUrl, siteOf, wordCount } from "./core/lookAgain";
import { LOOK_FETCH_SCRIPT } from "./core/lookAgainCompose";
import { HISTORY_CLEARED_COMMAND, clearedVerdict, readHistoryCleared, tieVerdict, visitBook, visitFor, type HistoryCleared, type VisitBook } from "./core/lookAgainHistoryTie";
import { readSignedInList, signedInEntryFor, signedInSiteOf, touchSignedIn, withSignedIn, withoutSignedIn, type SignedInSite } from "./core/lookAgainSignedIn";
import { pagesHolding, passageFor, readQuery, type Listed, type Passage } from "./core/pageWords";
import { PAGE_SIGNS_SCRIPT, addressLeftOut, readSigns, responseLeftOut, signsLeftOut, type LeftOut } from "./core/pageWordsKeep";
import { WORDS_PREFIX, createPageWordsStore, type KeptPageText, type KeptRow, type PageWordsStore, type WordsKv } from "./core/pageWordsStore";
import { extractFromHtml } from "./core/reader";
import { KV, type HistoryEntry, type Tab } from "./core/types";
import { keepSignedInSiteAgain, keepSiteAgain, loadNeverList, neverKeepSite, ownNeverHosts, signedInSites } from "./lookAgain";
import { mini } from "./mini";
import { evalIn, pages, visible } from "./pages";
import { KEEPING_KEY, keptCopy, mayRead, pageWordsOn } from "./pageWordsLab";
import { onPageSignIn, onSignedIn } from "./signIns";
import { tabs } from "./state";
import { wv } from "./webview";

/** When a page in front is asked whether it was scrolled; at the last one it counts as read either way. */
export const LOOKS_MS: readonly number[] = [4000, 7000, 10_000];
const SIGNED_IN_KEY = "browser.pageWordsSignedIn";
/** Coming back to the Browser compares the kept pages with History at most this often. */
const TIE_EVERY_MS = 20_000;

const kv = (): WordsKv => ({
  get: (k) => mini.kv.get(k), set: (k, v) => mini.kv.set(k, v), delete: (k) => mini.kv.delete(k), list: (p) => mini.kv.list(p),
  ...(mini.kv.deleteMany ? { deleteMany: (keys: string[]) => mini.kv.deleteMany?.(keys) ?? Promise.resolve() } : {}),
  ...(mini.kv.compareExchange ? { compareExchange: (k: string, a: unknown, b: unknown) => mini.kv.compareExchange?.(k, a, b) ?? Promise.resolve(undefined) } : {}),
  rows: async (prefix, limit) => {
    const r = await mini.cap<{ entries?: { key: string; value: unknown }[] }>("storage.kv", "getPrefix", { prefix, limit });
    return Array.isArray(r?.entries) ? r.entries : [];
  },
});
let store: PageWordsStore | null = null;
const words = (): PageWordsStore => (store ??= createPageWordsStore({ kv: kv(), enabled: () => pageWordsOn.peek() }));

/** Counts what changed here, so what is drawn from the kept words reads them again. */
export const wordsRound = signal(0);
let listed: Promise<Listed[]> | null = null;
const changed = () => { listed = null; wordsRound.value++; };

const tabOf = (id: string): Tab | undefined => tabs.peek().tabs.find((t) => t.id === id);

// ---------------------------------------------------------------- sites the person signed in to

const mine = signal<SignedInSite[]>([]);
let saving: Promise<void> = Promise.resolve();
/** Read the list, and write what `fn` makes of it. One at a time. */
function saveSignedIn(fn: (list: SignedInSite[], now: number) => SignedInSite[] | null): Promise<void> {
  const run = saving.then(async () => {
    const now = Date.now(), list = readSignedInList(await mini.kv.get<unknown>(SIGNED_IN_KEY), now), next = fn(list, now);
    if (next && pageWordsOn.peek()) await mini.kv.set(SIGNED_IN_KEY, { v: 1, sites: next });
    mine.value = next ?? list;
  });
  saving = run.catch(() => {});
  return run;
}
/** The person signed in to a site: what it shows from now on may be theirs alone. What was kept of it goes, and nothing more is kept. */
async function signedIn(tabId: string, host: string, by?: "page"): Promise<void> {
  const site = signedInSiteOf(host), tab = tabOf(tabId);
  if (!site || !pageWordsOn.peek() || !tab || tab.private || tab.agent) return;
  await saveSignedIn((list, now) => withSignedIn(list, site, now, by));
  await words().forgetSite(site);
  changed();
}
const rules = () => ({ never: ownNeverHosts.peek(), signedIn: [...mine.peek(), ...signedInSites.peek()] });

// ---------------------------------------------------------------- reading the page in front

/** What became of a tab's page in this visit, by tab id: `visit` says which visit it was. In memory only. */
interface Outcome { visit: string; state: "kept" | "forgotten" | "left"; why?: LeftOut }
const outcomes = signal<Record<string, Outcome>>({});
/** Goes up to look at the page in front once more, when the person took back what kept it out. */
const again = signal(0);
const settle = (tabId: string, o: Outcome) => {
  outcomes.value = { ...Object.fromEntries(Object.entries(outcomes.peek()).filter(([id]) => tabOf(id))), [tabId]: o };
  wordsRound.value++;
};

/** Tabs whose page was opened at a sentence that has not been found yet. */
const lookedFor = new Set<string>();

/** One visit of a page: this tab, this load, this address. Null while it can't be read. */
function visitOf(tab: Tab | undefined): string | null {
  const p = tab && pages.peek()[tab.id], url = tab && normalisePageUrl(tab.url);
  if (!tab || !mayRead(tab) || !url || !p?.wvId || p.loading || p.failed || p.elsewhere || p.askEngine || tab.sleeping) return null;
  return JSON.stringify([p.wvId, p.loadCompletion ?? 0, url, tab.profile ?? ""]);
}

/** Read the page in front and keep its words, or say why not. "again": it was not scrolled yet, ask later. */
export async function readFront(tabId: string, visit: string, last: boolean): Promise<Outcome | "again" | null> {
  const tab = tabOf(tabId), url = tab && normalisePageUrl(tab.url);
  if (!tab || !url) return null;
  /** The switch, the tab, its page and its load are still the ones this began with. */
  const same = () => pageWordsOn.peek() && visitOf(tabOf(tabId)) === visit && outcomes.peek()[tabId]?.visit !== visit;
  const left = (why: LeftOut): Outcome => ({ visit, state: "left", why });
  // Opened from a search and still being looked through for the sentence: what was kept may be all that is left of it.
  if (lookedFor.has(tabId)) return "again";
  await loadNeverList();
  if (!same()) return null;
  const why = addressLeftOut(url, rules());
  if (why) return left(why);
  const signs = readSigns(await evalIn(tabId, PAGE_SIGNS_SCRIPT));
  if (!same() || !signs || normalisePageUrl(signs.url) !== url) return null;
  if (!last && !signs.scrolled) return "again";
  const not = signsLeftOut(url, signs) ?? responseLeftOut(await wv.docCache(pages.peek()[tabId]?.wvId ?? "").catch(() => null));
  if (!same()) return null;
  if (not) return left(not);
  const r = await evalIn<{ url?: unknown; html?: unknown } | null>(tabId, LOOK_FETCH_SCRIPT);
  if (!same() || typeof r?.html !== "string" || typeof r.url !== "string" || normalisePageUrl(r.url) !== url) return null;
  const article = extractFromHtml(r.html);
  if (wordCount(article.text) < MIN_WORDS) return left("short");
  const visitedAt = visitFor(await mini.kv.get<unknown>(KV.history).catch(() => undefined), url, tab.profile, Date.now());
  // The person may have excluded the site, or signed in, while the page was read.
  await loadNeverList();
  if (!same()) return null;
  const now = addressLeftOut(url, rules());
  if (now) return left(now);
  const kept = await words().record({ url, title: tab.title || article.title, text: article.text, ...(tab.profile ? { profile: tab.profile } : {}), ...(visitedAt !== undefined ? { visit: visitedAt } : {}) });
  if (!kept) return null;
  // Forgotten, or the site excluded, while it was written: it goes again.
  const was = outcomes.peek()[tabId];
  if ((was?.visit === visit && was.state === "forgotten") || addressLeftOut(url, rules())) { await words().forgetPages([{ url, profile: tab.profile }]); return null; }
  changed();
  return { visit, state: "kept" };
}

function watchFront(): () => void {
  let on = "", timers: ReturnType<typeof setTimeout>[] = [];
  const clear = () => { for (const t of timers) clearTimeout(t); timers = []; };
  const end = effect(() => {
    void pages.value;
    const id = tabs.value.activeId, tab = visible.value ? tabs.value.tabs.find((t) => t.id === id) : undefined;
    const visit = untracked(() => visitOf(tab)), now = visit ? `${again.value} ${id} ${visit}` : "";
    if (now === on) return;
    on = now;
    clear();
    if (!tab || !visit || untracked(() => outcomes.value[tab.id]?.visit === visit)) return;
    let busy = false, done = false;
    LOOKS_MS.forEach((ms, i) => {
      timers.push(setTimeout(() => {
        if (busy || done || on !== now) return;
        busy = true;
        void readFront(tab.id, visit, i === LOOKS_MS.length - 1).catch(() => null).then((o) => {
          busy = false;
          if (o && o !== "again") { done = true; settle(tab.id, o); }
        });
      }, ms));
    });
  });
  return () => { end(); clear(); };
}

// ---------------------------------------------------------------- what goes with History

/** History's list keeps its newest visits only, by count and by size (core/history.ts): a page older than all of them aged out, nobody deleted it. */
function book(raw: unknown): VisitBook | null {
  const b = visitBook(raw);
  if (!b || !Array.isArray(raw)) return b;
  let chars = 0;
  for (const h of raw as Partial<HistoryEntry>[]) chars += (h?.url?.length ?? 0) + (h?.title?.length ?? 0) + 70;
  return { ...b, full: b.full || chars > 850_000 };
}

let tieLast = 0, tieAgain: ReturnType<typeof setTimeout> | undefined;
/** Forget the pages whose visits History no longer has: deleted in Settings, by its own time limit, or with a project profile. */
export async function tieToHistory(cleared?: HistoryCleared): Promise<number> {
  tieLast = Date.now();
  const list = book(await mini.kv.get<unknown>(KV.history));
  if (!list && !cleared) return 0;
  let wait = false;
  const now = Date.now(), gone = await words().forget((r: KeptRow) => {
    const v = cleared ? clearedVerdict(r, list, now, cleared) : list ? tieVerdict(r, list, now) : "keep";
    if (v === "wait") wait = true;
    return v === "forget";
  });
  if (wait && !tieAgain) tieAgain = setTimeout(() => { tieAgain = undefined; void tieToHistory().catch(() => {}); }, 60_000);
  if (gone.length) changed();
  return gone.length;
}
const tieOnReturn = () => { if (Date.now() - tieLast >= TIE_EVERY_MS) void tieToHistory().catch(() => {}); };

/** Pages deleted in the Browser's own History (`pages`, `since`), or everything. */
export async function forgetWords(what?: { pages?: readonly { url: string; profile?: string }[]; since?: number }): Promise<void> {
  const since = what?.since;
  // What is open now is not read a second time in this visit: it was just deleted.
  outcomes.value = Object.fromEntries(tabs.peek().tabs.flatMap((t) => {
    const visit = visitOf(t), was = outcomes.peek()[t.id];
    const hit = !what || since !== undefined || what.pages?.some((p) => normalisePageUrl(p.url) === normalisePageUrl(t.url));
    return visit && hit ? [[t.id, { visit, state: "forgotten" as const }]] : was ? [[t.id, was]] : [];
  }));
  if (!what) await words().forgetAll();
  if (what?.pages) await words().forgetPages(what.pages);
  if (since !== undefined) await words().forget((r) => r.seen >= since);
  changed();
}

// ---------------------------------------------------------------- one page, for Site information

export type PageWordsState =
  | { state: "kept"; seen: number }
  | { state: "forgotten" }
  | { state: "soon" }
  | { state: "left"; why: LeftOut; site: string };
/** Whether Mini keeps this page's words, and if not, why. */
export async function wordsOfPage(tab: Pick<Tab, "id" | "url" | "profile">): Promise<PageWordsState> {
  await Promise.all([loadNeverList(), saveSignedIn(() => null)]);
  const site = siteOf(tab.url) ?? "", why = addressLeftOut(tab.url, rules());
  if (why) return { state: "left", why, site };
  const full = tabOf(tab.id), o = outcomes.peek()[tab.id], here = full && o?.visit === visitOf(full) ? o : undefined;
  if (here?.state === "forgotten") return { state: "forgotten" };
  const kept = await words().read(tab.url, tab.profile);
  if (kept) return { state: "kept", seen: kept.seen };
  return here?.state === "left" && here.why ? { state: "left", why: here.why, site } : { state: "soon" };
}
export async function forgetThisPage(tab: Pick<Tab, "id" | "url" | "profile">): Promise<void> { await forgetWords({ pages: [tab] }); }
/** "Never keep words from this site": on the one list of excluded sites, which Look again goes by too. */
export async function neverKeepWords(tab: Pick<Tab, "id" | "url">): Promise<void> { await neverKeepSite(tab.id, tab.url); await excluded(); }
/** Keep words from this site again: the person's own exclusion, or the one that came with signing in, is taken back. */
export async function keepWordsAgain(tab: Pick<Tab, "id" | "url">): Promise<void> {
  const site = siteOf(tab.url);
  if (!site) return;
  for (const h of ownNeverHosts.peek()) if (site === h || site.endsWith(`.${h}`)) await keepSiteAgain(h);
  const entry = signedInEntryFor(rules().signedIn, site)?.host;
  if (entry) {
    await saveSignedIn((list) => withoutSignedIn(list, entry));
    if (signedInEntryFor(signedInSites.peek(), site)) await keepSignedInSiteAgain(entry);
  }
  const { [tab.id]: _was, ...rest } = outcomes.peek();
  outcomes.value = rest;
  again.value++;
  wordsRound.value++;
}
const neverKey = computed(() => ownNeverHosts.value.join(" "));
/** The list of excluded sites changed, here or in another view: nothing of them stays. */
async function excluded(): Promise<void> {
  const never = ownNeverHosts.peek();
  if (!never.length) return;
  const gone = await words().forget((r) => never.some((n) => r.h === n || r.h.endsWith(`.${n}`)));
  if (gone.length) changed(); else wordsRound.value++;
}

export const spaceUsed = (): Promise<{ pages: number; bytes: number }> => words().size();

// ---------------------------------------------------------------- finding

export interface WordHit extends Passage { k: string; url: string; title: string; seen: number; profile?: string }
export interface WordHits { hits: WordHit[]; more: boolean }
export interface WordFilter { site?: string; since?: number; until?: number }
/** Pages whose sentences are read at once, and the most read for words in quotes, which only the text itself can settle. */
const READ_AT_ONCE = 48, MOST_READ = 480;

const load = (): Promise<Listed[]> => {
  if (listed) return listed;
  const p: Promise<Listed[]> = words().words().catch((e) => { if (listed === p) listed = null; throw e; });
  listed = p;
  return p;
};
/** History is open: what a search needs is brought in before the first letter. */
export const warmUp = (): void => { void load().catch(() => {}); };
/** History was closed: the words leave memory. */
export const letGo = (): void => { listed = null; };

/** The kept pages that say what was typed, best first, each with its sentence. */
export async function findWords(typed: string, most: number, only: WordFilter = {}): Promise<WordHits> {
  const q = readQuery(typed);
  if (!q || !pageWordsOn.peek()) return { hits: [], more: false };
  const never = ownNeverHosts.peek(), site = only.site;
  const found = pagesHolding(await load(), q, (p) => {
    const h = siteOf(p.url) ?? "";
    return (!site || h === site) && (only.since === undefined || p.seen >= only.since) && (only.until === undefined || p.seen <= only.until) && !never.some((n) => h === n || h.endsWith(`.${n}`));
  });
  const hits: WordHit[] = [], phrase = q.terms.some((t) => t.phrase), until = Math.min(found.length, phrase ? MOST_READ : Math.max(READ_AT_ONCE, most + 1));
  let at = 0;
  while (at < until && (at === 0 || hits.length <= most)) {
    const part = found.slice(at, Math.min(until, at + Math.max(READ_AT_ONCE, most + 1))), texts = await words().texts(part.map((p) => p.k));
    for (const p of part) {
      const page = texts.get(p.k), passage = page && passageFor(page.text, q, p.title);
      if (passage) hits.push({ ...passage, k: p.k, url: p.url, title: p.title, seen: p.seen, ...(p.profile ? { profile: p.profile } : {}) });
    }
    at += part.length;
  }
  // Words that stand together say more than the same words spread over a page. Among equals the order stays: whole words, then the newest.
  hits.sort((a, b) => b.here - a.here || b.near - a.near);
  return { hits: hits.slice(0, most), more: hits.length > most || at < found.length };
}

/** Mini's copy of a page, as it was read. */
export async function showCopy(page: { url: string; profile?: string }, query: string, why: "asked" | "missing" | "unread" = "asked", tabId?: string): Promise<boolean> {
  const p: KeptPageText | undefined = await words().read(page.url, page.profile);
  if (!p || !pageWordsOn.peek()) return false;
  keptCopy.value = { url: p.url, title: p.title, seen: p.seen, text: p.text, query, why, ...(tabId ? { tabId } : {}) };
  return true;
}
/**
 * Bring the page that was just opened to the sentence. When it is not there any more, or the page is gone, Mini's own copy shows,
 * and is not replaced by what the page says in this visit.
 */
export async function goToWords(tabId: string, hit: Pick<WordHit, "url" | "profile" | "quote">, query: string): Promise<void> {
  lookedFor.add(tabId);
  try {
    const { showPassage } = await import("./passageOpen"), came = await showPassage(tabId, hit.quote, true);
    if (came !== "missing" && came !== "unread" && came !== "unreadable") return;
    const visit = visitOf(tabOf(tabId));
    if (visit) settle(tabId, { visit, state: "kept" });
    if (visible.peek() && tabs.peek().activeId === tabId) await showCopy(hit, query, came === "missing" ? "missing" : "unread", tabId);
  } finally { lookedFor.delete(tabId); }
}

// ---------------------------------------------------------------- on and off

export function startPageWords(): () => void {
  void mini.kv.set(KEEPING_KEY, true).catch(() => {});
  void saveSignedIn(() => null).catch(() => {});
  void loadNeverList().then(() => tieToHistory()).catch(() => {});
  const stops = [
    watchFront(),
    onSignedIn((id, host) => { void signedIn(id, host).catch(() => {}); }),
    onPageSignIn((id, host) => { void signedIn(id, host, "page").catch(() => {}); }),
    // A site signed in to stays on the list while the person keeps visiting it.
    effect(() => {
      const t = tabs.value.tabs.find((x) => x.id === tabs.value.activeId), host = t && mayRead(t) ? siteOf(t.url) : null;
      if (host && touchSignedIn(mine.peek(), host, Date.now())) void saveSignedIn((list, now) => touchSignedIn(list, host, now)).catch(() => {});
    }),
    effect(() => { void neverKey.value; untracked(() => { void excluded().catch(() => {}); }); }),
    effect(() => { if (visible.value) untracked(tieOnReturn); }),
    mini.on?.("command", (c: { name?: string; args?: unknown } | null) => {
      const word = c?.name === HISTORY_CLEARED_COMMAND ? readHistoryCleared(c.args) : null;
      if (word) void tieToHistory(word).catch(() => {});
    }),
    // Another view, or the host, changed what is kept or which sites are excluded.
    mini.on?.("storage.changed", (raw: unknown) => {
      const e = raw as { key?: unknown; prefix?: unknown; workspace?: unknown } | null;
      if (typeof e?.workspace === "string" && e.workspace !== mini.context?.workspace) return;
      if (e?.key === NEVER_KV_KEY) void loadNeverList().catch(() => {});
      else if ((typeof e?.key === "string" && e.key.startsWith(`${WORDS_PREFIX}i.`)) || e?.prefix === WORDS_PREFIX) changed();
    }),
  ];
  return () => {
    for (const s of stops) if (typeof s === "function") s();
    clearTimeout(tieAgain); tieAgain = undefined;
    outcomes.value = {}; mine.value = []; listed = null;
  };
}

/** The switch is off: everything it kept is deleted. The person's own list of excluded sites stays, since Look again goes by it. */
export async function clearPageWords(): Promise<void> {
  await words().forgetAll();
  await mini.kv.delete(SIGNED_IN_KEY);
  await mini.kv.delete(KEEPING_KEY);
  changed();
}

/** Tests: another store, and nothing remembered. */
export function resetPageWordsForTests(s: PageWordsStore | null = null): void {
  store = s; listed = null; outcomes.value = {}; mine.value = []; tieLast = 0; keptCopy.value = null; lookedFor.clear();
  clearTimeout(tieAgain); tieAgain = undefined;
}
