// Look again (Labs, browse.html#look-again): when to read a page's text and keep it (first step), and the change chip and its
// diff panel (second step, ui/LookAgain.tsx). The store, the baseline rule and the noise filter are in core/lookAgain.ts. With
// the Labs switch (`labsLookAgain`) off nothing is read, kept or shown, and turning it off forgets what was kept (also at
// start-up, so a switch turned off while Mini was closed forgets too).
//
// The chip: once a page's text is read and kept, if it holds changes the person has not seen (pendingChanges), the tab gets a
// change note and the address bar shows "Changed since Tue: …". Seeing the changes moves the baseline forward, change by change
// (core/lookAgainSeen.ts): a change counts as seen when its row in the diff panel has been on screen or it was the current mark in
// the page, and the baseline moves only once every change has been seen, never on a reload or on time spent on the page. Until
// then the chip comes back on every visit, saying how many are not seen yet ("Mark all as seen" in the panel settles the rest).
// The note stays on the tab for the rest of the visit, so the panel can be opened again.
//
// The never-store list: on top of the built-in hosts (core/lookAgain.ts), the panel's "Never keep this site" puts the page's site
// on the person's own list in storage.kv (NEVER_KV_KEY) and forgets what was kept from it. The list is read again before each
// page is kept, so a site added in another Browser view counts too; History lists it, with a way to take a site off.
//
// Marks in the page (third step, src/lookAgainMarks.ts): the changed passages marked on the page itself. Their state is here
// (pageMarks) so that everything that drops a note, a load or the switch going off also drops the marks.
//
// Look again in place of Reload (fourth step, src/lookAgainReload.ts): `keptPages` says which tabs show a page with a kept earlier
// reading (the Reload control then reads "Look again"), `lookingAgain` is a Look again under way or what it found, and `nextRead`
// lets it wait for the reading after its reload. Both are cleared with everything else here.
//
// On the way back to a place (fifth step, src/lookAgainPlace.ts): `placeReturn` is what going back to a pinned tab's place found
// in the reading after it ("Changed since you were here: 2 passages", or nothing changed). It goes with the next load, the switch
// and forgetting, like `lookingAgain`.
import { computed, effect, signal, type ReadonlySignal } from "@preact/signals";
import {
  MAX_NEVER_HOSTS, MIN_WORDS, NEVER_KV_KEY, createSnapshotStore, looksSignedIn, mayKeep, normalisePageUrl, pendingChanges, readNeverList, siteOf, snapshotKey,
  type DiffEntry, type NeverList, type SnapshotKv, type SnapshotStore,
} from "./core/lookAgain";
import { COMPOSED_FORMAT, LOOK_FETCH_SCRIPT } from "./core/lookAgainCompose";
import { HISTORY_CLEARED_COMMAND, HISTORY_TIE_GRACE_MS, clearedVerdict, readHistoryCleared, tieVerdict, visitBook, visitFor, type HistoryCleared } from "./core/lookAgainHistoryTie";
import { addSeen, changeIds, unseenCount } from "./core/lookAgainSeen";
import { forgottenBetween, lookStorageChange } from "./core/lookAgainElsewhere";
import { clearMarksScript, type MarkPassage } from "./core/lookAgainMarks";
import { rewritePairs } from "./core/lookAgainBefore";
import { gapStops, type GapStop } from "./core/lookAgainGaps";
import { extractFromHtml } from "./core/reader";
import {
  SIGNED_IN_KV_KEY, readSignedInList, signedInEntryFor, signedInSiteOf, touchSignedIn, withSignedIn, withoutSignedIn,
  type SignedInList, type SignedInSite,
} from "./core/lookAgainSignedIn";
import type { ReturnState } from "./core/lookAgainPlace";
import { KV, type Tab } from "./core/types";
import { mini } from "./mini";
import { onSignedIn } from "./signIns";
import { ready, settings, tabs } from "./state";

/** The Browser app's own Labs switch (manifest setting `labsLookAgain`, off by default). */
export const lookAgainOn = computed(() => settings.value.labsLookAgain === true);

let offRevision = 0;
/** A comparison started before the switch went off belongs to the old setting, even if it is on again. */
export const lookAgainOffRevision = (): number => offRevision;

let store: SnapshotStore | null = null;
/** The snapshot store over the Browser's storage.kv. */
export function snapshots(): SnapshotStore {
  store ??= withNotes(createSnapshotStore({ kv: mini.kv as SnapshotKv, enabled: () => lookAgainOn.peek(), never: () => neverHosts.peek() }));
  storeKv ??= mini.kv as SnapshotKv;
  return store;
}
let storeKv: SnapshotKv | null = null;
const kvNow = (): SnapshotKv => { if (!storeKv) snapshots(); return storeKv!; };

/**
 * The hosts whose pages are never kept, on top of the built-in list: the person's own never-store list ("Never keep this site",
 * `ownNeverHosts`) and the sites they signed in to through Mini (`signedInSites`, core/lookAgainSignedIn.ts). Read at start-up
 * and before each page is kept; every check that keeps pages out reads this one list.
 */
export const neverHosts = signal<string[]>([]);
/** The person's own never-store list, as History lists it with a way to take a site off. */
export const ownNeverHosts = signal<string[]>([]);
/** Sites the person signed in to through Mini (a Vault login filled, the sign-in dialog answered), newest first. */
export const signedInSites = signal<SignedInSite[]>([]);

function publishNever(): void {
  const own = ownNeverHosts.peek();
  neverHosts.value = [...own, ...signedInSites.peek().map((s) => s.host).filter((h) => !own.includes(h))];
}

let neverIssued = 0;
let neverApplied = 0;

/** Read the never-store list. Ignore a reply overtaken by a newer read or a confirmed local write. */
export async function loadNeverList(): Promise<string[]> {
  const kv = kvNow();
  const revision = ++neverIssued;
  try {
    const raw = await kv.get<unknown>(NEVER_KV_KEY);
    if (kv === storeKv && revision > neverApplied) {
      neverApplied = revision;
      ownNeverHosts.value = readNeverList(raw);
    }
  } catch { /* keep what we have */ }
  try { signedInSites.value = lookAgainOn.peek() ? readSignedInList(await kv.get<unknown>(SIGNED_IN_KV_KEY), Date.now()) : []; }
  catch { /* keep what we have */ }
  publishNever();
  return neverHosts.peek();
}

let neverWrites: Promise<unknown> = Promise.resolve();
function saveNeverList(fn: (hosts: string[]) => string[]): Promise<string[]> {
  const kv = kvNow();
  const work = neverWrites.then(async () => {
    for (let attempt = 0; attempt < 4; attempt++) {
      const raw = await kv.get<unknown>(NEVER_KV_KEY);
      const hosts = fn(readNeverList(raw)).slice(0, MAX_NEVER_HOSTS);
      const value: NeverList = { v: 1, hosts };
      const swapped = await kv.compareExchange?.(NEVER_KV_KEY, raw, value);
      if (swapped === false) continue;
      if (swapped === undefined) await kv.set(NEVER_KV_KEY, value);
      if (kv === storeKv) {
        neverApplied = ++neverIssued;
        ownNeverHosts.value = hosts;
        publishNever();
      }
      return hosts;
    }
    throw new Error("The Look again site choices kept changing while saving.");
  });
  neverWrites = work.catch(() => {});
  return work;
}

/** One change to the signed-in list at a time from this view; each reads the list as stored, so other views' changes count. */
let signedSerial: Promise<unknown> = Promise.resolve();
function saveSignedIn(fn: (sites: SignedInSite[], now: number) => SignedInSite[] | null): Promise<SignedInSite[]> {
  const run = signedSerial.then(async () => {
    const now = Date.now();
    const stored = readSignedInList(await kvNow().get<unknown>(SIGNED_IN_KV_KEY), now);
    const next = fn(stored, now);
    if (next && lookAgainOn.peek()) {
      const value: SignedInList = { v: 1, sites: next };
      await kvNow().set(SIGNED_IN_KV_KEY, value);
    }
    signedInSites.value = lookAgainOn.peek() ? next ?? stored : [];
    publishNever();
    return signedInSites.peek();
  });
  signedSerial = run.catch(() => {});
  return run;
}

/** Everything shown for a site's pages goes: pending reads, change chips, Look again offers, marks and return notes. */
function dropSite(host: string): void {
  for (const id of [...timers.keys()]) {
    const t = current(id);
    const h = t ? siteOf(t.url) : null;
    if (h && (h === host || h.endsWith(`.${host}`))) forgetTabRead(id);
  }
  const ofSite = (u: string) => { const h = siteOf(u); return !!h && (h === host || h.endsWith(`.${host}`)); };
  for (const [id, n] of Object.entries(changeNotes.peek())) if (ofSite(n.url)) dropNote(id, true);
  dropKept((k) => ofSite(k.url));
  const pr = placeReturn.peek();
  if (pr && ofSite(pr.url)) placeReturn.value = null;
  tell((l) => l.forgot?.((u) => ofSite(u)));
}

/**
 * The person signed in to a site through Mini's own controls: a Vault login filled into the tab's page (the offer by a sign-in
 * field, the site panel) or the Browser's sign-in dialog answered for it. With the switch on, in a tab that is neither private nor
 * the Agent's, the site goes on the signed-in list, nothing more of it is read and what was kept of it, in every profile, is
 * forgotten with its chips. `host` is the host signed in to (the page's, or the dialog's). Answers the site, or null when nothing
 * was noted. Only the host is stored, never the login. `by: "page"`: the sign-in was seen on the page's own form instead
 * (lookAgainPageSignIn.ts), and History says so.
 */
export async function noteSignedIn(tabId: string, host: string, by?: "page"): Promise<string | null> {
  const tab = current(tabId);
  if (!lookAgainOn.peek() || !tab || tab.private || tab.agent) return null;
  const site = signedInSiteOf(host);
  if (!site) return null;
  await saveSignedIn((sites, now) => withSignedIn(sites, site, now, by));
  if (!lookAgainOn.peek()) return null;
  dropSite(site);
  await snapshots().forgetSite(site);
  return site;
}

/** Take a site off the signed-in list (History): its pages are kept again from the next visit, unless another rule keeps them out. */
export async function keepSignedInSiteAgain(host: string): Promise<void> {
  await saveSignedIn((sites) => withoutSignedIn(sites, host));
}

/** A page of a site on the signed-in list loaded in a tab: renew the site's place on the list (at most once a day). */
function touchSignedInFor(tab: Tab): void {
  if (tab.private || tab.agent || !lookAgainOn.peek()) return;
  const host = siteOf(tab.url);
  if (!host || !signedInEntryFor(signedInSites.peek(), host)) return;
  void saveSignedIn((sites, now) => touchSignedIn(sites, host, now)).catch(() => {});
}

/** What "Never keep this site" did, shown where the chip was until the tab's page changes. */
export interface NeverNotice { tabId: string; host: string; cleanupUnconfirmed?: ReadonlySignal<boolean> }
export const neverNotice = signal<NeverNotice | null>(null);

/**
 * "Never keep this site": the site of the tab's page goes on the never-store list, everything kept from it is forgotten and its
 * change chips go. Answers the host once the preference is saved, or null for a page with no site. A cleanup failure is
 * shown in the notice separately from a preference save failure.
 */
export async function neverKeepSite(tabId: string, url: string): Promise<string | null> {
  const host = siteOf(url);
  if (!host) return null;
  await saveNeverList((hosts) => [host, ...hosts.filter((h) => h !== host)]);
  for (const id of [...timers.keys()]) { const t = current(id); if (t && siteOf(t.url) === host) forgetTabRead(id); }
  for (const [id, n] of Object.entries(changeNotes.peek())) if (siteOf(n.url) === host) dropNote(id, true);
  dropKept((k) => siteOf(k.url) === host);
  const pr = placeReturn.peek();
  if (pr && siteOf(pr.url) === host) placeReturn.value = null;
  tell((l) => l.forgot?.((u) => siteOf(u) === host));
  const cleanupUnconfirmed = signal(false);
  neverNotice.value = { tabId, host, cleanupUnconfirmed };
  // The saved preference still applies if the separate cleanup could not be confirmed.
  try { await snapshots().forgetSite(host); }
  catch { cleanupUnconfirmed.value = true; }
  return host;
}

/** Take a site off the person's never-store list: its pages are kept again from the next visit. */
export async function keepSiteAgain(host: string): Promise<void> {
  await saveNeverList((hosts) => hosts.filter((h) => h !== host));
  if (neverNotice.peek()?.host === host) neverNotice.value = null;
}

/**
 * Loads whose reading the person forgot ("Forget this page"), by tab id: the reading 2.5 s after that load, one under way and the
 * reading on leaving keep nothing, so what was forgotten does not come straight back. A new load (a reload, the next visit) reads
 * as usual.
 */
const forgottenLoads = new Map<string, number>();
const loadForgotten = (tabId: string, load: number | undefined): boolean => load !== undefined && forgottenLoads.get(tabId) === load;

/**
 * "Forget this page" (the site panel, ui/LookAgainPage.tsx): what Mini kept of the tab's page, in the tab's profile only, is
 * forgotten with its change chips, Look again offer, marks and notes, and nothing more of this visit is kept, in this tab or any
 * other showing the same page in that profile. The page is kept afresh from its next load. Only on the person's own press; never
 * for a private or Agent tab or with the switch off. Answers whether a kept copy was forgotten. Reads and deletes only what is on
 * this device.
 */
export async function forgetKeptPage(tabId: string): Promise<boolean> {
  const tab = current(tabId);
  if (!lookAgainOn.peek() || !tab || tab.private || tab.agent) return false;
  return forgetKeptPageAt(tab.url, tab.profile);
}

/**
 * Forget what Mini kept of one page in one profile (`profile` undefined or "" is the personal one), with its chips, offer, marks
 * and notes, and stop the waiting, running and leaving reads of every tab in this view showing that page in that profile, as
 * `forgetKeptPage` does for the tab in front. For History's per-row forget (src/lookAgainHistory.ts), which acts on a page that
 * may not be open at all. Only on the person's own press; nothing with the switch off. Answers whether a kept copy was forgotten.
 */
export async function forgetKeptPageAt(pageUrl: string, pageProfile?: string): Promise<boolean> {
  if (!lookAgainOn.peek()) return false;
  const url = normalisePageUrl(pageUrl);
  if (!url) return false;
  const profile = pageProfile || undefined;
  for (const t of tabs.peek().tabs) {
    if (t.private || t.agent || normalisePageUrl(t.url) !== url || (t.profile ?? "") !== (profile ?? "")) continue;
    clearTimeout(timers.get(t.id));
    timers.delete(t.id);
    leaveReads.delete(t.id);
    const load = loadCounts.get(t.id);
    if (load !== undefined) {
      forgottenLoads.set(t.id, load);
      // Whoever waits for this load's reading hears now that nothing was kept; a Look again under way stops saying "reading".
      settleRead(t.id, { url, kept: false }, load);
    }
    if (lookingAgain.peek()?.tabId === t.id) lookingAgain.value = null;
  }
  const had = !!(await snapshots().read(url, profile).catch(() => undefined));
  await snapshots().forgetPage(url, profile);
  return had;
}

/** Forgetting a page, or everything, also takes its change chips away. */
function withNotes(s: SnapshotStore): SnapshotStore {
  return {
    ...s,
    // Readings this view keeps are counted, so a word from another view that crosses one is read again (syncKeptFromElsewhere).
    record: (cap) => countedKeep(() => s.record(cap)),
    refresh: (cap, expectAt) => countedKeep(() => s.refresh(cap, expectAt)),
    async forgetPage(url, profile) {
      await s.forgetPage(url, profile);
      const u = normalisePageUrl(url);
      for (const [id, n] of Object.entries(changeNotes.peek())) if (n.url === u && (n.profile ?? "") === (profile ?? "")) dropNote(id, true);
      dropKept((k) => k.url === u && (k.profile ?? "") === (profile ?? ""));
      const pr = placeReturn.peek();
      if (pr && pr.url === u && (pr.profile ?? "") === (profile ?? "")) placeReturn.value = null;
      tell((l) => l.forgot?.((url2, p2) => url2 === u && (p2 ?? "") === (profile ?? "")));
    },
    async forgetRows(drop) {
      const gone = await s.forgetRows(drop);
      const ks = new Set(gone);
      if (ks.size) dropForgotten((u, p) => ks.has(snapshotKey(u, p)));
      return gone;
    },
    async forgetProfile(profile) {
      const n = await s.forgetProfile(profile);
      dropForgotten((_u, p) => (p ?? "") === profile);
      return n;
    },
    async forgetAll(expectedWorkspace) {
      await s.forgetAll(expectedWorkspace);
      if (expectedWorkspace !== undefined && expectedWorkspace !== mini.context?.workspace) return;
      changeNotes.value = {};
      changePanel.value = null;
      dropMarks(undefined, true);
      dropKept(() => true);
      placeReturn.value = null;
      tell((l) => l.forgot?.(() => true));
    },
  };
}
/** Kept pages went (`match` says which): their change chips, Look again offers, marks and return notes go with them. */
function dropForgotten(match: (url: string, profile: string | undefined) => boolean) {
  for (const [id, n] of Object.entries(changeNotes.peek())) if (match(n.url, n.profile)) dropNote(id, true);
  dropKept((k) => match(k.url, k.profile));
  const pr = placeReturn.peek();
  if (pr && match(pr.url, pr.profile)) placeReturn.value = null;
  tell((l) => l.forgot?.(match));
}

// ---------------------------------------------------------------- forgotten in another Browser view (core/lookAgainElsewhere.ts)
//
// Another pane, a popped-out window or another Mini window forgot kept pages (Forget, Never keep this site, a sign-in, its History
// check, the 30 days): the host says the store changed, this view reads the index once and drops what it shows for the pages that
// went, the old text of an open diff panel included. Only ever drops what is shown; never reads a page, fetches or writes.

/** Readings this view started keeping, and how many are under way: a word read across one of them is read again. */
let keepsStarted = 0;
let keepsOpen = 0;
async function countedKeep<T>(fn: () => Promise<T>): Promise<T> {
  keepsStarted++;
  keepsOpen++;
  try { return await fn(); } finally { keepsOpen--; }
}
/** The keys this view last saw in the index (null: not looked yet). */
let knownKept: Set<string> | null = null;
let elsewhereRun: Promise<void> | null = null;
let elsewhereAgain = false;
let elsewhereTimer: ReturnType<typeof setTimeout> | null = null;
/** How long to wait before reading again when this view was keeping a page at the same moment. */
export const ELSEWHERE_RETRY_MS = 300;

function retryElsewhere(): void {
  if (elsewhereTimer) return;
  elsewhereTimer = setTimeout(() => { elsewhereTimer = null; void syncKeptFromElsewhere().catch(() => {}); }, ELSEWHERE_RETRY_MS);
}

async function syncKeptOnce(): Promise<void> {
  if (!lookAgainOn.peek()) return;
  if (!knownKept) {
    // The first look (start-up, the switch going on) only notes what is kept, so a page another view forgets later is known.
    const kept = await snapshots().keptKeys();
    if (lookAgainOn.peek()) knownKept ??= kept;
    return;
  }
  if (keepsOpen) { retryElsewhere(); return; }
  const started = keepsStarted;
  const kept = await snapshots().keptKeys();
  if (!lookAgainOn.peek()) return;
  // This view kept a page while the index was being read: the answer may be from before it, so look again shortly.
  if (keepsOpen || keepsStarted !== started) { retryElsewhere(); return; }
  const known = new Set(knownKept);
  for (const n of Object.values(changeNotes.peek())) known.add(snapshotKey(n.url, n.profile));
  for (const k of Object.values(keptPages.peek())) known.add(snapshotKey(k.url, k.profile));
  const pr = placeReturn.peek();
  if (pr) known.add(snapshotKey(pr.url, pr.profile));
  knownKept = kept;
  const gone = forgottenBetween(known, kept);
  if (gone) dropForgotten(gone);
}

/**
 * The kept pages changed in storage (this view or another): drop what this view shows for pages no longer kept. Runs one at a
 * time; a word that comes while one runs runs it once more after.
 */
export function syncKeptFromElsewhere(): Promise<void> {
  if (elsewhereRun) { elsewhereAgain = true; return elsewhereRun; }
  const run = (async () => {
    do {
      elsewhereAgain = false;
      try { await syncKeptOnce(); } catch { /* the index would not read: keep what is shown */ }
    } while (elsewhereAgain);
  })();
  elsewhereRun = run;
  const done = () => { if (elsewhereRun === run) elsewhereRun = null; };
  run.then(done, done);
  return run;
}

/**
 * The sites never kept changed in storage (Never keep this site, or a sign-in, in this view or another): read the lists again and
 * drop what this view shows for every site on them. Idempotent, since nothing of a listed site may show.
 */
export async function syncSitesFromElsewhere(): Promise<void> {
  if (!lookAgainOn.peek()) return;
  await loadNeverList();
  if (!lookAgainOn.peek()) return;
  for (const host of neverHosts.peek()) dropSite(host);
}

function stopElsewhere(): void {
  if (elsewhereTimer) clearTimeout(elsewhereTimer);
  elsewhereTimer = null;
  elsewhereRun = null;
  elsewhereAgain = false;
  knownKept = null;
}

// ---------------------------------------------------------------- kept text goes with its history (core/lookAgainHistoryTie.ts)

let tieTimer: ReturnType<typeof setTimeout> | null = null;
let tieRunning: Promise<number> | null = null;
let tieLast = -Infinity;
/** The Browser coming to the front runs the check at most this often. */
export const TIE_EVERY_MS = 20_000;

/**
 * Forget the kept pages whose visits are gone from the Browser's history list (deleted in Settings, aged out by the host's history
 * retention, a project profile cleared). Reads the list as stored, not as this view last saw it, since the deletion may have been
 * made elsewhere. A page read in the last minute is asked about again a minute later. Answers how many pages went.
 */
export function tieToHistory(now: () => number = Date.now, cleared?: HistoryCleared): Promise<number> {
  // A check under way read the list before the clear: the shell's word runs one more after it.
  if (tieRunning) return cleared ? tieRunning.catch(() => 0).then(() => tieToHistory(now, cleared)) : tieRunning;
  tieLast = now();
  const run = (async () => {
    let raw: unknown;
    try { raw = await kvNow().get<unknown>(KV.history); } catch (e) { if (!cleared) throw e; }
    const book = visitBook(raw);
    if (!book && !cleared) return 0;
    const t = now();
    let wait = false;
    const gone = await snapshots().forgetRows((row) => {
      const v = cleared ? clearedVerdict(row, book, t, cleared) : book ? tieVerdict(row, book, t) : "keep";
      if (v === "wait") wait = true;
      return v === "forget";
    });
    if (wait && !tieTimer) tieTimer = setTimeout(() => { tieTimer = null; void tieToHistory(now).catch(() => {}); }, HISTORY_TIE_GRACE_MS);
    return gone.length;
  })();
  tieRunning = run;
  const done = () => { if (tieRunning === run) tieRunning = null; };
  run.then(done, done);
  return run;
}

/** The Browser came to the front (shown again, or focused): check against History, at most every TIE_EVERY_MS. */
function tieOnReturn() {
  if (!ready.peek() || !lookAgainOn.peek()) return;
  if (Date.now() - tieLast < TIE_EVERY_MS) return;
  void tieToHistory().catch(() => {});
}

/** The shell said browsing data was deleted (Settings › Privacy, or the data receipt): check against History now, unthrottled. */
function tieOnClear(cleared: HistoryCleared) {
  if (!ready.peek() || !lookAgainOn.peek()) return;
  void tieToHistory(Date.now, cleared).catch(() => {});
}

/** Tests: start the history check afresh. */
export function resetTieForTests(): void {
  if (tieTimer) clearTimeout(tieTimer);
  tieTimer = null;
  tieRunning = null;
  tieLast = -Infinity;
}

/** Tests: start again with another kv (and, optionally, a clock). */
export function resetSnapshotsForTests(kv?: SnapshotKv, now?: () => number) {
  resetTieForTests();
  stopElsewhere();
  keepsStarted = 0;
  keepsOpen = 0;
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  changeNotes.value = {};
  changePanel.value = null;
  pageMarks.value = null;
  evaluators.clear();
  keptPages.value = {};
  lookingAgain.value = null;
  placeReturn.value = null;
  for (const id of [...waiters.keys()]) settleRead(id, { url: null, kept: false });
  loadCounts.clear();
  leaveReads.clear();
  forgottenLoads.clear();
  front = undefined;
  neverHosts.value = [];
  ownNeverHosts.value = [];
  signedInSites.value = [];
  signedSerial = Promise.resolve();
  neverNotice.value = null;
  store = kv ? withNotes(createSnapshotStore({ kv, enabled: () => lookAgainOn.peek(), now, never: () => neverHosts.peek() })) : null;
  storeKv = kv ?? null;
}

/** What changed on a tab's page since the person last looked: shown as the chip, opened as the panel. */
export interface ChangeNote {
  url: string;
  profile?: string;
  /** When the person last saw the baseline. */
  since: number;
  /** The version the diff leads to (see SnapshotStore.acknowledge). */
  at: number;
  added: number;
  removed: number;
  /** Paragraphs that changed only in a real figure (a price, a fare), shown inline. */
  changed: number;
  entries: DiffEntry[];
  /** Every change has been seen: the baseline has moved forward. */
  seen: boolean;
  /** Ids of the changes among `entries` seen so far (core/lookAgainSeen.ts); absent = none. */
  seenIds?: string[];
  /** How many of `entries` are not seen yet; absent = all of them. */
  unseen?: number;
  /**
   * Added entries that rewrote a removed one, `{ [addedIndex]: removedIndex }` (core/lookAgainBefore.ts `rewritePairs`): what
   * "Show what it said before" shows for them. Absent = none.
   */
  replaces?: Record<number, number>;
  /**
   * Removed entries that replaced nothing, each with the paragraph next to where it stood (core/lookAgainGaps.ts `gapStops`): stops
   * of their own while stepping through the marks. Absent = none.
   */
  gaps?: GapStop[];
  /**
   * The person left the marks up on this page with changes unseen, on an earlier visit, perhaps before Mini restarted (the
   * snapshot's `marksKept`): src/lookAgainMarks.ts draws them again quietly. Absent = not kept on the device.
   */
  marksKept?: true;
}
/** Change notes by tab id. Empty with the switch off. */
export const changeNotes = signal<Record<string, ChangeNote>>({});
/** The tab whose diff panel is open, if any. */
export const changePanel = signal<string | null>(null);

function dropNote(tabId: string, clearPage = false, leaving = false) {
  if (changePanel.peek() === tabId) changePanel.value = null;
  dropMarks(tabId, clearPage, leaving);
  if (!(tabId in changeNotes.peek())) return;
  const { [tabId]: _gone, ...rest } = changeNotes.peek();
  changeNotes.value = rest;
}

/** The note for a tab, while it still shows the page the note is about. */
export function noteFor(tab: Pick<Tab, "id" | "url"> | null | undefined): ChangeNote | undefined {
  if (!tab || !lookAgainOn.value) return undefined;
  const n = changeNotes.value[tab.id];
  return n && normalisePageUrl(tab.url) === n.url ? n : undefined;
}

/** Open a tab's diff panel. The rows it shows count as seen as they come on screen (ui/LookAgain.tsx, markChangesSeen). */
export function openChanges(tabId: string): void {
  if (!changeNotes.peek()[tabId] || !lookAgainOn.peek()) return;
  changePanel.value = tabId;
}

/**
 * The person has seen some of a tab's changes (`ids`, core/lookAgainSeen.ts): their rows were on screen in the panel, or they were
 * stepped to in the page. Once every change has been seen the note is seen and the baseline moves forward. Answers whether the
 * note changed.
 */
export function markChangesSeen(tabId: string, ids: readonly string[]): boolean {
  const n = changeNotes.peek()[tabId];
  if (!n || n.seen || !lookAgainOn.peek() || !ids.length) return false;
  const seenIds = addSeen(n.entries, n.seenIds ?? [], ids);
  if (seenIds.length === (n.seenIds?.length ?? 0)) return false;
  const unseen = unseenCount(n.entries, seenIds);
  changeNotes.value = { ...changeNotes.peek(), [tabId]: { ...n, seenIds, unseen, seen: unseen === 0 } };
  void snapshots().markSeen(n.url, n.profile, n.at, seenIds).catch(() => null);
  return true;
}

/**
 * "Mark all as seen": every change of a tab's note counts as seen and the baseline moves forward, once. False when the tab has no
 * note or the switch is off.
 */
export function acknowledgeChanges(tabId: string): boolean {
  const n = changeNotes.peek()[tabId];
  if (!n || !lookAgainOn.peek()) return false;
  if (n.seen) return true;
  changeNotes.value = { ...changeNotes.peek(), [tabId]: { ...n, seen: true, seenIds: changeIds(n.entries), unseen: 0 } };
  void snapshots().acknowledge(n.url, n.profile, n.at).catch(() => {});
  return true;
}

// ---------------------------------------------------------------- marks in the page (state; src/lookAgainMarks.ts acts on it)

/** Runs a script in a tab's page: the one the Browser handed noteLoaded for that tab (pages.ts `evalIn`). */
export type PageEval = (script: string) => Promise<unknown>;
const evaluators = new Map<string, PageEval>();
/** How to run a script in a tab's page, while its page is the one Look again read. */
export const evaluatorFor = (tabId: string): PageEval | undefined => evaluators.get(tabId);

/**
 * Others that hold what Look again found about a tab (src/lookAgainLinks.ts, the changed pages a page links to) hear when a tab
 * loads or goes, when its page has been read (kept or not), and when kept text is forgotten (`match` says which pages; with the
 * switch going off, every page). Kept here so this module needs nothing from them.
 */
export interface LookAgainListener {
  loaded?(tabId: string): void;
  read?(tabId: string, url: string, evaluate: PageEval): void;
  forgot?(match: (url: string, profile?: string) => boolean): void;
  /**
   * The marks on a tab's page went because the person left the page (a load, another address, the tab closing or sleeping, or
   * marks shown in another tab), not because they cleared them. `note` is the tab's change note as it was then.
   */
  marksLeft?(marks: PageMarks, note: ChangeNote | undefined): void;
}
export const lookAgainListeners = new Set<LookAgainListener>();
const tell = (fn: (l: LookAgainListener) => void) => { for (const l of lookAgainListeners) { try { fn(l); } catch { /* a listener's slip is its own */ } } };

/** The changed passages marked in one tab's page (the Browser shows one page at a time, so one set of marks at most). */
export interface PageMarks {
  tabId: string;
  /** The page they are on (normalised); marks never outlive it. */
  url: string;
  /** The passages that were found and marked, in reading order. */
  passages: MarkPassage[];
  /** The current one, among `passages`. */
  index: number;
  /** How many passages could be marked in all (found or not). */
  total: number;
  /** A script is running in the page. */
  busy: boolean;
  /** Why nothing is marked: no passage was found on the page, or the page would not run the script. */
  problem?: "not-found" | "unsupported";
  /** Counts each change, so a run that was overtaken drops its answer. */
  seq: number;
  /** Kept from an earlier look (src/lookAgainMarks.ts): drawn alike with none current, the page not scrolled; nothing seen yet. */
  quiet?: boolean;
  /** Removed paragraphs that are stops among the marks (the note's `gaps`, core/lookAgainGaps.ts). Absent = none. */
  gaps?: GapStop[];
  /** The current stop is the removed paragraph `gaps[gap]`: no mark is current, the page was scrolled to where it stood. */
  gap?: number;
}
export const pageMarks = signal<PageMarks | null>(null);

/** The marks on a tab's page, while it still shows the page they were drawn on. */
export function marksFor(tab: Pick<Tab, "id" | "url"> | null | undefined): PageMarks | undefined {
  const m = pageMarks.value;
  if (!tab || !m || !lookAgainOn.value || m.tabId !== tab.id || normalisePageUrl(tab.url) !== m.url) return undefined;
  return m;
}

/**
 * Drop the marks (of one tab, or any). `clearPage`: also take them off the page, best effort (the clearing script only removes
 * what Mini drew, so it is harmless on a page that has none; after a load the document and its marks are gone already).
 * `leaving`: they go because the person left the page, so listeners may keep them for the next look (marksLeft).
 */
export function dropMarks(tabId?: string, clearPage = false, leaving = false): void {
  const m = pageMarks.peek();
  if (!m || (tabId !== undefined && m.tabId !== tabId)) return;
  pageMarks.value = null;
  if (leaving && lookAgainOn.peek()) { const note = changeNotes.peek()[m.tabId]; tell((l) => l.marksLeft?.(m, note)); }
  if (!clearPage) return;
  const ev = evaluators.get(m.tabId);
  if (ev && current(m.tabId)) void ev(clearMarksScript).catch(() => {});
}

export function closeChanges(): void {
  changePanel.value = null;
}

// ---------------------------------------------------------------- Look again in place of Reload (state; src/lookAgainReload.ts acts on it)

/** The page a tab shows has a kept earlier reading (the page as read when it loaded, so a Look again has something to compare). */
export interface KeptPage { url: string; profile?: string }
/** By tab id. Empty with the switch off. */
export const keptPages = signal<Record<string, KeptPage>>({});

function setKept(tabId: string, k: KeptPage | null) {
  const cur = keptPages.peek();
  if (!k) { if (!(tabId in cur)) return; const { [tabId]: _gone, ...rest } = cur; keptPages.value = rest; return; }
  const was = cur[tabId];
  if (was && was.url === k.url && (was.profile ?? "") === (k.profile ?? "")) return;
  keptPages.value = { ...cur, [tabId]: k };
}
function dropKept(match: (k: KeptPage) => boolean) {
  const cur = keptPages.peek();
  const keep = Object.entries(cur).filter(([, k]) => !match(k));
  if (keep.length !== Object.keys(cur).length) keptPages.value = Object.fromEntries(keep);
}

/** Whether the tab's page has a kept earlier reading now: the Reload control offers Look again. */
export function hasKeptReading(tab: Pick<Tab, "id" | "url" | "private" | "agent" | "profile"> | null | undefined): boolean {
  if (!tab || !lookAgainOn.value) return false;
  const k = keptPages.value[tab.id];
  return !!k && normalisePageUrl(tab.url) === k.url && (tab.profile ?? "") === (k.profile ?? "") && mayKeep(tab, true, neverHosts.value);
}

/**
 * A Look again: "reading" from the press until the page has been read after its reload; then, when there was nothing to show as a
 * diff, what it found, shown where the chip would be until the tab loads again. With changes, the diff panel shows them instead.
 */
export interface LookingAgain {
  tabId: string;
  url: string;
  /** When the person last saw the version a diff would start from. */
  since: number;
  /** `sealed`: the page's own response now says no copy may be kept, so what Mini kept of it was forgotten. */
  state: "reading" | "same" | "churn" | "unread" | "sealed";
  seq: number;
}
export const lookingAgain = signal<LookingAgain | null>(null);

/** What a tab's Look again says now, while it still shows the page it was about. */
export function lookingAgainFor(tab: Pick<Tab, "id" | "url"> | null | undefined): LookingAgain | undefined {
  const l = lookingAgain.value;
  if (!tab || !l || !lookAgainOn.value || l.tabId !== tab.id || normalisePageUrl(tab.url) !== l.url) return undefined;
  return l;
}

// ---------------------------------------------------------------- on the way back to a place (src/lookAgainPlace.ts acts on it)

/** What going back to a pinned tab's place found in the reading after it. */
export interface PlaceReturn {
  tabId: string;
  url: string;
  profile?: string;
  /** When the person was last there: the time of the text a diff starts from. */
  since: number;
  state: ReturnState;
  seq: number;
}
export const placeReturn = signal<PlaceReturn | null>(null);

/**
 * What a tab's return to its place says now, while it still shows that page and the switch is on. "changed" only while the change
 * note it speaks of is still there.
 */
export function placeReturnFor(tab: Pick<Tab, "id" | "url"> | null | undefined): PlaceReturn | undefined {
  const r = placeReturn.value;
  if (!tab || !r || !lookAgainOn.value || r.tabId !== tab.id || normalisePageUrl(tab.url) !== r.url) return undefined;
  if (r.state === "changed" && !noteFor(tab)) return undefined;
  return r;
}

/** Put away what a return said. */
export function dismissPlaceReturn(tabId: string): void {
  if (placeReturn.peek()?.tabId === tabId) placeReturn.value = null;
}

/**
 * The reading after a load: the page it was of (null when the tab went first) and whether it was kept. `sealed`: the page's own
 * response said no-store or private, so nothing was read and any copy kept of it before was forgotten.
 */
export interface ReadResult { url: string | null; kept: boolean; sealed?: true }
const waiters = new Map<string, { after: number; done: (r: ReadResult) => void }[]>();
/** Loads seen per tab (noteLoaded), so a wait only takes a reading of a load that began after it. */
const loadCounts = new Map<string, number>();

function settleRead(tabId: string, r: ReadResult, load = Infinity) {
  const list = waiters.get(tabId);
  if (!list) return;
  const left = list.filter((w) => { if (load > w.after) { w.done(r); return false; } return true; });
  if (left.length) waiters.set(tabId, left); else waiters.delete(tabId);
}

/**
 * Wait for the reading of the tab's next load (one that begins after this call): whether its page was kept. Answers
 * `{url: null, kept: false}` when the tab goes, and `kept: false` when the page may not be kept or nothing comes in `timeoutMs`.
 */
export function nextRead(tabId: string, timeoutMs = 30_000, firstLoad = false): Promise<ReadResult> {
  return new Promise((resolve) => {
    let over = false;
    const finish = (r: ReadResult) => { if (over) return; over = true; clearTimeout(t); resolve(r); };
    // `firstLoad`: a tab just opened takes the reading of its first load, even one that began before this call.
    const entry = { after: firstLoad ? 0 : loadCounts.get(tabId) ?? 0, done: finish };
    const t = setTimeout(() => {
      const list = waiters.get(tabId)?.filter((w) => w !== entry) ?? [];
      if (list.length) waiters.set(tabId, list); else waiters.delete(tabId);
      finish({ url: normalisePageUrl(current(tabId)?.url ?? ""), kept: false });
    }, timeoutMs);
    waiters.set(tabId, [...(waiters.get(tabId) ?? []), entry]);
  });
}

/** How long after a page loads its text is read: late scripts fill many pages in after `loaded`. */
export const READ_DELAY_MS = 2500;
const timers = new Map<string, ReturnType<typeof setTimeout>>();

type Evaluate = (script: string) => Promise<{ url?: string; html?: string; shadow?: boolean; doc?: string } | null | undefined>;
/** What the engine heard from the page's own response about keeping it (`docCache`); null where it cannot say. */
export type CacheRules = () => Promise<{ noStore: boolean | null; private: boolean | null } | null>;

/**
 * A page finished loading in a tab (pages.ts afterLoad): read its text a moment later, if the switch is on, the tab is not private
 * or the agent's, and it still shows the same address then. Errors are dropped: a page that will not give up its text is not kept.
 */
export function noteLoaded(tabId: string, evaluate: Evaluate, delay = READ_DELAY_MS, cacheRules?: CacheRules): void {
  clearTimeout(timers.get(tabId));
  timers.delete(tabId);
  leaveReads.delete(tabId);
  dropNote(tabId, false, true);
  evaluators.set(tabId, evaluate as PageEval);
  tell((l) => l.loaded?.(tabId));
  if (neverNotice.peek()?.tabId === tabId) neverNotice.value = null;
  const load = (loadCounts.get(tabId) ?? 0) + 1;
  loadCounts.set(tabId, load);
  const tab = tabs.peek().tabs.find((t) => t.id === tabId);
  const url = tab ? normalisePageUrl(tab.url) : null;
  // A site signed in to through Mini stays on its list while the person keeps visiting it (core/lookAgainSignedIn.ts).
  if (tab && url) touchSignedInFor(tab);
  // What a finished Look again said goes with the next load; one still reading keeps waiting, unless the page is another one now.
  const l = lookingAgain.peek();
  if (l && l.tabId === tabId && (l.state !== "reading" || l.url !== url)) lookingAgain.value = null;
  // What a return said goes with the next load too (the return's own load comes before it says anything).
  if (placeReturn.peek()?.tabId === tabId) placeReturn.value = null;
  if (!tab || !url || !mayKeep(tab, lookAgainOn.peek(), neverHosts.peek())) { setKept(tabId, null); settleRead(tabId, { url, kept: false }, load); return; }
  const kept = keptPages.peek()[tabId];
  if (kept && (kept.url !== url || (kept.profile ?? "") !== (tab.profile ?? ""))) setKept(tabId, null);
  // The site's own word is asked once per load, as soon as the page is in: the document's response does not change while it shows.
  let asked: ReturnType<CacheRules> | null = null;
  const rules: CacheRules | undefined = cacheRules ? () => (asked ??= cacheRules()) : undefined;
  // Whether this page has a kept reading already (a page seen before), so Look again is offered from the start of the visit. A page
  // whose response now says no-store or private has what was kept of it forgotten instead, before anything offers it.
  void (async () => {
    if (rules && sealedBy(await rules().catch(() => null))) { await forgetSealed(url, tab.profile); return; }
    const s = await snapshots().read(url, tab.profile);
    const now = current(tabId);
    if (s && now && lookAgainOn.peek() && normalisePageUrl(now.url) === url && (now.profile ?? "") === (tab.profile ?? "") && loadCounts.get(tabId) === load) setKept(tabId, { url, ...(tab.profile ? { profile: tab.profile } : {}) });
  })().catch(() => {});
  timers.set(tabId, setTimeout(() => {
    timers.delete(tabId);
    const read: { doc?: string } = {};
    void readPage(tabId, url, evaluate, rules, read).catch((): Outcome => "no").then((o) => {
      settleRead(tabId, { url, kept: o === "kept", ...(o === "sealed" ? { sealed: true as const } : {}) }, load);
      if (loadCounts.get(tabId) === load) tell((l) => l.read?.(tabId, url, evaluate as PageEval));
      if (o === "kept") void rememberForLeave(tabId, url, tab.profile, load, read.doc).catch(() => {});
    });
  }, delay));
}

/** The site's own word on its response forbids a copy: no-store (keep none) or a bare private (made for one person, so likely signed in). */
const sealedBy = (r: Awaited<ReturnType<CacheRules>> | null): boolean => r?.noStore === true || r?.private === true;

/**
 * A page whose own response says no copy may be kept: forget what was kept of it in this profile (its change chips, the Look again
 * offer, marks left up and its place in the address bar and History go with it). Only the page as it is in this profile, since a
 * sign-in in one profile says nothing about another. Does nothing when nothing was kept, so nothing else is disturbed.
 */
async function forgetSealed(url: string, profile: string | undefined): Promise<boolean> {
  if (!(await snapshots().read(url, profile).catch(() => undefined))) return false;
  await snapshots().forgetPage(url, profile);
  return true;
}

/** The tab went (closed, slept): a pending read goes with it. */
export function forgetTabRead(tabId: string): void {
  clearTimeout(timers.get(tabId));
  timers.delete(tabId);
  leaveReads.delete(tabId);
  forgottenLoads.delete(tabId);
  dropNote(tabId, false, true);
  evaluators.delete(tabId);
  setKept(tabId, null);
  tell((l) => l.loaded?.(tabId));
  if (lookingAgain.peek()?.tabId === tabId) lookingAgain.value = null;
  if (placeReturn.peek()?.tabId === tabId) placeReturn.value = null;
  settleRead(tabId, { url: null, kept: false });
}

const current = (tabId: string): Tab | undefined => tabs.peek().tabs.find((t) => t.id === tabId);

export async function readAndKeep(tabId: string, url: string, evaluate: Evaluate, cacheRules?: CacheRules): Promise<boolean> {
  return (await readPage(tabId, url, evaluate, cacheRules)) === "kept";
}

/** What reading a page came to: kept, refused by the page's own response (`sealed`), or not kept for any other reason. */
type Outcome = "kept" | "sealed" | "no";

async function readPage(tabId: string, url: string, evaluate: Evaluate, cacheRules?: CacheRules, read?: { doc?: string }): Promise<Outcome> {
  const before = current(tabId);
  const load = loadCounts.get(tabId);
  if (!before || !mayKeep(before, lookAgainOn.peek(), []) || normalisePageUrl(before.url) !== url) return "no";
  const eligible = () => {
    const tab = current(tabId);
    return !!tab && loadCounts.get(tabId) === load && (tab.profile ?? "") === (before.profile ?? "") &&
      normalisePageUrl(tab.url) === url && mayKeep(tab, lookAgainOn.peek(), neverHosts.peek()) && !loadForgotten(tabId, load);
  };
  await loadNeverList();
  if (!eligible()) return "no";
  // The site's own word on its response: no-store asks that no copy be kept, private says it was made for one person (signed
  // in). Either way nothing is read, and a copy kept on an earlier visit is forgotten too. Engines that cannot say answer null,
  // and the address and page guesses below still apply.
  const rules = cacheRules ? await cacheRules().catch(() => null) : null;
  if (sealedBy(rules)) { await forgetSealed(url, before.profile); return "sealed"; }
  if (!eligible()) return "no";
  const r = await evaluate(LOOK_FETCH_SCRIPT);
  if (read && typeof r?.doc === "string" && r.doc) read.doc = r.doc;
  const tab = current(tabId);
  // The page moved on, the tab went, the switch went off or the site went on the never-store list while the page was read: keep nothing.
  if (!r?.html || !tab || !eligible() || normalisePageUrl(r.url ?? "") !== url) return "no";
  if (looksSignedIn(url, r.html)) return "no";
  const article = extractFromHtml(r.html);
  if (article.words < MIN_WORDS) return "no";
  // The visit this reading came from, so a partial clear that deletes it later takes the text too (core/lookAgainHistoryTie.ts).
  const visit = visitFor(await kvNow().get<unknown>(KV.history).catch(() => undefined), url, tab.profile, Date.now());
  const kept = await snapshots().record({ url, profile: tab.profile, text: article.text, format: COMPOSED_FORMAT, ...(r.shadow === true ? { shadow: true } : {}), ...(visit !== undefined ? { visit } : {}) });
  // Forgotten ("Forget this page") while it was being read: what was just written goes too, and nothing of it shows.
  if (kept && loadForgotten(tabId, load)) { await snapshots().forgetPage(url, tab.profile); return "no"; }
  if (kept) {
    if (normalisePageUrl(current(tabId)?.url ?? "") === url) setKept(tabId, { url, ...(tab.profile ? { profile: tab.profile } : {}) });
    await noteChanges(tabId, url, tab.profile);
  }
  return kept ? "kept" : "no";
}

/** After a reading is kept: give the tab a change note when its page holds changes the person has not seen. */
async function noteChanges(tabId: string, url: string, profile: string | undefined): Promise<void> {
  const s = await snapshots().read(url, profile);
  const c = pendingChanges(s);
  const tab = current(tabId);
  if (!c || !s?.prev || !tab || !lookAgainOn.peek() || loadForgotten(tabId, loadCounts.get(tabId)) || normalisePageUrl(tab.url) !== url || (tab.profile ?? "") !== (profile ?? "")) return;
  const replaces = c.removed && c.added ? rewritePairs(s.prev.text, s.latest.text, c.entries) : {};
  const gaps = c.removed ? gapStops(s.prev.text, s.latest.text, c.entries, replaces) : [];
  const note: ChangeNote = {
    url, ...(profile ? { profile } : {}), since: c.since, at: c.at, added: c.added, removed: c.removed, changed: c.changed, entries: c.entries, seen: false,
    ...(c.seen.length ? { seenIds: c.seen } : {}), unseen: c.unseen, ...(Object.keys(replaces).length ? { replaces } : {}),
    ...(gaps.length ? { gaps } : {}), ...(c.marksKept ? { marksKept: true as const } : {}),
  };
  changeNotes.value = { ...changeNotes.peek(), [tabId]: note };
}

// ---------------------------------------------------------------- read again on leaving (core/lookAgain.ts applyLeave)
//
// The hub's "the engine reports the page's readable text when you leave". The reading 2.5 s after a load can miss what came in
// later (a live blog, a late script, more loaded below), and that would come back as "added" on the next visit although the person
// saw it. So when the person leaves a page they stay on in the Browser, another tab coming to the front or the Browser going behind,
// the page is read once more and that reading takes the place of the one its load kept. Only the page this visit kept, in the same
// tab, load and profile; never while its changes since an older baseline are unseen (the baseline stays), never for a private or
// Agent tab, a page the never-store list or its own response keeps out, and never one forgotten meanwhile.
//
// Leaving the page for good (readOnGoing): the address bar, Back, Forward, Reload and closing the tab are the Browser's own, so it
// asks for the reading before it sends the engine on; a link in the page is heard when the engine says a load started, which the
// Chromium packs say before the old page goes (WebKit may say it only after, and then nothing is kept). Each reading carries the
// document's own time origin (`doc`, core/lookAgainCompose.ts), and only a reading of the very document this visit kept is taken,
// so a reload's new page at the same address, or the next page, can never stand in for what the person saw.

/** What a tab's visit kept, so leaving it can read the page once more: the page, the load and the kept reading's `latest.at`. */
interface LeaveRead { url: string; profile?: string; load: number; at: number; last: number; busy: boolean; doc?: string }
const leaveReads = new Map<string, LeaveRead>();
/** At most one reading on leaving per tab this often: switching back and forth reads nothing new. */
export const LEAVE_EVERY_MS = 15_000;
/** The tab in front, as this view last saw it (undefined: not looked yet). */
let front: string | null | undefined;
/** False while the shell says the Browser is behind (its `visibility` event); the page in front is then not being looked at. */
let shown = true;
/** Whether the person can be looking at this tab's page now: it is in front and the Browser is not behind. */
const inSight = (tabId: string): boolean =>
  tabs.peek().activeId === tabId && shown && (typeof document === "undefined" || document.visibilityState !== "hidden");

async function rememberForLeave(tabId: string, url: string, profile: string | undefined, load: number, doc?: string): Promise<void> {
  const s = await snapshots().read(url, profile);
  if (!s || loadCounts.get(tabId) !== load || !lookAgainOn.peek() || loadForgotten(tabId, load)) return;
  leaveReads.set(tabId, { url, ...(profile ? { profile } : {}), load, at: s.latest.at, last: -Infinity, busy: false, ...(doc ? { doc } : {}) });
}

/**
 * The person is leaving a tab's page (another tab came to the front, the Browser went behind): read it once more and keep that as
 * what this visit showed (`refresh`). Answers whether a reading was kept. Exported for tests.
 */
export function readOnLeave(tabId: string, now: () => number = Date.now): Promise<boolean> {
  return leaveRead(tabId, now, false);
}

/** Leaving for good reads no more often than this per tab (a page that starts several loads in a row is read once). */
export const GOING_EVERY_MS = 1000;
/** How long closing a tab waits for its reading before the page is let go (the tab is already off the screen). */
export const GOING_WAIT_MS = 400;

/**
 * The person is leaving a tab's page for good: by the address bar, Back, Forward or Reload, a link in the page, or closing the
 * tab. Called before the engine is sent on (or as soon as it says a load started), it reads the page once more and keeps that as
 * what this visit showed, like `readOnLeave`, but only when the reading comes from the very document this visit kept (its time
 * origin, `doc`), at its address, and before another load was heard; the tab may already show the new address, or be closed.
 * Not held back by LEAVE_EVERY_MS, since nothing after it can read this page. Answers whether a reading was kept.
 */
export function readOnGoing(tabId: string, now: () => number = Date.now): Promise<boolean> {
  return leaveRead(tabId, now, true);
}

async function leaveRead(tabId: string, now: () => number, going: boolean): Promise<boolean> {
  const c = leaveReads.get(tabId);
  const evaluate = evaluators.get(tabId);
  if (!c || c.busy || !evaluate || !lookAgainOn.peek() || now() - c.last < (going ? GOING_EVERY_MS : LEAVE_EVERY_MS)) return false;
  // Leaving for good needs the document's own mark to tell the page the person saw from the next one, and only a page the person
  // is looking at is left: a tab behind, or the Browser behind, was read when it was left, and what came in since was never seen.
  if (going && (!c.doc || !inSight(tabId))) return false;
  const sameVisit = (t: Tab | undefined): boolean => leaveReads.get(tabId) === c && loadCounts.get(tabId) === c.load && (!t || (t.profile ?? "") === (c.profile ?? ""));
  // On leaving for good the tab may already show the new address, or be gone: the page is the one this visit kept.
  const same = (t: Tab | undefined): t is Tab => !!t && sameVisit(t) && normalisePageUrl(t.url) === c.url;
  const leaving = current(tabId);
  if (going) {
    // Read at once, before the Browser sends the engine on, so the never-store list is the one already loaded (read again below).
    if (!leaving || !sameVisit(leaving) || !mayKeep({ url: c.url, private: leaving.private, agent: leaving.agent }, true, neverHosts.peek())) return false;
  } else if (!same(leaving) || !mayKeep(leaving, true, await loadNeverList())) return false;
  c.busy = true;
  c.last = now();
  try {
    const r = await evaluate(LOOK_FETCH_SCRIPT) as { url?: string; html?: string; shadow?: boolean; doc?: string } | null | undefined;
    const never = going ? await loadNeverList() : neverHosts.peek();
    const tab = current(tabId);
    // The page moved on, the tab went, the switch went off or the site went on the never-store list while it was read: keep nothing.
    // Leaving for good, the tab may have gone or moved on; the reading still has to be of this visit's own document.
    if (!r?.html || (going ? !sameVisit(tab) : !same(tab)) || !lookAgainOn.peek() || normalisePageUrl(r.url ?? "") !== c.url) return false;
    if (!mayKeep({ url: c.url, private: leaving.private, agent: leaving.agent }, true, never)) return false;
    if (c.doc && r.doc !== c.doc) return false;
    if (looksSignedIn(c.url, r.html)) return false;
    const article = extractFromHtml(r.html);
    if (article.words < MIN_WORDS) return false;
    const at = await snapshots().refresh({ url: c.url, profile: c.profile, text: article.text, format: COMPOSED_FORMAT, ...(r.shadow === true ? { shadow: true } : {}) }, c.at);
    if (at === null) return false;
    if (leaveReads.get(tabId) === c) c.at = at;
    return true;
  } catch {
    return false;
  } finally {
    c.busy = false;
  }
}

/**
 * Closing a tab (tabActions.ts closeTab): read its page once more, as leaving for good, and wait for it at most GOING_WAIT_MS
 * before the page is let go. Answers at once when there is nothing to read.
 */
export function readBeforeClose(tabId: string, waitMs = GOING_WAIT_MS): Promise<void> {
  const reading = readOnGoing(tabId).catch(() => false);
  let t: ReturnType<typeof setTimeout> | undefined;
  const cap = new Promise<void>((done) => { t = setTimeout(done, waitMs); });
  return Promise.race([reading.then(() => {}), cap]).finally(() => clearTimeout(t));
}

/** The tab in front changed: the one the person left is read once more. */
function noteFront(id: string | null): void {
  const was = front;
  front = id;
  if (was && was !== id) void readOnLeave(was).catch(() => false);
}

/** The Browser went behind (hidden): the tab in front is read once more. */
function leaveFront(): void {
  const id = tabs.peek().activeId;
  if (id) void readOnLeave(id).catch(() => false);
}

/**
 * Forget on switch-off: when this view sees the switch go from on to off, and once at start-up when it is off (a switch turned off
 * while Mini was closed). Returns the effect's stop.
 */
export function startLookAgain(): () => void {
  let last: boolean | null = null;
  // Marks never outlive their page: when the tab goes, or its address changes without a load (a page that changes its own address),
  // they are taken off the page and dropped.
  const stopMarks = effect(() => {
    const m = pageMarks.value;
    if (!m) return;
    const tab = tabs.value.tabs.find((t) => t.id === m.tabId);
    if (!tab) { dropMarks(m.tabId, false, true); return; }
    if (normalisePageUrl(tab.url) !== m.url) dropMarks(m.tabId, true, true);
  });
  const stop = effect(() => {
    if (!ready.value) return;
    const on = lookAgainOn.value;
    const was = last;
    last = on;
    if (on) {
      void loadNeverList();
      // At start-up and when the switch goes on: what is past 30 days goes, then what History no longer has a visit for.
      void snapshots().expireStored().catch(() => 0).then(() => tieToHistory()).catch(() => {});
      // And note what the index holds now, so a page another view forgets later is known to have gone.
      void syncKeptFromElsewhere();
      return;
    }
    if (was === true) offRevision++;
    if (tieTimer) { clearTimeout(tieTimer); tieTimer = null; }
    stopElsewhere();
    leaveReads.clear();
    for (const id of [...timers.keys()]) forgetTabRead(id);
    dropMarks(undefined, true);
    changeNotes.value = {};
    changePanel.value = null;
    neverNotice.value = null;
    keptPages.value = {};
    lookingAgain.value = null;
    placeReturn.value = null;
    tell((l) => l.forgot?.(() => true));
    // The sites signed in to through Mini are Look again's own record too: they go with the switch.
    signedInSites.value = [];
    publishNever();
    if (was === null || was) void signedSerial.then(() => kvNow().delete(SIGNED_IN_KV_KEY)).catch(() => {});
    if (was === null || was) void snapshots().forgetAll().catch(() => {});
  });
  // Leaving a page: another tab came to the front, or the Browser went behind. The page left is read once more.
  front = tabs.peek().activeId;
  shown = true;
  const stopFront = effect(() => { noteFront(tabs.value.activeId); });
  const onHidden = () => { if (typeof document !== "undefined" && document.visibilityState === "hidden") leaveFront(); };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onHidden);
  // History may have been deleted elsewhere while the Browser was behind (Settings › Privacy): check when it comes back.
  const offVisible = mini.on?.("visibility", (v: unknown) => {
    const visible = v === true || (v as { visible?: unknown } | null)?.visible === true;
    if (visible) { shown = true; tieOnReturn(); }
    else if (v === false || (v as { visible?: unknown } | null)?.visible === false) { leaveFront(); shown = false; }
  });
  // Deleted in Settings while this Browser was in view: the shell says which range, and the check runs at once.
  const offCleared = mini.on?.("command", (cmd: { name?: string; args?: unknown } | null) => {
    if (cmd?.name !== HISTORY_CLEARED_COMMAND) return;
    const word = readHistoryCleared(cmd.args);
    if (word) tieOnClear(word);
  });
  // Another Browser view (a pane, a popped-out window, another Mini window) changed what is kept or which sites are never kept:
  // what this view shows for pages that went goes too (core/lookAgainElsewhere.ts). The event names the key, never a value.
  const offStored = mini.on?.("storage.changed", (e: unknown) => {
    if (!ready.peek() || !lookAgainOn.peek()) return;
    const change = lookStorageChange(e, mini.app?.id, mini.context?.workspace);
    if (change === "kept") void syncKeptFromElsewhere();
    else if (change === "sites") void syncSitesFromElsewhere().catch(() => {});
  });
  const onFocus = () => tieOnReturn();
  if (typeof window !== "undefined") window.addEventListener("focus", onFocus);
  // A sign-in through the Browser's own controls: that site's pages are kept no more (core/lookAgainSignedIn.ts).
  const offSignedIn = onSignedIn((tabId, host) => { void noteSignedIn(tabId, host).catch(() => null); });
  return () => {
    stopMarks(); stop(); stopFront(); offSignedIn();
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onHidden);
    if (typeof offVisible === "function") offVisible();
    if (typeof offCleared === "function") offCleared();
    if (typeof offStored === "function") offStored();
    stopElsewhere();
    if (typeof window !== "undefined") window.removeEventListener("focus", onFocus);
    if (tieTimer) { clearTimeout(tieTimer); tieTimer = null; }
  };
}
