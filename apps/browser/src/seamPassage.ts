// Living seams (labs, core setting `labs.seams`; design hub shell.html#living-seams, "click the seam, see what moved"), the
// Browser's passage as a place to go back to. A quote or a send made from text selected in a web page (the Lasso card's
// "Quote into Notes on the right", its sends) already led back to the tab (`{ tabId, seam: true }`, seams.ts) but not to
// the words: for the people the hub names, researchers who move passages from a page into a document all day, "where on
// that long page was this?" was still theirs to find again.
//
// Now each selection the Browser's Lasso reports from a page's own text (never a private or Agent tab, a field, or a frame
// inside the page) is kept here under a session id, with the few words before it and the scroll offset, the same spot Pins
// as places keep (core/place.ts). Only the id rides on the report's place (`{ tabId, passage, seam: true }`, ids only), so
// only the id reaches the shell and its log. The words stay in this Browser view's memory: never stored, never sent, the
// latest 64, gone on a reload. When the person presses the seam ledger's "Go to where it came from", the shell hands that
// place back to this pane alone; the Browser shows the tab as before and then finds the passage, selects it and lights its
// paragraph for a moment, or says why it could not.
import { readRestore, readSpot, restoreSpotScript, samePlace, type Spot } from "./core/place";
import type { PassageSpot } from "./lasso";

/** How many passages one Browser view keeps; the oldest goes first. */
export const PASSAGE_KEEP = 64;
/** Tries after the tab is shown (ms after the hand-off), while its page may still be loading or drawing its text. */
export const PASSAGE_TRIES_MS: readonly number[] = [150, 900, 2400];

export interface Passage { id: string; tabId: string; url: string; spot: Spot }

export interface SeamPassages {
  /** Keep the passage selected in a tab's page; answers its id (the same one for the same passage again), or null when there is nothing to keep. */
  keep(tabId: string, url: string, text: string, at: PassageSpot): string | null;
  get(id: string): Passage | undefined;
  clear(): void;
}

export function createSeamPassages(now: () => number = Date.now, uid?: () => string): SeamPassages {
  // A prefix made at load, so an id from before a reload never names a passage kept after it.
  const load = `${now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
  let seq = 0;
  const nextId = uid ?? (() => `bp${load}x${(++seq).toString(36)}`);
  const kept: Passage[] = [];
  return {
    keep(tabId, url, text, at) {
      if (!tabId || !url) return null;
      const spot = readSpot({ x: at.x, y: at.y, sel: text, ...(at.pre ? { pre: at.pre } : {}) }, now());
      if (!spot?.sel) return null;
      const last = kept[kept.length - 1];
      if (last && last.tabId === tabId && last.url === url && last.spot.sel === spot.sel && last.spot.pre === spot.pre) return last.id;
      const id = nextId();
      kept.push({ id, tabId, url, spot });
      if (kept.length > PASSAGE_KEEP) kept.splice(0, kept.length - PASSAGE_KEEP);
      return id;
    },
    get: (id) => kept.find((p) => p.id === id),
    clear() { kept.length = 0; },
  };
}

/** This Browser view's passages. */
export const seamPassages = createSeamPassages();

// ---------------------------------------------------------------- the place a report carries

let reporting: { tabId: string; passage: string } | null = null;

/** The passage of the selection being reported right now, if any (seams.ts `tabPlace` reads it). */
export const reportingPassage = (): { tabId: string; passage: string } | null => reporting;

/** Run `report` (the SDK's `reportSelection`, which reads the place at once) with `passage` as the selection's passage in `tabId`. */
export function withPassage(tabId: string | undefined, passage: string | null, report: () => void): void {
  reporting = tabId && passage ? { tabId, passage } : null;
  try { report(); } finally { reporting = null; }
}

// ---------------------------------------------------------------- going back to it

export interface PassageBackDeps {
  passages: Pick<SeamPassages, "get">;
  /** The tab now, from this view's tab list. */
  tab(id: string): { id: string; url: string } | undefined;
  /** Runs a script in that tab's page (pages.ts `evalIn`); throws when the page is not there yet. */
  run(tabId: string, script: string): Promise<unknown>;
  toast(text: string): void;
  wait(ms: number): Promise<void>;
  tries?: readonly number[];
}

export type PassageBack = "found" | "moved" | "unknown" | "other-page" | "unread" | "none";

/** A seam's hand-back that names a passage: `{ seam: true, tabId, passage }`, or null for any other params. */
export function passageParams(params: unknown): { tabId: string; passage: string } | null {
  const p = params as { seam?: unknown; tabId?: unknown; passage?: unknown } | null | undefined;
  return p && typeof p === "object" && p.seam === true && typeof p.tabId === "string" && typeof p.passage === "string" && p.passage ? { tabId: p.tabId, passage: p.passage } : null;
}

/**
 * After the tab a seam handed back is shown, find the passage in its page: select it and light its paragraph, or say why
 * not. Runs only from that hand-back, which only the person's press sends. Changes nothing in the page but the selection and
 * the scroll, and the light, which goes by itself. "none" when the params name no passage or the tab is gone (already said).
 */
export async function goToPassage(params: unknown, deps: PassageBackDeps): Promise<PassageBack> {
  const want = passageParams(params);
  if (!want) return "none";
  const kept = deps.passages.get(want.passage);
  if (!kept || kept.tabId !== want.tabId) {
    deps.toast("The Browser no longer knows that passage, so it showed the tab.");
    return "unknown";
  }
  const tries = deps.tries ?? PASSAGE_TRIES_MS;
  let waited = 0;
  let read = false;
  for (let i = 0; i < tries.length; i++) {
    const at = tries[i] ?? 0;
    if (at > waited) { await deps.wait(at - waited); waited = at; }
    const tab = deps.tab(want.tabId);
    if (!tab) return "none";
    if (!samePlace(tab.url, kept.url)) {
      deps.toast("That tab shows another page now, so the Browser could not go back to the passage.");
      return "other-page";
    }
    const last = i === tries.length - 1;
    let raw: unknown;
    try { raw = await deps.run(want.tabId, restoreSpotScript(kept.spot, last, true)); } catch { continue; }
    const r = readRestore(raw);
    if (!r) continue;
    read = true;
    if (!r.moved) return "found";
    if (last) {
      deps.toast("That passage is not on the page any more, so the Browser showed where it was.");
      return "moved";
    }
  }
  if (read) {
    deps.toast("That passage is not on the page any more, so the Browser showed the tab.");
    return "moved";
  }
  deps.toast("The page has not loaded yet, so the Browser showed the tab without the passage.");
  return "unread";
}
