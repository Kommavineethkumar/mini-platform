// Keep what you type (Labs, `labsTyped`; docs/design/typed.md), the live half. The rules are core/typed.ts, the page script
// core/typedPage.page.js, the look ui/TypedPanel.tsx, ui/TypedDialog.tsx and ui/TypedSection.tsx.
//
// Where the words are: one key for each box in the Browser's own storage, which Mini seals on this device
// (docs/design/data-protection.md). In memory stays only which box and page each belongs to; the words are read when the person opens
// the offer or the list. No agent action, widget or message reads them, and the only place they go is a box the person pressed for.
import { effect, signal } from "@preact/signals";
import { MAX_TEXT, boxName, goesAt, isSecret, matchBoxes, mayKeepBox, metaOf, offerable, offersFor, overdue, pageOf, readKeptText, sameBox, sameOrigin, sumOf, type BoxMarks, type KeptMeta, type KeptText, type Offer } from "./core/typed";
import { boxesScript, callScript, installScript, newKey, readBoxes, readPut, readTick, type Told } from "./core/typedPage";
import { KV, type Tab } from "./core/types";
import { hostOf } from "./core/url";
import { mini } from "./mini";
import { answersScripts, cover, evalIn, pages, visible } from "./pages";
import { siteKey } from "./siteLayout";
import { parseSiteMutes, siteMutedFor, withSiteMute, type SiteMutes } from "./siteMute";
import { activeTab, tabs, uid } from "./state";
import { mayKeepTyped, typedList, typedOffer, typedOn, typedPanel, type Forget } from "./typedGate";
import { wv } from "./webview";

export const POLL_MS = 700, ASK_MS = 2500, WRITE_MS = 1500, SWEEP_MS = 60_000;
/** A page with nothing new for this long is asked at every fourth turn only. */
export const STILL_AFTER_MS = 30_000, STILL_EACH = 4;
/** Looks at a page before saying that a box is not on it: it may still be drawing itself. */
const LOOKS = 5;
export const typedTuning = { settleMs: 300 };
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- what is kept

export const typedKept = signal<ReadonlyMap<string, KeptMeta>>(new Map());
/** Sites the person turned this off for (host → true), kept as muted sites are. */
export const typedSites = signal<SiteMutes>({});
let ready = false, ws: string | undefined, reads = 0;
const keyOf = (id: string) => `${KV.typedPrefix}${id}`;
const here = (w: string | undefined) => w === mini.context?.workspace;

async function load(): Promise<void> {
  const mine = ++reads, w = mini.context?.workspace;
  try {
    const [raw, sites] = await Promise.all([readAll(w), mini.kv.get<unknown>(KV.typedSites, w)]);
    if (mine !== reads || !here(w)) return;
    ws = w; typedSites.value = parseSiteMutes(sites);
    typedKept.value = new Map(raw.map((k) => [k.id, metaOf(k)]));
    ready = true;
    await sweep();
  } catch { /* what can't be read is not offered, and nothing is kept until it can */ }
}
async function readAll(w: string | undefined): Promise<KeptText[]> {
  const rows = mini.kv.getPrefix ? (await mini.kv.getPrefix<unknown>(KV.typedPrefix, 500, w)).map((r) => r.value)
    : await Promise.all((await mini.kv.list(KV.typedPrefix, w)).slice(0, 500).map((k) => mini.kv.get<unknown>(k, w)));
  return rows.map(readKeptText).filter((k): k is KeptText => !!k);
}
/** Everything kept, with its words, newest first: for the list, while it is open. Null when it couldn't be read. */
export async function readTyped(): Promise<KeptText[] | null> {
  await flush();
  const w = mini.context?.workspace;
  try { const now = Date.now(), all = await readAll(w); return here(w) ? all.filter((k) => goesAt(k) > now).sort((a, b) => b.at - a.at) : null; } catch { return null; }
}
export async function readOne(id: string): Promise<KeptText | null> {
  const p = pending.get(id);
  if (p) return p;
  try { mini.kv.invalidate?.(keyOf(id)); return readKeptText(await mini.kv.get<unknown>(keyOf(id), ws)); } catch { return null; }
}

const setMeta = (k: KeptMeta | string): void => { const next = new Map(typedKept.peek()); if (typeof k === "string") next.delete(k); else next.set(k.id, k); typedKept.value = next; };
/** Words waiting to be written: at most one write in `WRITE_MS` for a box, so a person's typing isn't a write for each letter. */
const pending = new Map<string, KeptText>(), wrote = new Map<string, number>();
let timer: ReturnType<typeof setTimeout> | undefined, wroteAt = 0;
function save(k: KeptText, now = false): void {
  pending.set(k.id, k); setMeta(metaOf(k));
  if (now || Date.now() - wroteAt >= WRITE_MS) void flush();
  else timer ??= setTimeout(() => { void flush(); }, WRITE_MS - (Date.now() - wroteAt));
}
let writes: Promise<unknown> = Promise.resolve();
export function flush(): Promise<unknown> {
  clearTimeout(timer); timer = undefined;
  const list = [...pending.values()], w = ws;
  pending.clear();
  if (!list.length) return writes;
  wroteAt = Date.now();
  for (const k of list) wrote.set(k.id, wroteAt);
  writes = writes.then(async () => { for (const k of list) if (here(w) && typedKept.peek().has(k.id)) await mini.kv.set(keyOf(k.id), k, w).catch(() => {}); });
  return writes;
}
/** Delete these. False when one could not be deleted: then it stays in the list. */
export async function remove(ids: readonly string[]): Promise<boolean> {
  if (!ids.length) return true;
  for (const id of ids) pending.delete(id);
  const w = ws;
  const run = writes.then(async () => {
    try {
      if (mini.kv.deleteMany) await mini.kv.deleteMany(ids.map(keyOf)); else for (const id of ids) await mini.kv.delete(keyOf(id));
    } catch { return false; }
    if (here(w)) { const next = new Map(typedKept.peek()); for (const id of ids) { next.delete(id); wrote.delete(id); } typedKept.value = next; }
    for (const v of views.values()) for (const [n, id] of v.ids) if (ids.includes(id)) v.ids.delete(n);
    dropOffers(ids);
    return true;
  });
  writes = run;
  return run;
}
/** Delete one, with a way back while the word about it shows. */
let lastGone: KeptText | null = null;
export const BACK_LABEL = "Undo deleting";
export async function removeOne(k: KeptText): Promise<boolean> {
  const ok = await remove([k.id]);
  if (ok) { lastGone = k; mini.ui.toast("Deleted what you typed.", BACK_LABEL); } else mini.ui.toastError("Couldn't delete that. Try again in a moment.");
  return ok;
}
/** Everything, also what this view doesn't know of. The sites it was turned off for stay so. */
export async function removeAll(): Promise<boolean> {
  try { return await remove((await mini.kv.list(KV.typedPrefix)).map((k) => k.slice(KV.typedPrefix.length)).concat([...pending.keys()])); } catch { return false; }
}
async function sweep(): Promise<void> { await remove(overdue(typedKept.peek().values(), Date.now())); }

/** History, site data or a profile was cleared. */
export async function forget(which: Forget = {}): Promise<void> {
  const only = which.pages && new Set(which.pages.map(pageOf)), sites = which.origins?.map((o) => hostOf(o).replace(/^www\./, ""));
  await remove([...typedKept.peek().values()].filter((k) => {
    const host = hostOf(k.url);
    return (!only || only.has(pageOf(k.url))) && (!sites || sites.some((s) => !!s && (host === s || host.endsWith(`.${s}`)))) && (which.profile === undefined || k.profile === which.profile) && (which.since === undefined || k.at >= which.since);
  }).map((k) => k.id));
}

// ---------------------------------------------------------------- this site

export const typedHere = (url: string): boolean => !siteMutedFor(typedSites.value, url);
/** The switch in Site information. Off: nothing typed on the site is read any more, and what was kept from it is deleted. */
export async function setTypedHere(url: string, on: boolean): Promise<boolean> {
  const w = mini.context?.workspace;
  let done = false;
  try {
    for (let i = 0; i < 3 && !done; i++) {
      const raw = await mini.kv.get<unknown>(KV.typedSites, w), next = withSiteMute(parseSiteMutes(raw), url, !on);
      if (!here(w)) return false;
      const swapped = await mini.kv.compareExchange?.(KV.typedSites, raw, next);
      if (swapped === false) { mini.kv.invalidate?.(KV.typedSites); continue; }
      if (swapped === undefined) await mini.kv.set(KV.typedSites, next, w);
      typedSites.value = next; done = true;
    }
  } catch { return false; }
  if (!done || on) return done;
  const site = siteKey(url);
  for (const [tabId, v] of views) if (siteKey(tabOf(tabId)?.url) === site) { void evalIn(tabId, callScript(key, "stop")).catch(() => {}); v.ids.clear(); views.delete(tabId); }
  past.clear();
  setOffer(null);
  return remove([...typedKept.peek().values()].filter((k) => siteKey(k.url) === site).map((k) => k.id));
}

// ---------------------------------------------------------------- the pages

const key = newKey();
/** One document in a tab: what was said of its boxes, and which kept words each of them holds now. */
interface View { doc: string; wvId: string; told: Map<number, Told>; marks: Map<number, { box: BoxMarks; url: string }>; ids: Map<number, string>; sent: Set<string>; looks: number; shown: number[] }
const views = new Map<string, View>();
/** Documents that were left: going back can bring one back as it was, words and script and all. */
const past = new Map<string, View>();
let docs = 0;
const tabOf = (id: string): Tab | undefined => tabs.peek().tabs.find((t) => t.id === id);

type PageRef = { tabId: string; wvId: string };
function pageRef(tabId: string): PageRef | null {
  const tab = tabOf(tabId), p = pages.peek()[tabId];
  if (!ready || !here(ws) || !typedOn.peek() || !mayKeepTyped(tab) || !p?.wvId || p.failed || !answersScripts(tabId) || !typedHere(tab.url)) return null;
  return { tabId, wvId: p.wvId };
}
async function ask(r: PageRef, script: string): Promise<unknown> {
  let late: ReturnType<typeof setTimeout> | undefined;
  const got = await Promise.race([evalIn<unknown>(r.tabId, script).catch(() => null), new Promise<null>((done) => { late = setTimeout(() => done(null), ASK_MS); })]);
  clearTimeout(late);
  return pageRef(r.tabId)?.wvId === r.wvId ? got : null;
}

/** The document is gone. What was in a form that went off with it was sent. */
function leave(tabId: string): void {
  const v = views.get(tabId);
  views.delete(tabId);
  if (v) { past.set(v.doc, v); if (past.size > 30) past.delete(past.keys().next().value as string); }
  for (const id of v?.sent ?? []) end(id, { how: "sent", at: Date.now() });
  v?.sent.clear();
}
function end(id: string, how: KeptMeta["end"], quiet = false): void {
  const k = typedKept.peek().get(id);
  if (!k) return;
  void readOne(id).then((t) => { if (t && typedKept.peek().has(id)) save({ ...t, ...(how ? { end: how } : {}), ...(quiet ? { quiet: true } : {}) }, true); });
}

/** When a page last had something new, or came to the front. */
let news = 0;
const busy = new Map<string, Promise<void>>();
/** What is new on this page since the last look. One look at a time: a second one waits for the first, and the rest are that one. */
export function tick(tabId: string): Promise<void> {
  const now = busy.get(tabId);
  if (!now) { const run = tickNow(tabId).finally(() => { if (busy.get(tabId) === run) busy.delete(tabId); }); busy.set(tabId, run); return run; }
  const waiting = next.get(tabId);
  if (waiting) return waiting;
  const then = now.then(() => { next.delete(tabId); return tick(tabId); });
  next.set(tabId, then);
  return then;
}
const next = new Map<string, Promise<void>>();
/** Installs the script on a page that has none. */
async function tickNow(tabId: string): Promise<void> {
  for (let round = 0; round < 2; round++) {
    const r = pageRef(tabId);
    if (!r) { if (!mayKeepTyped(tabOf(tabId))) views.delete(tabId); return; }
    let v = views.get(tabId);
    const t = v ? readTick(await ask(r, callScript(key, "tick", [...v.told.values()]))) : null;
    if (!v || !t || t.doc !== v.doc) {
      if (pageRef(tabId)?.wvId !== r.wvId) return;
      const doc = `d${++docs}`;
      // A page that says nothing may be leaving, or just another one: only one without the script takes it.
      if (!(await ask(r, installScript(key, doc)))) return;
      const now = readTick(await ask(r, callScript(key, "tick", [])));
      if (!now || now.doc === v?.doc) return;
      const back = past.get(now.doc);
      if (back?.wvId === r.wvId) { leave(tabId); past.delete(back.doc); views.set(tabId, back); return; }
      // Left there from before this view knew the page: it starts over at the next look.
      if (now.doc !== doc) { await ask(r, callScript(key, "stop")); return; }
      leave(tabId);
      v = { doc, wvId: r.wvId, told: new Map(), marks: new Map(), ids: new Map(), sent: new Set(), looks: 0, shown: [] };
      views.set(tabId, v);
      news = Date.now();
      return;
    }
    if (t.boxes.length) news = Date.now();
    const tab = tabOf(tabId);
    if (!tab || views.get(tabId) !== v) return;
    let again = false;
    for (const b of t.boxes) {
      if (b.marks) {
        // The page's own word for where it is counts only within the site Mini opened.
        const { peers, masked, href, ...box } = b.marks, first = v.marks.get(b.n)?.url ?? href;
        const yes = sameOrigin(href, tab.url) && mayKeepBox({ ...box, peers, masked }, href);
        v.told.set(b.n, [b.n, b.sig, yes]); v.marks.set(b.n, { box, url: first });
        if (yes) again = true;
        // It turned out to be part of a sign-in or a payment: what was kept of it goes.
        else { const id = v.ids.get(b.n); if (id) void remove([id]); }
      } else if (b.text !== undefined) took(tab, v, b.n, b.text, b.long === true, b.end, b.sent);
    }
    if (!again) return;
  }
}

function took(tab: Tab, v: View, n: number, text: string, long: boolean, how: string, sent: boolean): void {
  const at = v.marks.get(n);
  if (!at) return;
  let id = v.ids.get(n);
  if (isSecret(text)) { if (id) void remove([id]); return; }
  // The page brought the words back itself, and the person went on: the same words, longer now.
  id ??= [...typedKept.peek().values()].find((k) => !held().has(k.id) && k.sum !== undefined && k.sum === sumOf(text) && k.len <= text.length && pageOf(k.url) === pageOf(at.url) && (k.profile ?? "") === (tab.profile ?? "") && sameBox(k, at.box))?.id ?? uid("typed");
  const { tag, name, id: elId, label, hint, nth } = at.box, sum = sumOf(text), now = Date.now();
  const k: KeptText = { v: 1, id, url: at.url, title: tab.title.slice(0, 200), box: { tag, name, id: elId, label, hint, nth }, at: now, len: text.length, text, ...(sum === undefined ? {} : { sum }), ...(long ? { long: true } : {}), ...(tab.profile ? { profile: tab.profile } : {}) };
  if (how === "sent") { k.end = { how: "sent", at: now }; k.quiet = true; } else if (how === "cleared") k.end = { how: "cleared", at: now }; else if (how === "closed") k.quiet = true;
  save(k, !!how || sent);
  if (how) { v.ids.delete(n); v.marks.delete(n); v.told.delete(n); v.sent.delete(id); return; }
  v.ids.set(n, id);
  if (sent) v.sent.add(id); else v.sent.delete(id);
}
/** Kept words that are in a box somewhere now. */
const held = (): Set<string> => new Set([...views.values()].flatMap((v) => [...v.ids.values()]));

// ---------------------------------------------------------------- the offer

let holding = 0;
/** The offer stays as it was while it is open over the page. */
export function holdTyped(): () => void { holding++; let done = false; return () => { if (!done) { done = true; holding--; } }; }
function setOffer(next: typeof typedOffer.value): void {
  if (JSON.stringify(typedOffer.peek()) !== JSON.stringify(next)) typedOffer.value = next;
}
function dropOffers(ids: readonly string[]): void {
  const o = typedOffer.peek();
  if (!o) return;
  const offers = o.offers.filter((x) => !ids.includes(x.kept.id));
  if (offers.length !== o.offers.length) setOffer(offers.length ? { ...o, offers } : null);
}

/** Whether words typed on the page in front can come back. Asks the page only when some are kept for it. */
export async function look(): Promise<void> {
  if (holding) return;
  const tab = activeTab.peek(), r = tab && visible.peek() && !cover.peek() && !pages.peek()[tab.id]?.loading ? pageRef(tab.id) : null, v = r && views.get(r.tabId);
  if (!tab || !r || !v) { setOffer(null); return; }
  const url = tab.url, kept = offerable(typedKept.peek().values(), { url, profile: tab.profile }, held(), Date.now());
  if (!kept.length) { setOffer(null); return; }
  // The words of a page don't change much: it is asked whether it shows them only while it is new.
  const sums = v.looks < LOOKS ? kept.flatMap((k) => (k.sum === undefined ? [] : [k.sum])) : [];
  const got = readBoxes(await ask(r, boxesScript(key, sums)));
  if (holding || !got || got.doc !== v.doc || views.get(r.tabId) !== v || activeTab.peek()?.id !== r.tabId || activeTab.peek()?.url !== url) return;
  if (sums.length) v.shown = [...new Set([...v.shown, ...got.shown])];
  v.looks++;
  const offers = offersFor(kept, got.boxes, v.shown).filter((o) => o.box || v.looks >= LOOKS);
  setOffer(offers.length ? { tabId: r.tabId, url, host: hostOf(url), offers: offers.map(({ kept: k, box }) => ({ kept: k, ...(box ? { box } : {}) })) } : null);
}
/** "Not now": these are not offered by themselves again. The list still has them. */
export function notNow(offers: readonly Offer[]): void {
  for (const o of offers) end(o.kept.id, undefined, true);
  setOffer(null);
}

/** Put these back, each in its own box. The person pressed for it. Says how it went. */
export async function putBack(tabId: string, ids: readonly string[]): Promise<boolean> {
  const failed: string[] = [], done: string[] = [];
  const v = views.get(tabId), url = tabOf(tabId)?.url;
  for (const id of ids) {
    const r = pageRef(tabId), k = await readOne(id), now = r && v && views.get(tabId) === v && tabOf(tabId)?.url === url ? readBoxes(await ask(r, boxesScript(key, []))) : null;
    const box = k && now && v && now.doc === v.doc ? matchBoxes([k], now.boxes).get(id) : undefined;
    if (!r || !k || !v || !box) { failed.push(id); continue; }
    let n = -1;
    // As pasted words first, which editors understand best; as typed lines where that did nothing.
    for (const way of box.tag === "rich" ? (["paste", "type"] as const) : (["type"] as const)) {
      if (readPut(await ask(r, callScript(key, "put", box.i, k.text.slice(0, MAX_TEXT), way))).went !== "ok") break;
      await sleep(typedTuning.settleMs);
      const kept = readPut(await ask(r, callScript(key, "kept", box.i, k.text)));
      if (kept.went === "ok") { n = kept.n; break; }
    }
    if (n < 0) { failed.push(id); continue; }
    v.ids.set(n, id); v.marks.set(n, { box, url: k.url }); done.push(boxName(k.box));
    const { end: _e, quiet: _q, ...rest } = k;
    save(rest, true);
  }
  if (done.length) {
    dropOffers(ids.filter((id) => !failed.includes(id)));
    // One box is in sight, with the words in it; of several, some are further down.
    if (done.length > 1) mini.ui.toast(`Your words are back in ${done.length} boxes.`);
  }
  if (failed.length) mini.ui.toastError(`This page didn't take ${done.length ? "all of the words" : "the words"}. Copy them from “Things you typed” in the Browser's menu.`);
  return !failed.length;
}

// ---------------------------------------------------------------- start and stop

let stop: (() => void) | null = null;
export function startTyped(): void {
  if (stop) return;
  let working = false, passed = 0, front: string | undefined;
  void load();
  const poll = setInterval(() => {
    const id = activeTab.peek()?.id;
    if (working || !visible.peek()) return;
    // A page nobody types on is asked less often. Nothing is lost by it: the page holds what is typed until it is asked, and is asked as it goes.
    if (Date.now() - news > STILL_AFTER_MS && ++passed % STILL_EACH) return;
    working = true;
    void (async () => { if (id && !cover.peek()) await tick(id); await look(); })().catch(() => {}).finally(() => { working = false; });
  }, POLL_MS);
  const clean = setInterval(() => { void sweep(); }, SWEEP_MS);
  // The last words before a page goes: it is asked once more as the next one starts to load, and when another tab comes to the front.
  const unhear = wv.onEvent((e) => { if (e.event !== "loading" || e.loading === false) return; for (const [tabId, v] of views) if (v.wvId === e.id) void tick(tabId); });
  const unfollow = effect(() => {
    const id = activeTab.value?.id, open = new Set(tabs.value.tabs.map((t) => t.id)), seen = visible.value;
    if (front && (front !== id || !seen) && open.has(front)) void tick(front).then(flush);
    front = id;
    news = Date.now();
    queueMicrotask(() => { for (const tabId of [...views.keys()]) if (!open.has(tabId)) leave(tabId); });
  });
  const offs = [
    mini.on?.("context", () => { ready = false; reads++; lastGone = null; pending.clear(); views.clear(); past.clear(); typedKept.value = new Map(); typedPanel.value = null; typedList.value = false; setOffer(null); void load(); }),
    // Another Browser view, or Settings clearing the history: the event names a key, never a value.
    mini.on?.("storage.changed", (e: { appId?: string; workspace?: string; key?: string; prefix?: string } | undefined) => {
      if (e?.prefix === KV.typedPrefix || (e?.workspace === mini.context?.workspace && e?.key === KV.typedSites)) void load();
      else if (e?.workspace === mini.context?.workspace && e?.key?.startsWith(KV.typedPrefix)) changedElsewhere(e.key.slice(KV.typedPrefix.length));
    }),
  ];
  // The toast's button. A text comes back only into the workspace it was deleted in: another one lets go of it.
  offs.push(mini.on?.("command", (cmd: { name: string; args?: unknown }) => {
    if (cmd?.name !== "toast.action" || (cmd.args as { action?: unknown } | undefined)?.action !== BACK_LABEL || !lastGone) return;
    save(lastGone, true); lastGone = null;
  }));
  const bye = () => { void flush(); };
  addEventListener("pagehide", bye);
  stop = () => { clearInterval(poll); clearInterval(clean); unhear(); unfollow(); for (const off of offs) off?.(); removeEventListener("pagehide", bye); };
}
/** One box's words changed: read again only when it wasn't this view that wrote them. */
function changedElsewhere(id: string): void {
  if (Date.now() - (wrote.get(id) ?? 0) < 1500 || held().has(id) || pending.has(id)) return;
  void readOne(id).then((k) => { if (k) setMeta(metaOf(k)); else if (typedKept.peek().has(id)) setMeta(id); });
}
/** The switch went off: nothing is read any more, and what was kept is deleted, as the switch says. */
export async function stopTyped(): Promise<void> {
  if (!stop) return;
  stop(); stop = null;
  for (const tabId of views.keys()) void evalIn(tabId, callScript(key, "stop")).catch(() => {});
  const any = typedKept.peek().size > 0;
  views.clear(); past.clear(); setOffer(null); clearTimeout(timer); timer = undefined; pending.clear(); lastGone = null;
  const ok = await removeAll();
  ready = false; typedKept.value = new Map(); holding = 0;
  if (!ok) mini.ui.toastError("Mini couldn't delete what you typed. It tries again the next time the Browser opens.");
  else if (any) mini.ui.toast("What you typed on pages is deleted from this device.");
}

/** Tests: start from nothing. */
export function resetTyped(): void {
  stop?.(); stop = null; clearTimeout(timer); timer = undefined; pending.clear(); wrote.clear(); views.clear(); past.clear(); busy.clear(); next.clear(); ready = false; ws = undefined; wroteAt = 0; holding = 0; lastGone = null; writes = Promise.resolve();
  typedKept.value = new Map(); typedSites.value = {}; typedOffer.value = null; typedPanel.value = null; typedList.value = false;
}
export const loadTypedForTests = load;
