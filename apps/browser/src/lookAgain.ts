// Look again (Labs, browse.html#look-again), first step: when to read a page's text and keep it. The store and its rules are in
// core/lookAgain.ts. With the Labs switch (`labsLookAgain`) off nothing is read, kept or shown, and turning it off forgets what
// was kept (also at start-up, so a switch turned off while Mini was closed forgets too).
import { computed, effect } from "@preact/signals";
import { MIN_WORDS, createSnapshotStore, looksSignedIn, mayKeep, normalisePageUrl, type SnapshotKv, type SnapshotStore } from "./core/lookAgain";
import { READER_FETCH_SCRIPT, extractFromHtml } from "./core/reader";
import type { Tab } from "./core/types";
import { mini } from "./mini";
import { ready, settings, tabs } from "./state";

/** The Browser app's own Labs switch (manifest setting `labsLookAgain`, off by default). */
export const lookAgainOn = computed(() => settings.value.labsLookAgain === true);

let store: SnapshotStore | null = null;
/** The snapshot store over the Browser's storage.kv. */
export function snapshots(): SnapshotStore {
  store ??= createSnapshotStore({ kv: mini.kv as SnapshotKv, enabled: () => lookAgainOn.peek() });
  return store;
}
/** Tests: start again with another kv. */
export function resetSnapshotsForTests(kv?: SnapshotKv) {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  store = kv ? createSnapshotStore({ kv, enabled: () => lookAgainOn.peek() }) : null;
}

/** How long after a page loads its text is read: late scripts fill many pages in after `loaded`. */
export const READ_DELAY_MS = 2500;
const timers = new Map<string, ReturnType<typeof setTimeout>>();

type Evaluate = (script: string) => Promise<{ url?: string; html?: string } | null | undefined>;

/**
 * A page finished loading in a tab (pages.ts afterLoad): read its text a moment later, if the switch is on, the tab is not private
 * or the agent's, and it still shows the same address then. Errors are dropped: a page that will not give up its text is not kept.
 */
export function noteLoaded(tabId: string, evaluate: Evaluate, delay = READ_DELAY_MS): void {
  clearTimeout(timers.get(tabId));
  timers.delete(tabId);
  const tab = tabs.peek().tabs.find((t) => t.id === tabId);
  if (!tab || !mayKeep(tab, lookAgainOn.peek())) return;
  const url = normalisePageUrl(tab.url);
  if (!url) return;
  timers.set(tabId, setTimeout(() => {
    timers.delete(tabId);
    void readAndKeep(tabId, url, evaluate).catch(() => {});
  }, delay));
}

/** The tab went (closed, slept): a pending read goes with it. */
export function forgetTabRead(tabId: string): void {
  clearTimeout(timers.get(tabId));
  timers.delete(tabId);
}

const current = (tabId: string): Tab | undefined => tabs.peek().tabs.find((t) => t.id === tabId);

export async function readAndKeep(tabId: string, url: string, evaluate: Evaluate): Promise<boolean> {
  const before = current(tabId);
  if (!before || !mayKeep(before, lookAgainOn.peek()) || normalisePageUrl(before.url) !== url) return false;
  const r = await evaluate(READER_FETCH_SCRIPT);
  const tab = current(tabId);
  // The page moved on, the tab went or the switch went off while the page was read: keep nothing.
  if (!r?.html || !tab || !mayKeep(tab, lookAgainOn.peek()) || normalisePageUrl(r.url ?? "") !== url || normalisePageUrl(tab.url) !== url) return false;
  if (looksSignedIn(url, r.html)) return false;
  const article = extractFromHtml(r.html);
  if (article.words < MIN_WORDS) return false;
  return snapshots().record({ url, profile: tab.profile, text: article.text });
}

/**
 * Forget on switch-off: when this view sees the switch go from on to off, and once at start-up when it is off (a switch turned off
 * while Mini was closed). Returns the effect's stop.
 */
export function startLookAgain(): () => void {
  let last: boolean | null = null;
  return effect(() => {
    if (!ready.value) return;
    const on = lookAgainOn.value;
    const was = last;
    last = on;
    if (on) return;
    for (const id of [...timers.keys()]) forgetTabRead(id);
    if (was === null || was) void snapshots().forgetAll().catch(() => {});
  });
}
