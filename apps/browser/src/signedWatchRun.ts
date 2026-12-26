// Reads the person's own open tabs for the pages they said yes to (signedWatch.ts; docs/design/watch-signed-in.md). It looks at a tab
// that is open anyway, at most once a minute, and asks it for its text; it presses nothing and types nothing. With the person's tick it
// loads the tab again, once an hour, under every condition below. What a reading comes to is watch/core/signed.ts.
import { effect } from "@preact/signals";
import type { Tab } from "./core/types";
import type { Conditions } from "./core/backgroundLimits";
import { mini } from "./mini";
import { answersScripts, audible, cover, evalIn, formIsClean, loadUnseen, pages, restoreScrollOnLoad, scrollOf, visible } from "./pages";
import { putStartUpdates } from "./startUpdates";
import { activeTab, tabs } from "./state";
import { activate, openTab } from "./tabActions";
import { READ_SCRIPT, readAnswer } from "./watch/core/page";
import { MARKS_KEPT_MS, ledTo, notSigned, readMarks, readingOf, refreshDue, shows, signedNews, signedNotice, type SignedWatch } from "./watch/core/signed";
import { silentUntil } from "./watch/updates";
import { blockedByOrg, neverKept } from "./neverKept";
import { changeSigned, endOver, readMarksOf, seenSigned, signedWatches } from "./signedWatch";

const EVERY_MS = 60_000, SETTLE_MS = 2500, STILL_MS = 700, LOOKS = 8, ANSWER_MS = 5000, REFRESH_WAIT_MS = 30_000;
/** That a page was read is written down this often when nothing else about it changed. */
const NOTE_MS = 10 * 60_000;
const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

const docShown = () => typeof document === "undefined" || document.visibilityState !== "hidden";
/** The person has this tab's page in front of them. */
const inFront = (tabId: string): boolean => visible.peek() && !cover.peek() && docShown() && activeTab.peek()?.id === tabId;
/** The tab in front, and since when: what is on it by then the person has seen. */
let front: { id: string; since: number } | null = null;
function frontSince(tabId: string): number | undefined {
  if (!inFront(tabId)) { if (front?.id === tabId) front = null; return undefined; }
  if (front?.id !== tabId) front = { id: tabId, since: Date.now() };
  return front.since;
}
/** A tab whose page is here, up and can be asked. */
const ready = (t: Tab): boolean => { const p = pages.peek()[t.id]; return !!p?.wvId && !p.loading && !p.failed && !p.stopped && !p.elsewhere && !p.askEngine && !t.sleeping && !t.snoozedUntil && answersScripts(t.id); };
const open = (id: string): Tab | undefined => tabs.peek().tabs.find((t) => t.id === id);
/** The tab that shows the page: the one in front before another. */
const tabOf = (w: SignedWatch): Tab | undefined => { const all = tabs.peek().tabs.filter((t) => shows(w, t) && ready(t)); return all.find((t) => inFront(t.id)) ?? all[0]; };

/** The page's text once it holds still. Null when the tab does not answer or shows something else by now. */
async function read(w: SignedWatch, tabId: string) {
  let last: ReturnType<typeof readAnswer> = null;
  for (let i = 0; i < LOOKS; i++) {
    const got = readAnswer(await Promise.race([evalIn<unknown>(tabId, READ_SCRIPT).catch(() => null), wait(ANSWER_MS).then(() => null)]));
    const t = open(tabId);
    // The page's own word for where it is counts, not only the tab's: the two part for a moment when a page moves on.
    if (!got || !t || !shows(w, t) || !ready(t) || !shows(w, { url: got.url, ...(t.profile ? { profile: t.profile } : {}) })) return null;
    if (got.ready && last && got.size === last.size) return got;
    last = got;
    await wait(STILL_MS);
  }
  return last;
}

/** Save what a reading came to, unless the person changed or stopped the watch while it was read. */
async function keep(w: SignedWatch, next: SignedWatch, marks: readonly string[] | null | undefined): Promise<void> {
  await changeSigned((list) => {
    const now = list.find((x) => x.id === w.id);
    // Another view read it, or told of it, meanwhile: what this reading says of the rest is old.
    return now && JSON.stringify(now) === JSON.stringify(w) ? { list: list.map((x) => (x.id === w.id ? next : x)), result: true, ...(marks !== undefined ? { marks: { [w.id]: marks } } : {}) } : null;
  });
}
const plain = ({ readAt: _r, usedAt: _u, ...w }: SignedWatch): string => JSON.stringify(w);

async function look(w: SignedWatch, tab: Tab): Promise<void> {
  const page = await read(w, tab.id);
  if (!page) return;
  const now = Date.now(), since = frontSince(tab.id), loaded = pages.peek()[tab.id]?.loadStart, raw = await readMarksOf(w.id), before = readMarks(raw), got = readingOf(w, before, page, { now, ...(since !== undefined ? { front: since } : {}), ...(loaded !== undefined ? { loaded } : {}) });
  const marks = got.marks === undefined || JSON.stringify(got.marks) === JSON.stringify(before ?? null) ? undefined : got.marks;
  // When it was last read has to be right next to when the person came to it: that says what they saw.
  const noted = (w.readAt ?? 0) > Math.max(since ?? 0, loaded ?? 0);
  if (noted && marks === undefined && plain(got.watch) === plain(w) && now - (w.readAt ?? 0) < NOTE_MS && got.watch.usedAt - w.usedAt < NOTE_MS) return;
  await keep(w, got.watch, marks);
}

/** Load the tab again, as the person ticked, when nothing of theirs can be lost or disturbed by it. */
async function refresh(w: SignedWatch, tab: Tab): Promise<void> {
  const now = Date.now(), loadedAt = pages.peek()[tab.id]?.loadStart ?? now;
  if (!refreshDue(w, tab.url, loadedAt, now) || activeTab.peek()?.id === tab.id || audible.peek().has(tab.id)) return;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return;
  const computer = ((await mini.cap("host.webview", "conditions", {}).catch(() => null)) as Conditions | null) ?? {};
  if (computer.paused || computer.power === "saving") return;
  // Something is typed in it, or it does not say: asked again at the next round.
  if (!(await formIsClean(tab.id))) return;
  // Taken before it is done, so that of two views only one does it.
  const mine = await changeSigned((list) => {
    const was = list.find((x) => x.id === w.id);
    return was && was.rev === w.rev && refreshDue(was, tab.url, loadedAt, now) ? { list: list.map((x) => (x.id === w.id ? { ...was, refreshedAt: now } : x)), result: true } : null;
  });
  if (!mine) return;
  const at = await scrollOf(tab.id).catch(() => undefined);
  if (at) restoreScrollOnLoad(tab.id, at);
  // It looks at the page's forms once more, right before it goes (pages.ts).
  if ((await loadUnseen(tab.id, tab.url, true, REFRESH_WAIT_MS)) !== "loaded") return;
  await wait(SETTLE_MS);
  const t = open(tab.id), latest = signedWatches.peek().find((x) => x.id === w.id);
  if (!t || !latest || activeTab.peek()?.id === t.id) return;
  if (shows(latest, t)) await look(latest, t);
  // Sent somewhere else: most often to where one signs in. Mini stops there and says so on the row.
  else await keep(latest, { ...latest, out: ledTo(t.url) }, undefined);
}

async function tell(): Promise<void> {
  const waits = () => signedWatches.peek().filter((w) => w.news && !w.news.toldAt);
  if (!waits().length) return;
  if ((await silentUntil({ cap: (c, op, args) => mini.cap(c, op, args), settings: mini.settings as Record<string, unknown> })) !== null) return;
  // Written down first: a notice lost to a crash is better than one said twice.
  const now = Date.now(), said = await changeSigned((list) => {
    const due = list.filter((w) => w.news && !w.news.toldAt);
    return due.length ? { list: list.map((w) => (w.news && !w.news.toldAt ? { ...w, news: { ...w.news, toldAt: now } } : w)), result: due } : null;
  });
  const notice = (text: string, params: Record<string, unknown>) => mini.cap("notify", "toast", { text, action: "Open", view: { appId: "dev.mini.browser", viewId: "main", params }, deliver: true }).catch(() => {});
  // After quiet hours there can be many at once.
  if (said && said.length > 2) await notice(`Something is new on ${said.length} pages you watch with your sign-in.`, {});
  else for (const w of said ?? []) await notice(signedNotice(w), { url: w.url, historyProfile: w.profile ?? null }); // the tab of that profile, never another account's
}

/** Marks of a page that may no longer be read, or that was not read for a month, go. */
async function forget(w: SignedWatch, now: number, always: boolean): Promise<void> {
  if (!always && now - (w.readAt ?? w.createdAt) < MARKS_KEPT_MS) return;
  if (await readMarksOf(w.id)) await changeSigned((list) => (list.some((x) => x.id === w.id) ? { list, result: true, marks: { [w.id]: null } } : null));
}

let busy = false, again = false;
/** One round over every watched page. Exported for tests. */
export async function round(): Promise<void> {
  if (busy) { again = true; return; }
  busy = true;
  try {
    do {
      again = false;
      const now = Date.now();
      if (signedWatches.peek().some((w) => w.status === "on" && w.until <= now)) await endOver(now);
      // Unreadable: better no reading than one of a site the person has ruled out.
      const never = await neverKept().catch(() => null);
      if (never) for (const { id } of signedWatches.peek()) {
        const w = signedWatches.peek().find((x) => x.id === id);
        if (!w) continue;
        try {
          const no = notSigned({ url: w.url }, { never, blocked: blockedByOrg });
          await forget(w, now, !!no);
          if (w.status !== "on") continue;
          const tab = no ? undefined : tabOf(w);
          if (!tab) continue;
          await look(w, tab);
          const latest = signedWatches.peek().find((x) => x.id === id), t = open(tab.id);
          if (latest?.status === "on" && t && shows(latest, t) && ready(t)) await refresh(latest, t);
        } catch { /* the next round looks again */ }
      }
      await tell().catch(() => {});
    } while (again);
  } finally { busy = false; }
}

/** Open the page: the tab that shows it, else a new one. */
export async function openSigned(w: SignedWatch): Promise<void> {
  const t = tabs.peek().tabs.find((x) => shows(w, x) && !x.snoozedUntil);
  if (t) await activate(t.id); else await openTab(w.url, { after: activeTab.peek()?.id, profile: w.profile ?? null });
}

/** Look now, every minute, and soon after a watched page has loaded or come to the front. Returns the stop. */
export function startReading(): () => void {
  let soon: ReturnType<typeof setTimeout> | undefined, was = "";
  const go = () => { void round(); };
  const timer = setInterval(go, EVERY_MS);
  const stops = [
    effect(() => { void visible.value; void cover.value; const id = activeTab.value?.id; if (id === undefined || frontSince(id) === undefined) front = null; }),
    effect(() => {
      const list = signedWatches.value, ps = pages.value, active = activeTab.value?.id;
      const now = list.filter((w) => w.status === "on").map((w) => `${w.id}.${w.rev}:${tabs.value.tabs.filter((t) => shows(w, t)).map((t) => `${t.id}.${ps[t.id]?.loadCompletion ?? 0}.${ps[t.id]?.loading ? 1 : 0}.${t.id === active && visible.value ? 1 : 0}`).join()}`).join(" ");
      if (now === was) return;
      was = now;
      clearTimeout(soon);
      soon = setTimeout(go, SETTLE_MS);
    }),
    effect(() => putStartUpdates("signed", signedWatches.value.filter((w) => w.news).map((w) => ({
      id: w.id, kind: "changed" as const, url: w.url, title: w.title || w.host, what: signedNews(w), at: w.news?.at ?? 0, open: () => openSigned(w), dismiss: () => seenSigned(w.id),
    })))),
  ];
  return () => { clearInterval(timer); clearTimeout(soon); for (const stop of stops) stop(); putStartUpdates("signed", []); };
}
