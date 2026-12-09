// Look again (Labs, browse.html#look-again): when to read a page's text and keep it (first step), and the change chip and its
// diff panel (second step, ui/LookAgain.tsx). The store, the baseline rule and the noise filter are in core/lookAgain.ts. With
// the Labs switch (`labsLookAgain`) off nothing is read, kept or shown, and turning it off forgets what was kept (also at
// start-up, so a switch turned off while Mini was closed forgets too).
//
// The chip: once a page's text is read and kept, if it holds changes the person has not seen (pendingChanges), the tab gets a
// change note and the address bar shows "Changed since Tue: …". Opening the diff panel is what counts as seeing the changes: the
// baseline moves forward then, never on a reload or on time spent on the page, so the chip comes back on every visit until the
// person has looked. The note stays on the tab for the rest of the visit, so the panel can be opened again.
import { computed, effect, signal } from "@preact/signals";
import { MIN_WORDS, createSnapshotStore, looksSignedIn, mayKeep, normalisePageUrl, pendingChanges, type DiffEntry, type SnapshotKv, type SnapshotStore } from "./core/lookAgain";
import { READER_FETCH_SCRIPT, extractFromHtml } from "./core/reader";
import type { Tab } from "./core/types";
import { mini } from "./mini";
import { ready, settings, tabs } from "./state";

/** The Browser app's own Labs switch (manifest setting `labsLookAgain`, off by default). */
export const lookAgainOn = computed(() => settings.value.labsLookAgain === true);

let store: SnapshotStore | null = null;
/** The snapshot store over the Browser's storage.kv. */
export function snapshots(): SnapshotStore {
  store ??= withNotes(createSnapshotStore({ kv: mini.kv as SnapshotKv, enabled: () => lookAgainOn.peek() }));
  return store;
}

/** Forgetting a page, or everything, also takes its change chips away. */
function withNotes(s: SnapshotStore): SnapshotStore {
  return {
    ...s,
    async forgetPage(url, profile) {
      await s.forgetPage(url, profile);
      const u = normalisePageUrl(url);
      for (const [id, n] of Object.entries(changeNotes.peek())) if (n.url === u && (n.profile ?? "") === (profile ?? "")) dropNote(id);
    },
    async forgetAll() {
      await s.forgetAll();
      changeNotes.value = {};
      changePanel.value = null;
    },
  };
}
/** Tests: start again with another kv (and, optionally, a clock). */
export function resetSnapshotsForTests(kv?: SnapshotKv, now?: () => number) {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  changeNotes.value = {};
  changePanel.value = null;
  store = kv ? withNotes(createSnapshotStore({ kv, enabled: () => lookAgainOn.peek(), now })) : null;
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
  entries: DiffEntry[];
  /** The panel was opened: the baseline has moved forward. */
  seen: boolean;
}
/** Change notes by tab id. Empty with the switch off. */
export const changeNotes = signal<Record<string, ChangeNote>>({});
/** The tab whose diff panel is open, if any. */
export const changePanel = signal<string | null>(null);

function dropNote(tabId: string) {
  if (changePanel.peek() === tabId) changePanel.value = null;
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

/** Open a tab's diff panel; this is what moves the baseline forward (the person has now seen the changes). */
export function openChanges(tabId: string): void {
  const n = changeNotes.peek()[tabId];
  if (!n || !lookAgainOn.peek()) return;
  changePanel.value = tabId;
  if (n.seen) return;
  changeNotes.value = { ...changeNotes.peek(), [tabId]: { ...n, seen: true } };
  void snapshots().acknowledge(n.url, n.profile, n.at).catch(() => {});
}

export function closeChanges(): void {
  changePanel.value = null;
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
  dropNote(tabId);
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
  dropNote(tabId);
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
  const kept = await snapshots().record({ url, profile: tab.profile, text: article.text });
  if (kept) await noteChanges(tabId, url, tab.profile);
  return kept;
}

/** After a reading is kept: give the tab a change note when its page holds changes the person has not seen. */
async function noteChanges(tabId: string, url: string, profile: string | undefined): Promise<void> {
  const c = pendingChanges(await snapshots().read(url, profile));
  const tab = current(tabId);
  if (!c || !tab || !lookAgainOn.peek() || normalisePageUrl(tab.url) !== url || (tab.profile ?? "") !== (profile ?? "")) return;
  const note: ChangeNote = { url, ...(profile ? { profile } : {}), since: c.since, at: c.at, added: c.added, removed: c.removed, entries: c.entries, seen: false };
  changeNotes.value = { ...changeNotes.peek(), [tabId]: note };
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
    changeNotes.value = {};
    changePanel.value = null;
    if (was === null || was) void snapshots().forgetAll().catch(() => {});
  });
}
