// Gathered highlights (Labs): the Browser's highlights over `storage.kv`, and the Labs switch that shows them. The rules are in
// core/highlights.ts and the view in ui/Highlights.tsx. With the switches (`labsGathered`, and `labsTypeset` for margin notes) off nothing is drawn or added; what was
// kept stays, so turning the switch on again brings it back. A private tab never keeps a highlight.
import { computed, effect, signal } from "@preact/signals";
import {
  addHighlight, clearPage, colorForKey, highlightId, pageKey, readStore, recolor, removeHighlight, setNote,
  type Highlight, type HighlightColor, type HighlightPart, type HighlightStore, type PageSource,
} from "./core/highlights";
import { KV } from "./core/types";
import { mini } from "./mini";
import { settings } from "./state";

/** The Browser app's own Labs switch (manifest setting `labsGathered`, off by default). */
export const gatheredOn = computed(() => settings.value.labsGathered === true);

/**
 * The Browser app's own Labs switch for Typeset Reader (manifest setting `labsTypeset`, off by default). Its margin notes are
 * the thoughts beside highlights, so with it on, highlights can be made in Reader too, kept in the same store on this device.
 */
export const typesetOn = computed(() => settings.value.labsTypeset === true);

/** Every page's highlights, as this view last read or wrote them. */
export const highlightStore = signal<HighlightStore>({});

/** True once the kept highlights have been read (or failed to read), so "not there" can be told from "not loaded yet". */
export const highlightsLoaded = signal(false);

/** The part of `mini.kv` the store uses. */
export interface HighlightKv {
  get<T = unknown>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  compareExchange?(key: string, expected: unknown, replacement: unknown): Promise<boolean | undefined>;
}

let kvOverride: HighlightKv | null = null;
const kv = (): HighlightKv => kvOverride ?? (mini.kv as HighlightKv);

let loaded: Promise<void> | null = null;
let unwatch: (() => void) | null = null;
let latestHighlightRead = 0;
let latestReadBeforeSavedWrite = 0;
function readHighlightsIntoView(): Promise<void> {
  const read = ++latestHighlightRead;
  return kv().get<unknown>(KV.highlights).then((raw) => {
    // A slow snapshot cannot replace a more recent read or a confirmed write based on a later storage read.
    if (read === latestHighlightRead && read > latestReadBeforeSavedWrite) highlightStore.value = readStore(raw);
  }, () => {});
}
/**
 * Read the kept highlights once (again after `resetHighlightsForTests`). A store that will not read stays empty. From then on a
 * change made in another Browser view (another pane, a popped-out window) is read again, so every view shows the same marks.
 */
export function loadHighlights(): Promise<void> {
  loaded ??= readHighlightsIntoView().finally(() => { highlightsLoaded.value = true; });
  if (!unwatch && typeof mini.on === "function") {
    unwatch = mini.on("storage.changed", (event) => {
      const e = event as { appId?: string; workspace?: string; key?: string } | undefined;
      if (e?.key !== KV.highlights || e.appId !== mini.app?.id || e.workspace !== mini.context?.workspace) return;
      void readHighlightsIntoView();
    });
  }
  return loaded;
}

// One change at a time from this view; each starts from what is stored now, so two Browser views do not lose each other's marks.
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(run: () => Promise<T>): Promise<T> {
  const p = queue.then(run, run);
  queue = p.catch(() => {});
  return p;
}

/** Reload what is saved before retiring a conflicted editor, even if this view missed storage.changed. */
export function refreshHighlights(): Promise<boolean> {
  const workspace = mini.context?.workspace;
  const sameView = () => mini.context?.workspace === workspace;
  return enqueue(async () => {
    if (!sameView()) return false;
    const before = highlightStore.peek();
    const saved = readStore(await kv().get<unknown>(KV.highlights));
    if (!sameView()) return false;
    // A storage notification can update this view while the read is outstanding.
    if (highlightStore.peek() === before) highlightStore.value = saved;
    return true;
  });
}

function change(fn: (s: HighlightStore) => HighlightStore | null): Promise<boolean> {
  return enqueue(async () => {
    for (let attempt = 0; attempt < 4; attempt++) {
      const readBeforeWrite = latestHighlightRead;
      const raw = await kv().get<unknown>(KV.highlights);
      const next = fn(readStore(raw));
      if (!next) return false;
      const k = kv();
      if (k.compareExchange) {
        const swapped = await k.compareExchange(KV.highlights, raw, next);
        if (swapped === false) continue;
        if (swapped === undefined) await k.set(KV.highlights, next);
      } else await k.set(KV.highlights, next);
      latestReadBeforeSavedWrite = readBeforeWrite;
      highlightStore.value = next;
      return true;
    }
    throw new Error("Highlights kept changing while saving. Try again.");
  });
}

/**
 * Where a highlight is made: the Reader's article in a tab. `from` is the tab's Kin opener (the tab it was opened from), given
 * only when that is known, a web page and neither tab is private; the page keeps the first one it is marked with.
 */
export interface HighlightPage { url: string; title: string; private?: boolean; from?: PageSource }

const allowed = (page: HighlightPage) => (gatheredOn.peek() || typesetOn.peek()) && !page.private;

/** Keep a new highlight. Answers its id, or null when the switch is off, the tab is private or the page is full. */
export async function highlight(page: HighlightPage, parts: HighlightPart[], color: HighlightColor): Promise<string | null> {
  if (!allowed(page) || !parts.length) return null;
  const h: Highlight = { id: highlightId(), color, parts, at: Date.now() };
  return (await change((s) => addHighlight(s, page, h))) ? h.id : null;
}

export const setHighlightColor = (page: HighlightPage, id: string, color: HighlightColor): Promise<boolean> =>
  allowed(page) ? change((s) => recolor(s, page.url, id, color)) : Promise.resolve(false);

/** Resolve a keyboard choice against the saved highlight, after any earlier choices in this view. */
export async function recolorHighlightWithKey(page: HighlightPage, id: string, key: Parameters<typeof colorForKey>[1]): Promise<{ color: HighlightColor; changed: boolean } | null> {
  if (!allowed(page)) return null;
  let color: HighlightColor | null = null;
  const changed = await change((store) => {
    const at = pageKey(page.url);
    const current = at ? store[at]?.items.find((h) => h.id === id) : undefined;
    color = current ? colorForKey(current.color, key) : null;
    return color && current && color !== current.color ? recolor(store, page.url, id, color) : null;
  });
  return color ? { color, changed } : null;
}

export const forgetHighlight = (page: HighlightPage, id: string): Promise<boolean> =>
  allowed(page) ? change((s) => removeHighlight(s, page.url, id)) : Promise.resolve(false);

export const forgetPageHighlights = (page: HighlightPage, reviewedIds: readonly string[]): Promise<boolean> =>
  allowed(page) ? change((s) => {
    const key = pageKey(page.url);
    const items = key ? s[key]?.items : undefined;
    if (!items || items.length !== reviewedIds.length || items.some((item, i) => item.id !== reviewedIds[i])) return null;
    return clearPage(s, page.url);
  }) : Promise.resolve(false);

export class HighlightNoteConflict extends Error {}

/** Compare against what the editor opened, including after each storage retry. */
export const setHighlightNote = (page: HighlightPage, id: string, note: string, original: string | undefined): Promise<boolean> =>
  allowed(page) ? change((s) => {
    const key = pageKey(page.url);
    const current = key ? s[key]?.items.find((h) => h.id === id) : undefined;
    if (!current || current.note !== original) throw new HighlightNoteConflict();
    return setNote(s, page.url, id, note);
  }) : Promise.resolve(false);

/**
 * A highlight to show once its page is open in Reader: set when a passage kept on another page is opened from the rail (the
 * Browser opens that page, then Reader, and Reader scrolls to the passage and lets it glow). Kept for two minutes at most.
 */
export const pendingJump = signal<{ key: string; id: string; at: number } | null>(null);
export const JUMP_WAIT_MS = 120_000;

export function requestJump(url: string, id: string, now = Date.now()): boolean {
  const key = pageKey(url);
  pendingJump.value = key ? { key, id, at: now } : null;
  return !!key;
}

/** The highlight waiting to be shown on the page at `url`, if one is and it has not waited too long. */
export function jumpFor(url: string, now = Date.now()) {
  const j = pendingJump.value;
  return j && j.key === pageKey(url) && now - j.at <= JUMP_WAIT_MS ? j : null;
}

/**
 * A passage kept on a page is being opened in Reader: from the Reader rail (another page), or by a press on its mark on the
 * live page. The tab shows that page; once it has loaded, Reader opens on it, and Reader itself scrolls to the passage
 * (`pendingJump`). Dropped when the person moves to another tab, Reader could not open, or after two minutes (ui/Main.tsx).
 */
export const readerJump = signal<{ tabId: string; url: string; started: boolean; at: number } | null>(null);
export const READER_JUMP_MS = 120_000;

let gatheredJumpVisit = {};
let watchingGatheredJump = false;

/** An observed Off retires navigation follow-ups, not saved highlights or Reader itself. */
export function captureGatheredJumpVisit(): object | null {
  if (!watchingGatheredJump) {
    watchingGatheredJump = true;
    effect(() => {
      if (gatheredOn.value) return;
      gatheredJumpVisit = {};
      pendingJump.value = null;
      readerJump.value = null;
    });
  }
  return gatheredOn.peek() ? gatheredJumpVisit : null;
}

export function isGatheredJumpVisit(visit: object | null): boolean {
  return gatheredOn.peek() && visit === gatheredJumpVisit;
}

/** Tests: start again, optionally over another kv. */
export function resetHighlightsForTests(next?: HighlightKv): void {
  kvOverride = next ?? null;
  latestHighlightRead++;
  gatheredJumpVisit = {};
  latestReadBeforeSavedWrite = latestHighlightRead;
  loaded = null;
  unwatch?.();
  unwatch = null;
  queue = Promise.resolve();
  highlightStore.value = {};
  highlightsLoaded.value = false;
  pendingJump.value = null;
  readerJump.value = null;
}
