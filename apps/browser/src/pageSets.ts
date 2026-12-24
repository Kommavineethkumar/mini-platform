// Sets of pages that open by themselves, as they run: loading them before the person sits down, saying that a set is ready, and what
// the dialog (ui/PageSetDialog.tsx) does. The rules are in core/pageSets.ts; the time is the snooze's (snoozeRuns.ts, the worker).
//
// Loading. A page of a set must be the person's own page, with their sign-in, waiting in its tab. So it is not a page watch's load,
// which happens in a store of its own and is closed once it was read (docs/design/page-watch.md): it is the tab's ordinary page, made
// early. One at a time, at most 30 seconds each, and only into places the page budget has free, so no page the person has open is put
// to sleep for it. What does not fit, or does not answer, loads when its tab is opened. With no Browser view open at the time the
// tabs wait unloaded, and load as soon as one is.
import { batch, effect, signal, untracked } from "@preact/signals";
import { inTurn, resetTurn } from "./aheadTabs";
import { BACKGROUND_LIMITS } from "./core/backgroundLimits";
import { nextSaid, readyWords, setLoads, setName, setTabs, setTimeSaid, setsWaiting, type SetLoad } from "./core/pageSets";
import type { PageSet } from "./core/types";
import { createLinkNotice } from "./linkNotice";
import { mini } from "./mini";
import { freePageSlots, loadUnseen, mode, pages } from "./pages";
import { waitFor } from "./sitesWait";
import { ensureWakeSchedule } from "./snoozeRuns";
import { putStartUpdates } from "./startUpdates";
import { activeTab, dispatch, noteSnoozed, noteVisit, ready, tabs } from "./state";
import { activate } from "./tabActions";
import { markSeen, unseen } from "./unseen";

export const SET_LOAD_MS = BACKGROUND_LIMITS.loadMs;

const find = (id: string) => (tabs.peek().sets ?? []).find((x) => x.id === id);

// ---------------------------------------------------------------- loading

/** What was tried already, so that a page that does not answer is asked twice at most: before the time, and at it. */
const tried = new Set<string>();
let loading = false;
/** No place was free, or the computer was busy (it is, just after waking): asked again this much later. */
export const SET_WAIT_MS = 15_000;
let waiting: ReturnType<typeof setTimeout> | undefined;

const nextLoad = (): SetLoad | undefined => {
  if (mode.peek() === "iframe") return undefined;
  const s = tabs.peek(), ps = pages.peek();
  return setLoads(s, Date.now()).find((l) => {
    if (tried.has(l.key) || waitFor(s.tabs.find((t) => t.id === l.tabId))) return false;
    // Loaded a few minutes ago, before the time: it is there.
    return l.again || !ps[l.tabId]?.wvId;
  });
};

async function loadSets(): Promise<void> {
  if (loading) return;
  loading = true;
  clearTimeout(waiting);
  try {
    for (let l = nextLoad(); l && (pages.peek()[l.tabId]?.wvId || freePageSlots() > 0); l = nextLoad()) {
      tried.add(l.key);
      const { tabId, url, again } = l;
      await inTurn(() => loadUnseen(tabId, url, again, SET_LOAD_MS)).catch(() => "failed");
    }
  } finally { loading = false; }
  if (nextLoad()) waiting = setTimeout(() => void loadSets(), SET_WAIT_MS);
}

/** The openings the person cleared from the new tab page. */
const cleared = signal<ReadonlySet<string>>(new Set());
const newsKey = (set: PageSet) => `${set.id}:${set.opened?.at}`;

/** Load what is due whenever the sets or the tabs change, and note the visit once the person opens a page that loaded unseen. */
export function startPageSets(): () => void {
  const offLoads = effect(() => {
    if (!ready.value || !tabs.value.sets) return;
    void activeTab.value;
    untracked(() => { if (nextLoad()) void loadSets(); });
  });
  const offSeen = effect(() => {
    const t = activeTab.value;
    untracked(() => {
      if (t && unseen.peek().has(t.id)) batch(() => { markSeen(t.id); if (pages.peek()[t.id]?.wvId) noteVisit(t, t.url, t.title); });
      for (const id of unseen.peek()) if (!tabs.peek().tabs.some((x) => x.id === id)) markSeen(id);
    });
  });
  // The clock may have been let go while there was no set, or its entry lost: renewing it is one small write.
  let had = false;
  const offClock = effect(() => { const has = ready.value && !!tabs.value.sets; if (has && !had) void ensureWakeSchedule(); had = has; });
  // On the new tab page until one of its pages is opened, so it waits there for a person who was away when the notice came.
  const offNews = effect(() => {
    const s = tabs.value, gone = cleared.value;
    const rows = !ready.value ? [] : setsWaiting(s).filter((set) => !gone.has(newsKey(set))).map((set) => {
      const n = setTabs(s, set).length;
      return {
        id: set.id, kind: "back" as const, url: set.pages[0]?.url ?? "", title: setName(set), what: n === 1 ? "1 page is ready" : `${n} pages are ready`, at: set.opened?.at ?? 0,
        open: () => showSet(set.id), dismiss: () => { cleared.value = new Set([...cleared.peek(), newsKey(set)]); },
      };
    });
    untracked(() => putStartUpdates("pageSets", rows));
  });
  return () => { resetTurn(); offLoads(); offSeen(); offClock(); offNews(); clearTimeout(waiting); tried.clear(); };
}

// ---------------------------------------------------------------- what is said and done

let notice: ReturnType<typeof createLinkNotice> | undefined;
const say = (text: string, label?: string, run?: () => void) => {
  notice ??= createLinkNotice({ toast: (t, action) => mini.ui.toast(t, action), on: (fn) => mini.on("command", fn) });
  notice.say(text, label && run ? { label, run } : undefined);
};

/** Go to the first page of a set that nobody has looked at. */
export async function showSet(id: string): Promise<void> {
  const set = find(id), open = set ? setTabs(tabs.peek(), set) : [];
  const first = open.find((t) => t.lastActive <= (set?.opened?.at ?? 0)) ?? open[0];
  if (first) await activate(first.id);
  else mini.ui.toast("Those pages are not open any more.");
}

/** One notice for the sets that opened together. It opens nothing by itself: the person goes on with what they are doing. */
export function saySetsReady(sets: readonly PageSet[]): void {
  const [first] = sets;
  if (first) say(readyWords(sets), "Show them", () => { void showSet(first.id).catch(() => mini.ui.toastError("Couldn’t open that page. Try again.")); });
}

/** Keep a set, in place of the one it was (`was`), and say when it opens. Its open tabs stay as they are. False when there is no room for one more. */
export async function savePageSet(set: PageSet, was?: PageSet): Promise<boolean> {
  // Tabs that were made ready for the time it had go with that time.
  await dispatch(...(was?.ready ? [{ type: "dropSet" as const, id: was.id }] : []), { type: "saveSet", set });
  if (!find(set.id)) return false;
  void ensureWakeSchedule();
  noteSnoozed();
  say(`${setName(set).slice(0, 40)} opens ${setTimeSaid(set.when)}. Next: ${nextSaid(set, Date.now())}`);
  return true;
}

/** Leave out the next time. */
export async function skipPageSet(set: PageSet): Promise<void> {
  const was = nextSaid(set, Date.now());
  await dispatch({ type: "skipSet", id: set.id, day: set.day, now: Date.now() });
  const now = find(set.id);
  if (now) say(`${setName(now).slice(0, 40)} skips ${was}. Next: ${nextSaid(now, Date.now())}`, "Undo skip", () => { void dispatch({ type: "saveSet", set }).catch(() => mini.ui.toastError("Couldn’t undo that just now.")); });
}

/** The set stops opening by itself. Its open tabs stay. */
export async function stopPageSet(set: PageSet): Promise<void> {
  await dispatch({ type: "dropSet", id: set.id });
  say(`${setName(set).slice(0, 40)} no longer opens by itself`, "Undo stop", () => {
    const { ready: _, ...rest } = set;
    void dispatch({ type: "saveSet", set: rest }).then(ensureWakeSchedule).catch(() => mini.ui.toastError("Couldn’t undo that just now."));
  });
}

/** Open a set now, on the person's press: its first page comes to the front. */
export async function openPageSetNow(id: string): Promise<void> {
  await dispatch({ type: "openSet", id, now: Date.now() });
  await showSet(id);
}

