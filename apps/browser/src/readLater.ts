// Read later: the store (`browser.readLater`, per workspace as bookmarks are) and what a press does. The pure list is in
// core/readLater.ts, the page in ui/ReadLater.tsx, the new tab's few rows in ui/StartLater.tsx.
//
// One press puts the page in front on the list and leaves its tab open: the toast offers "Close tab" beside the good news, so the
// person decides with the page still there. Who always wants the tab gone ticks "Close the tab when I save a page" once on the Read
// later page; then the press closes it too, and "Reopen tab" brings the tab back as it was and takes the page off the list.
//
// The page's words are saved with it, as Reader mode finds them (laterCopies.ts), so it can be read without the internet. They stay
// on this device, no agent and no other app is given them, and they go when the row goes.
//
// Only a person's press ends up here (a menu, a key, the command bar). No agent action reads or writes the list; Notes' list of
// what the person keeps may show the titles that wait (core/kept.ts). A private tab is refused in words: its address would outlive it.
// While the person has the Articles app on, the page is kept there too (articles.ts `keepCopy`), and the toast says so.
import { signal } from "@preact/signals";
import { addLater, copiesToDrop, emptyLater, findLater, isWaiting, laterName, laterOver, laterUrl, laterKey, laterTitle, LATER_MAX, LATER_COPIES_MAX, readLaterList, readLaterPrefs, setLaterCopy, setLaterMinutes, setLaterPlace, setLaterRead, undoAddLater, type LaterAdded, type LaterItem, type LaterList, type LaterPrefs } from "./core/readLater";
import { knownTitle } from "./core/knownTitle";
import { isReadable, type Article } from "./core/reader";
import { laterCopyOf, type LaterPlace } from "./core/laterCopy";
import { TAB_WRITE_ATTEMPTS, tabWriter } from "./core/tabStore";
import { KV, type Tab } from "./core/types";
import { isWebUrl, pageTitle } from "./core/url";
import { deleteLaterCopy, followLaterCopies, sweepLaterCopies, writeLaterCopy } from "./laterCopies";
import { mini } from "./mini";
import { fetchArticle, pages } from "./pages";
import { noteTrailSaved } from "./projectTrail";
import { allHistory, bookmarks, tabs, uid } from "./state";
import { keepCopy } from "./articles";
import { closeTabWithUndo } from "./closeUndo";
import { closeTabOutcome, undoCloseTab } from "./tabActions";

export const readLater = signal<LaterList>(emptyLater());
/** "loading" until the list was read in this workspace; "unavailable" when it could not be, and then nothing is written over it. */
export const readLaterStatus = signal<"loading" | "unavailable" | "ready">("loading");
/** The person's own choices on the Read later page: whether saving a page closes its tab (off until they turn it on), and the order. */
export const laterPrefs = signal<LaterPrefs>(readLaterPrefs(undefined));

export const PRIVATE_REFUSED = "Pages in private tabs are not saved to Read later.";
const NO_PAGE = "Open a web page first.";
const FULL = `Read later is full (${LATER_MAX} pages). Mark some as read, or remove some, then save this one.`;
const UNCONFIRMED = "Couldn’t save that to Read later. Check the list before trying again.";
/** The longest a close waits for the page's own text: once the tab is gone its words can no longer be saved. */
const TEXT_MS = 2_000;

// ---------------------------------------------------------------- store

let queue: Promise<unknown> = Promise.resolve();
const serial = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
};
const workspaceNow = () => mini.context?.workspace;

export function loadReadLater(): Promise<void> {
  const ws = workspaceNow();
  return serial(async () => {
    if (workspaceNow() !== ws) return;
    let list: LaterList | undefined;
    try { list = readLaterList(await mini.kv.get<unknown>(KV.readLater, ws)); } catch { /* said below */ }
    if (workspaceNow() !== ws) return;
    if (list) readLater.value = list;
    readLaterStatus.value = list ? "ready" : "unavailable";
  });
}

/** Change the stored list, on top of what is stored now: another Browser view may have changed it since this one looked. */
export function changeReadLater(fn: (s: LaterList) => LaterList): Promise<LaterList> {
  const ws = workspaceNow();
  return serial(async () => {
    const write = tabWriter((cap, op, args) => mini.cap?.(cap, op, { ...args, expectedWorkspace: ws }), (key, value) => mini.kv.set(key, value, ws));
    const same = () => { if (workspaceNow() !== ws) throw new Error("The workspace changed."); };
    for (let attempt = 0; attempt < TAB_WRITE_ATTEMPTS; attempt++) {
      same();
      const raw = await mini.kv.get<unknown>(KV.readLater, ws);
      same();
      const cur = readLaterList(raw);
      if (!cur) throw new Error("The saved Read later list could not be read.");
      const next = fn(cur);
      if (next !== cur && !await write(KV.readLater, raw, laterOver(raw, next))) continue;
      same();
      readLater.value = next;
      readLaterStatus.value = "ready";
      if (next !== cur) await followLaterCopies(cur, next, ws).catch(() => {}); // the list stands; a copy left over goes at the next start
      return next;
    }
    throw new Error("Read later kept changing while saving.");
  });
}

async function loadPrefs() {
  const ws = workspaceNow();
  try {
    const prefs = readLaterPrefs(await mini.kv.get<unknown>(KV.readLaterPrefs, ws));
    if (workspaceNow() === ws) laterPrefs.value = prefs;
  } catch { /* a tab never closes on a choice that could not be read */ }
}
export function setLaterPrefs(patch: Partial<LaterPrefs>): void {
  const next = { ...laterPrefs.peek(), ...patch };
  laterPrefs.value = next;
  const ws = workspaceNow();
  void serial(() => mini.kv.set(KV.readLaterPrefs, next, ws)).catch(() => { fail("Couldn’t keep that choice. It holds until you close Mini."); });
}

/** The row a tab is reading from its saved copy, by tab id. The Read later page shows the list for any other tab. */
export const laterReading = signal<Record<string, string>>({});
export const setLaterReading = (tabId: string, id: string | null): void => {
  const { [tabId]: _was, ...rest } = laterReading.peek();
  laterReading.value = id ? { ...rest, [tabId]: id } : rest;
};

/** The tab as the page it shows: with a saved copy open in it, the page that copy is of. */
export function laterPageOf<T extends Pick<Tab, "id" | "url" | "title">>(t: T | null | undefined): T | null | undefined {
  const id = t && t.url === "mini://readlater" ? laterReading.peek()[t.id] : undefined;
  const row = id ? readLater.peek().items.find((x) => x.id === id) : undefined;
  return t && row ? { ...t, url: row.url, title: shownName(row) } : t;
}

/** Read the list now, and again when another view changes it or the workspace switches. */
export function startReadLater(): () => void {
  const load = () => { void loadReadLater(); };
  const stops = [
    mini.on?.("context", () => {
      readLater.value = emptyLater(); readLaterStatus.value = "loading"; laterPrefs.value = readLaterPrefs(undefined); laterReading.value = {};
      load(); void loadPrefs();
    }),
    mini.on?.("storage.changed", (e: { appId?: string; workspace?: string; key?: string }) => {
      if (e.appId !== mini.app?.id || e.workspace !== workspaceNow()) return;
      if (e.key === KV.readLater) load();
      else if (e.key === KV.readLaterPrefs) void loadPrefs();
    }),
    mini.on?.("command", (c: { name: string; args?: unknown }) => {
      if (c?.name === "toast.action") pressed((c.args as { action?: unknown } | undefined)?.action);
    }),
  ];
  load();
  void loadPrefs();
  const ws = workspaceNow();
  void sweepLaterCopies(async () => { const raw = await mini.kv.get<unknown>(KV.readLater, ws), list = readLaterList(raw); return list && laterOver(raw, list); }, ws).catch(() => {});
  return () => { for (const stop of stops) stop?.(); offers = []; };
}

// ---------------------------------------------------------------- saying it

/**
 * A toast's button sends back only its words, to every listener there is. So each thing that can be taken back here has words of its
 * own ("Undo" belongs to the toasts of pinned places), and while another toast with the same button may still be up the new one
 * names its page: `Reopen “Tide tables”`. A press then always means the page on the toast that was pressed.
 */
export const BUTTONS = {
  close: (page?: string) => (page ? `Close “${page}”` : "Close tab"),
  reopen: (page?: string) => (page ? `Reopen “${page}”` : "Reopen tab"),
  unsave: (page?: string) => (page ? `Take off “${page}”` : "Take it off the list"),
  closeGroup: (name?: string) => (name ? `Close group “${name}”` : "Close group"),
  unread: (page?: string) => (page ? `Keep “${page}” unread` : "Mark as unread"),
} as const;
interface Offer { label: string; at: number; run(): void }
let offers: Offer[] = [];
/** Longer than a toast stays up by itself (seven seconds), with room for one the pointer rests on. */
const OFFER_MS = 60_000;
/** Room for the words beside the toast's own. */
const PAGE_WORDS_MAX = 9;
const short = (name: string) => (name.length > PAGE_WORDS_MAX ? `${name.slice(0, PAGE_WORDS_MAX - 1).trimEnd()}…` : name);
/** Said by the shell, not in the page's own corner: a native page would cover that, and the sidebar's row works with the Browser out of sight. */
export function say(text: string, button?: { words: (page?: string) => string; page: string; run(): void }) {
  if (!button) { mini.ui.toast(text); return; }
  const at = Date.now();
  offers = offers.filter((o) => at - o.at < OFFER_MS);
  const taken = (l: string) => offers.some((o) => o.label === l);
  let label = button.words();
  // Two pages can begin alike, so a name already up gets a number.
  for (let n = 1; taken(label); n++) label = button.words(short(button.page)) + (n > 1 ? ` (${n})` : "");
  offers = [...offers, { label, at, run: button.run }];
  mini.ui.toast(text, label);
}
function pressed(label: unknown) {
  const offer = offers.find((o) => o.label === label);
  if (!offer) return;
  offers = offers.filter((o) => o !== offer);
  offer.run();
}
const fail = (text: string) => { mini.ui.toastError(text); };
/** Close a tab as ⌘W does, with the way back on a toast that can be seen. */
const closeSaid = (id: string, page: string) => closeTabWithUndo(id, { toast: (text, action) => { say(text, action && { words: BUTTONS.reopen, page, run: action.run }); return 0; } });

// ---------------------------------------------------------------- saving

/** A tab whose page can go on the list: a web page that is not in a private tab. */
export const canReadLater = (t: Pick<Tab, "private" | "url"> | null | undefined): boolean => !!t && !t.private && isWebUrl(t.url);
/** What a row is called on screen: its own title, else the one this computer learned from a visit since, else its address. */
export const shownName = (x: LaterItem): string =>
  x.title || laterTitle(knownTitle(x.url, { history: allHistory.value, bookmarks: bookmarks.value, profile: x.profile }), x.url) || laterName(x);

/** The page's own row while it waits to be read: the menus then offer "Mark as read" in place of saving it again. */
export const waitingRow = (t: Pick<Tab, "private" | "url"> | null | undefined): LaterItem | undefined => {
  const row = t && canReadLater(t) ? findLater(readLater.value, t.url) : undefined;
  return row && isWaiting(row) ? row : undefined;
};
/** Closing goes with saving only for the person's ordinary tab: a pinned tab was kept on purpose, and an agent's tab is the agent's. */
const mayClose = (t: Tab | undefined): t is Tab => !!t && !t.private && !t.agent && !t.pinned && !t.peek;

/** The article in the tab's page, read on this device; undefined for a page that is not loaded, or is no article. */
async function articleIn(tabId: string, url: string): Promise<Article | undefined> {
  const p = pages.peek()[tabId];
  if (!p?.wvId || p.loading) return undefined;
  try {
    const article = await fetchArticle(tabId);
    return laterKey(article.url) === laterKey(url) && isReadable(article) ? article : undefined;
  } catch { return undefined; }
}

/** Why a page was saved without its words. */
const NO_COPY = {
  full: `Saved, but ${LATER_COPIES_MAX} pages waiting to be read already have a saved copy. Mark some as read to make room.`,
  failed: "Saved the page, but not its words. It opens on the web, not offline.",
};

/**
 * Save the article's words beside its row, with how long it takes to read. Copies of pages read longest ago make room. Answers why
 * there is no copy, if there is none: the page is on the list either way.
 */
async function keepWords(id: string, url: string, article: Article): Promise<keyof typeof NO_COPY | null> {
  const ws = workspaceNow(), at = Date.now();
  const copy = laterCopyOf(article, url, at);
  let problem: keyof typeof NO_COPY | null = null, there = false;
  if (!copy) problem = "failed";
  else if (!copiesToDrop(readLater.peek(), id)) problem = "full";
  else await writeLaterCopy(id, copy, ws).catch(() => { problem = "failed"; });
  if (workspaceNow() !== ws) return problem;
  await changeReadLater((s) => {
    there = s.items.some((x) => x.id === id);
    const drop = problem ? [] : copiesToDrop(s, id);
    if (!drop) problem = "full";
    const base = (drop ?? []).reduce((l, x) => setLaterCopy(l, x, null), s);
    return setLaterMinutes(problem ? base : setLaterCopy(base, id, at), url, article.minutes);
  }).catch(() => { problem = "failed"; });
  // Taken off the list meanwhile, or no room after all: its words go too, unless an earlier copy is still the row's.
  if (copy && (!there || (problem && !readLater.peek().items.some((x) => x.id === id && x.copyAt)))) await deleteLaterCopy(id, ws).catch(() => {});
  return problem;
}

/** The person opened `t` in Reader, which read its words: save them, if the page is on the list without them. */
export function learnArticle(t: Pick<Tab, "private" | "url" | "agent">, article: Article): void {
  const row = t.agent ? undefined : waitingRow(t);
  if (row && !(row.minutes && row.copyAt)) void keepWords(row.id, row.url, article).catch(() => {});
}

/** Keep where the person stopped in a saved copy. A place that could not be kept costs nothing but the place. */
export const keepLaterPlace = (id: string, place: LaterPlace): Promise<void> => changeReadLater((s) => setLaterPlace(s, id, place)).then(() => {}, () => {});

async function put(url: string, title: string, profile: string | undefined): Promise<Exclude<LaterAdded, { kind: "full" }> | null> {
  const clean = laterUrl(url);
  if (!clean) { fail("That address is too long to save."); return null; }
  const id = uid("l"), at = Date.now();
  let done: LaterAdded | undefined;
  try {
    await changeReadLater((s) => { done = addLater(s, { id, url: clean, title, at, profile }); return done.list; });
  } catch { fail(UNCONFIRMED); return null; }
  if (!done || done.kind === "full") { fail(FULL); return null; }
  return done;
}

/** The page was waiting there already, so nothing new was saved: say what did change. */
const wasWaiting = (done: LaterAdded) => done.kind === "moved" && isWaiting(done.before.item);
const savedText = (done: LaterAdded, copy?: { cut: boolean } | null) => (wasWaiting(done) ? "Already on Read later, so it moved to the top." : "Saved to Read later.")
  + (!copy ? "" : copy.cut ? " Articles keeps its first part to read without a connection." : " Articles keeps a copy to read without a connection.");
/** Longest a press waits for the copy before it says what is saved; the copy then goes on by itself. */
const COPY_MS = 6000;

/** One save per tab at a time: a held key or a double press is one press. */
const saving = new Set<string>();

/** Save the page of tab `id` for later, and close its tab when the person chose that. Says what happened. Answers whether it was saved. */
export async function saveTabForLater(id: string | null | undefined): Promise<boolean> {
  const t = tabs.peek().tabs.find((x) => x.id === id);
  if (t?.private) { say(PRIVATE_REFUSED); return false; }
  if (!t || !canReadLater(t)) { say(NO_PAGE); return false; }
  if (saving.has(t.id)) return false;
  saving.add(t.id);
  try {
    const { url } = t, page = pageTitle(t);
    // A page an agent is working in is left alone: its text is not asked for.
    const text = t.agent ? Promise.resolve(undefined) : articleIn(t.id, url);
    const done = await put(url, t.title, t.profile);
    if (!done) return false;
    noteTrailSaved(t, tabs.peek().tabs, url);
    const kept = text.then(async (article) => {
      const problem = article && await keepWords(done.item.id, done.item.url, article);
      if (problem) say(NO_COPY[problem]);
    }).catch(() => {});
    // With the Articles app on, the page itself is kept as well, before its tab may close.
    const copying = t.agent ? Promise.resolve(null) : keepCopy(t.id);
    const copy = await Promise.race([copying, new Promise<null>((go) => setTimeout(() => go(null), COPY_MS))]);
    const still = () => tabs.peek().tabs.find((x) => x.id === t.id && x.url === url);
    if (!mayClose(still())) { say(savedText(done, copy)); return true; }
    if (!laterPrefs.peek().closeTab) {
      say(savedText(done, copy), { words: BUTTONS.close, page, run: () => { if (mayClose(still())) void closeSaid(t.id, page); else say("That tab shows another page now, so it stays open."); } });
      return true;
    }
    await Promise.race([kept, new Promise((go) => setTimeout(go, TEXT_MS))]);
    if (!mayClose(still())) { say(savedText(done, copy)); return true; }
    const closed = await closeTabOutcome(t.id);
    const words = wasWaiting(done) ? "Moved to the top of Read later and closed the tab." : "Saved to Read later and closed the tab.";
    // A page that comes back again and again is only put away (tabActions.ts `closeTabOutcome`).
    if (closed === "put-away") { say(wasWaiting(done) ? "Moved to the top of Read later. The tab still comes back at its next time." : "Saved to Read later. The tab still comes back at its next time."); return true; }
    if (closed !== "remembered") { say(words); return true; }
    say(words, { words: BUTTONS.reopen, page, run: () => { void undoSaveAndClose(t.id, done); } });
    return true;
  } finally { saving.delete(t.id); }
}

async function undoSaveAndClose(tabId: string, done: Exclude<LaterAdded, { kind: "full" }>) {
  // The tab first: were it not to come back, the page must stay on the list, or nothing would be left of it.
  const back = await undoCloseTab(tabId).catch(() => null);
  if (!back) { fail("That tab can’t be brought back now. Its page is still on Read later."); return; }
  await changeReadLater((s) => undoAddLater(s, done)).catch(() => { fail("The tab is back. Its page is still on Read later."); });
}

/** The tabs of a group whose pages can go on the list, in the group's order. */
const groupPages = (groupId: string) => tabs.peek().tabs.filter((t) => t.group === groupId && !t.agent && canReadLater(t));

/**
 * "Read this group later": every page of the group, the first on top, then an offer to close the group (`close`). A tab that is
 * asleep has no text to read, so its page is saved without its words. Answers how many pages were saved.
 */
export async function saveGroupForLater(groupId: string, close: () => void): Promise<number> {
  const list = groupPages(groupId);
  if (!list.length) { say("There are no web pages in this group to save."); return 0; }
  const at = Date.now(), rows: { id: string; url: string; tab: Tab }[] = [];
  let left = 0;
  try {
    const ids = list.map(() => uid("l"));
    await changeReadLater((s) => {
      rows.length = 0; left = 0;
      return list.reduceRight((now, t, i) => {
        const url = laterUrl(t.url);
        const done = url ? addLater(now, { id: ids[i] ?? uid("l"), url, title: t.title, at: at + list.length - i, profile: t.profile }) : undefined;
        if (!done || done.kind === "full") { left++; return now; }
        rows.push({ id: done.item.id, url: done.item.url, tab: t });
        return done.list;
      }, s);
    });
  } catch { fail(UNCONFIRMED); return 0; }
  if (!rows.length) { fail(FULL); return 0; }
  for (const { tab } of rows) noteTrailSaved(tab, tabs.peek().tabs, tab.url);
  const words = (async () => {
    for (const { id, url, tab } of rows) {
      const article = await articleIn(tab.id, tab.url);
      if (article) await keepWords(id, url, article);
    }
  })().catch(() => {});
  const saved = `${rows.length} ${rows.length === 1 ? "page" : "pages"}`;
  const name = tabs.peek().groups.find((g) => g.id === groupId)?.name.trim() ?? "";
  say(left ? `Saved ${saved} to Read later. ${left} did not fit.` : `Saved ${saved} to Read later.`, {
    words: BUTTONS.closeGroup, page: name || "group",
    run: () => { void Promise.race([words, new Promise((go) => setTimeout(go, TEXT_MS))]).then(close); },
  });
  return rows.length;
}

/** Save a link of the page in tab `from` without opening it. */
export async function saveLinkForLater(url: string, from: Pick<Tab, "private" | "agent" | "profile"> & Partial<Pick<Tab, "id">> | undefined): Promise<boolean> {
  if (!from || from.private) { say(PRIVATE_REFUSED); return false; }
  if (!isWebUrl(url)) { say("Only links to web pages can be saved."); return false; }
  const done = await put(url, "", from.agent ? undefined : from.profile);
  if (!done) return false;
  const open = tabs.peek().tabs;
  noteTrailSaved(open.find((t) => t.id === from.id), open, url);
  if (wasWaiting(done)) { say(savedText(done)); return true; }
  say("Saved the link to Read later.", {
    words: BUTTONS.unsave, page: laterName(done.item),
    run: () => { void changeReadLater((s) => undoAddLater(s, done)).then(() => say("Taken off Read later."), () => fail("Couldn’t take that link off Read later. Check the list.")); },
  });
  return true;
}

/** "Mark as read" on the page in front, once the person is through with it. */
export async function markTabRead(t: Pick<Tab, "private" | "url"> | null | undefined): Promise<void> {
  const row = waitingRow(t);
  if (!row) return;
  const mark = (at: number | null) => changeReadLater((s) => setLaterRead(s, row.id, at));
  try { await mark(Date.now()); } catch { fail("Couldn’t mark that as read. Check Read later before trying again."); return; }
  say(`Marked “${shownName(row).slice(0, 50)}” as read.`, { words: BUTTONS.unread, page: shownName(row), run: () => { void mark(null).then(() => say("It waits on Read later again."), () => fail("Couldn’t undo that. Check Read later.")); } });
}
