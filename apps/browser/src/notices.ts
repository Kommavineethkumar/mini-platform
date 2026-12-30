// Say no to cookie notices (Labs, `labsNotices`, off by default; docs/design/cookie-notices.md), the live half: which page is watched
// and when, what an answer means, and what is kept.
//
// Only the page in front is watched, once it is looked at: an engine doesn't draw a page nobody sees, so a notice there can't be told
// from one that is hidden, and nothing is pressed in a page the person never opened. Private tabs are watched too, and nothing about
// them is stored, counted or said in a notice. An Agent's tab never is.
//
// The script in the page does the looking (core/notices.page.js). It is asked how it stands a few times in the first ten seconds and
// then no more; nothing here runs on a clock after that.
import { computed, effect, signal } from "@preact/signals";
import { emptyNotices, newNoticeKey, noticeCall, noticeInstall, readNotice, readNoticeStore, withSiteOff, type NoticeStore } from "./core/notices";
import type { LeftWhy } from "./core/noticeText";
import { siteOfAddress } from "./core/prompts";
import { KV, type Tab } from "./core/types";
import { isWebUrl } from "./core/url";
import { mini } from "./mini";
import { noticeResults, noticesOn } from "./noticesLab";
import { answersScripts, evalIn, pages, visible } from "./pages";
import { occlusionHolders } from "./shell";
import { siteKey } from "./siteLayout";
import { activeTab, tabs } from "./state";

/** When the page is asked, in ms from the start of a watch. */
export const ASK_AT = [0, 120, 300, 600, 900, 1300, 1800, 2400, 3200, 4500, 6500, 9000, 11_500] as const;
const ANSWER_MS = 1500;
/** A site that keeps loading again after each "no" is left alone: this many in a minute. */
export const LOOP_MAX = 5;
const LOOP_MS = 60_000;
/** A page that loads again this soon after the answer did so because of it, so the mark stays. */
const AFTER_MS = 6000;

export const noticeStore = signal<NoticeStore>(emptyNotices());
/** Private tabs: sites turned off for them, gone with this view. */
const privateOff = signal<ReadonlySet<string>>(new Set());
/** Tabs whose notice the person asked to see again: Mini leaves that load alone. */
const shownAgain = signal<Record<string, string>>({});

let key = newNoticeKey();
/** Sites whose notice did not take a no, or that kept coming back. Not tried again until Mini starts again. */
const gaveUp = new Set<string>();
const times = new Map<string, number[]>();
/** Documents whose answer was counted. */
const counted = new Set<string>();
/** Pages the script was put in, so it can be stopped with the switch. */
const watched = new Set<string>();

const tabOf = (id: string): Tab | undefined => tabs.peek().tabs.find((t) => t.id === id);
const loadOf = (id: string): string => { const p = pages.peek()[id]; return p?.wvId ? `${p.wvId}|${p.loadStart ?? 0}` : ""; };
const memo = (t: Pick<Tab, "private">, site: string) => `${t.private ? "p" : "o"}:${site}`;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function ask(id: string, script: string): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([evalIn<unknown>(id, script), new Promise<undefined>((r) => { timer = setTimeout(() => r(undefined), ANSWER_MS); })]); }
  catch { return undefined; } finally { clearTimeout(timer); }
}

// ---------------------------------------------------------------- what is kept

const isSite = (s: string) => siteKey(`https://${s}/`) === s || siteKey(`http://${s}/`) === s;
let writes: Promise<unknown> = Promise.resolve();
function change(fn: (s: NoticeStore) => NoticeStore): Promise<boolean> {
  const ws = mini.context?.workspace;
  const run = writes.then(async () => {
    try {
      for (let i = 0; i < 3 && mini.context?.workspace === ws; i++) {
        const raw = await mini.kv.get<unknown>(KV.notices);
        const next = fn(readNoticeStore(raw, isSite));
        if (mini.context?.workspace !== ws) return false;
        const swapped = await mini.kv.compareExchange?.(KV.notices, raw, next);
        if (swapped === false) continue;
        if (swapped === undefined) await mini.kv.set(KV.notices, next);
        if (mini.context?.workspace === ws) noticeStore.value = next;
        return true;
      }
    } catch { /* not kept: the site stays as it was */ }
    return false;
  });
  writes = run;
  return run;
}
const loaded = signal(false);
let reads = 0;
async function load(): Promise<void> {
  const mine = ++reads;
  loaded.value = false;
  let next = emptyNotices();
  // Which sites were turned off can't be known: nothing is answered until it can.
  try { next = readNoticeStore(await mini.kv.get<unknown>(KV.notices), isSite); } catch { return; }
  if (mine !== reads) return;
  noticeStore.value = next;
  loaded.value = true;
}

async function follow(): Promise<void> {
  const mine = ++reads;
  try {
    const next = readNoticeStore(await mini.kv.get<unknown>(KV.notices), isSite);
    if (mine === reads && JSON.stringify(next) !== JSON.stringify(noticeStore.peek())) noticeStore.value = next;
  } catch { /* as before */ }
}

// ---------------------------------------------------------------- a site, on or off

/** Whether Mini answers notices on this tab's site. */
export function noticesHere(t: Pick<Tab, "url" | "private">): boolean {
  const site = siteKey(t.url);
  return !!site && !noticeStore.value.off.includes(site) && !(t.private && privateOff.value.has(site));
}
/** "Say no to cookie notices here". From a private tab the choice is for private tabs, and goes with this view. */
export async function setNoticesHere(tabId: string, on: boolean): Promise<boolean> {
  const t = tabOf(tabId), site = siteKey(t?.url);
  if (!t || !site || t.agent) return false;
  if (t.private) {
    const next = new Set(privateOff.peek());
    if (on) next.delete(site); else next.add(site);
    privateOff.value = next;
  } else if (!(await change((s) => withSiteOff(s, site, !on)))) return false;
  if (on) { gaveUp.delete(memo(t, site)); ended.delete(tabId); }
  else void ask(tabId, noticeCall(key, "stop"));
  return true;
}

export const NO_WAY_BACK = "This site has no way to bring its notice back.";
/** "Show the notice again": the site's own way to it, pressed for the person. Answers a sentence when there is none. */
export async function showNotice(tabId: string): Promise<string | undefined> {
  const t = tabOf(tabId), load = loadOf(tabId);
  if (!t || t.agent || !load) return NO_WAY_BACK;
  shownAgain.value = { ...shownAgain.peek(), [tabId]: load };
  // A page opened before the switch, or loaded since, has no script yet.
  if ((await ask(tabId, noticeCall(key, "say"))) === null && loadOf(tabId) === load) await ask(tabId, noticeInstall(key));
  if (loadOf(tabId) !== load) return undefined;
  // The page was hidden under the panel this was pressed in, and takes a moment to be drawn again.
  let pressed = false;
  for (const ms of [200, 400, 800]) {
    await sleep(ms);
    if (loadOf(tabId) !== load) return undefined;
    pressed = (await ask(tabId, noticeCall(key, "bringBack"))) === true;
    if (pressed) break;
  }
  if (!pressed) return NO_WAY_BACK;
  for (const ms of [250, 500, 900, 1500]) {
    await sleep(ms);
    if (loadOf(tabId) !== load || (await ask(tabId, noticeCall(key, "open"))) === true) return undefined;
  }
  return NO_WAY_BACK;
}

/** The press in Site information, which has closed by now: a line only when the site has no way back. */
export async function bringNoticeBack(tab: Pick<Tab, "id" | "private">): Promise<void> {
  const no = await showNotice(tab.id);
  if (no) mini.ui.toast(`${no} ${tab.private ? "A new private tab starts over." : "Forget this site clears its answer."}`);
}

// ---------------------------------------------------------------- watching

function put(tabId: string, site: string, said: "no" | "left", why?: LeftWhy): void {
  noticeResults.value = { ...noticeResults.peek(), [tabId]: { site, load: loadOf(tabId), at: Date.now(), said, why, mark: said === "no" } };
}

function saidNo(t: Tab, site: string, doc: string): void {
  if (counted.has(doc)) return;
  counted.add(doc);
  if (counted.size > 200) { const first = counted.values().next(); if (!first.done) counted.delete(first.value); }
  put(t.id, site, "no");
  const at = Date.now(), k = memo(t, site), recent = [...(times.get(k) ?? []).filter((x) => at - x < LOOP_MS), at];
  times.set(k, recent);
  if (recent.length >= LOOP_MAX) gaveUp.add(k);
  if (t.private) return;
  let first = false;
  void change((s) => { first = !s.told; return { ...s, answered: s.answered + 1, told: true }; }).then((kept) => {
    if (kept && first) mini.ui.toast("Mini said no to this site’s cookies. Press the hand at the top to change that.");
  });
}

/** Watches that ran to their end, by tab: the same load is not watched again when the person comes back to it. */
const ended = new Map<string, string>();
/** A dialog or menu of Mini's own hides the page. The watch waits for it, this long at most. */
const COVER_STEP_MS = 400;
const COVER_MAX_MS = 5 * 60_000;

interface Front { id: string; site: string; load: string }
/** The tab to watch, as one string that changes when it should be watched afresh. */
const front = computed<string>(() => {
  const t = activeTab.value;
  if (!noticesOn.value || !visible.value || !loaded.value || !t || t.agent || !isWebUrl(t.url)) return "";
  const p = pages.value[t.id], site = siteKey(t.url);
  if (!p?.wvId || p.failed || p.elsewhere || !site || !noticesHere(t) || shownAgain.value[t.id] === `${p.wvId}|${p.loadStart ?? 0}`) return "";
  return JSON.stringify([t.id, site, p.wvId, p.loadStart ?? 0, p.loadCompletion ?? 0]);
});

async function watch(at: Front, alive: () => boolean): Promise<void> {
  const k = (t: Tab) => memo(t, at.site);
  let began = 0, fresh = true, covered = 0;
  if (ended.get(at.id) === at.load) return;
  for (const due of ASK_AT) {
    if (due > began) { await sleep(due - began); began = due; }
    while (alive() && occlusionHolders().length) {
      covered += COVER_STEP_MS; fresh = true;
      if (covered > COVER_MAX_MS) return;
      await sleep(COVER_STEP_MS);
    }
    const t = tabOf(at.id);
    if (!alive() || !t || gaveUp.has(k(t)) || !answersScripts(at.id)) return;
    let raw = await ask(at.id, noticeCall(key, "say", fresh));
    if (!alive()) return;
    if (raw === null) {
      watched.add(at.id);
      await ask(at.id, noticeInstall(key));
      if (!alive()) return;
      raw = await ask(at.id, noticeCall(key, "say"));
      if (!alive()) return;
    }
    const a = readNotice(raw);
    if (!a) continue;
    fresh = false;
    // The page whose button led here is gone, so its notice was answered (Google's own consent page).
    const before = leaving.get(at.id);
    if (before && before.doc !== a.id) { leaving.delete(at.id); saidNo(t, at.site, before.doc); }
    if (siteKey(`https://${a.host}/`) !== at.site && siteKey(`http://${a.host}/`) !== at.site) continue;
    if (a.state === "leaving") leaving.set(at.id, { doc: a.id, site: siteOfAddress(t.url), at: Date.now() });
    else if (a.state === "done") { leaving.delete(at.id); saidNo(t, at.site, a.id); }
    else if (a.state === "left") {
      leaving.delete(at.id);
      if (a.why === "stuck") gaveUp.add(k(t));
      // One the person took over needs no word.
      if (a.why !== "yours") put(at.id, at.site, "left", a.why);
    }
    if (a.over && a.state !== "none") break;
  }
  ended.set(at.id, at.load);
}
/** Documents that were about to go because of Mini's press, by tab: the next page of the same site says that it worked. */
const leaving = new Map<string, { doc: string; site: string; at: number }>();

let stop: (() => void) | undefined;
export function startNotices(): void {
  if (stop) return;
  void load();
  const offs = [
    effect(() => {
      const now = front.value;
      if (!now) return;
      const [id, site] = JSON.parse(now) as [string, string];
      let on = true;
      const was = leaving.get(id);
      if (was && (Date.now() - was.at > AFTER_MS || was.site !== siteOfAddress(`https://${site}/`))) leaving.delete(id);
      void watch({ id, site, load: now }, () => on);
      return () => { on = false; };
    }),
    // The mark goes with the page it was made on; what Site information says goes when the tab leaves the site.
    effect(() => {
      const list = tabs.value.tabs, ps = pages.value, was = noticeResults.peek();
      let next: typeof was | undefined;
      for (const [id, r] of Object.entries(was)) {
        const t = list.find((x) => x.id === id), p = ps[id], now = p?.wvId ? `${p.wvId}|${p.loadStart ?? 0}` : r.load;
        if (!t || siteKey(t.url) !== r.site) { next ??= { ...was }; delete next[id]; }
        else if (now !== r.load && (r.mark || r.said === "left")) {
          next ??= { ...was };
          if (Date.now() - r.at < AFTER_MS) next[id] = { ...r, load: now };
          else if (r.said === "left") delete next[id];
          else next[id] = { ...r, load: now, mark: false };
        }
      }
      if (next) noticeResults.value = next;
      for (const id of ended.keys()) if (!list.some((t) => t.id === id)) ended.delete(id);
    }),
    effect(() => {
      if (noticesOn.value) return;
      queueMicrotask(() => { if (!noticesOn.peek()) resetNotices(); });
    }),
  ];
  let ws = mini.context?.workspace;
  const offContext = mini.on("context", () => { if (mini.context?.workspace !== ws) { ws = mini.context?.workspace; noticeStore.value = emptyNotices(); void load(); } });
  // A site turned off (or on again) in another window counts for the pages of this one.
  const offStored = mini.on("storage.changed", (e: { appId?: string; workspace?: string; key?: string }) => { if (e.key === KV.notices && e.appId === mini.app?.id && e.workspace === ws && loaded.peek()) void follow(); });
  stop = () => { offContext(); offStored(); for (const off of offs) off(); };
}
/** The switch went off: the script stops where it is, and what was in memory goes. What was kept stays until it is on again. */
export function resetNotices(): void {
  stop?.(); stop = undefined; reads++;
  for (const id of watched) if (pages.peek()[id]?.wvId) void ask(id, noticeCall(key, "stop"));
  key = newNoticeKey();
  watched.clear(); gaveUp.clear(); times.clear(); counted.clear(); leaving.clear(); ended.clear();
  loaded.value = false; noticeResults.value = {}; privateOff.value = new Set(); shownAgain.value = {};
}
