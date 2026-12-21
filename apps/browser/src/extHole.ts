// The extension-shaped hole (Labs, browse.html#extensions, v1 only): the live half. Which tab shows a store listing, what was read
// from it, and whether the hole is filled. The rules and the table are in core/extHole.ts; the dashed piece and its panel are
// ui/ExtHole.tsx. With the Labs switch (`labsExtHole`) off nothing is drawn, read or kept.
//
// The listing is read only when the person presses the piece, from the page the tab already shows (pages.ts `evalIn` runs a short
// script that returns a few meta tags); nothing is fetched and nothing is installed or run. What was read lives in memory for that
// tab while it shows that listing, and goes when the tab moves on, closes, or the switch goes off.
import { computed, effect, signal } from "@preact/signals";
import { listingOf, LISTING_READ_SCRIPT, matchListing, readListing, sameListing, stillLoading, type Listing, type ListingLink, type Match } from "./core/extHole";
import type { Tab } from "./core/types";
import { settings, tabs } from "./state";

/** The Browser app's own Labs switch (manifest setting `labsExtHole`, off by default). */
export const extHoleOn = computed(() => settings.value.labsExtHole === true);

type HoleTab = Pick<Tab, "id" | "url" | "title" | "agent" | "control">;

export interface HoleRead {
  /** The listing this reading is for; it counts only while the tab still shows it. */
  link: ListingLink;
  state: "reading" | "ready";
  listing?: Listing;
  match?: Match;
  /** "Use this" was pressed: the piece wears the offer's name instead of a dashed outline. */
  filled?: string;
  seq: number;
}

/** Per tab: what was read from the listing it shows. Memory only. */
export const holes = signal<Readonly<Record<string, HoleRead>>>({});
let seq = 0;

const driving = (t: Pick<Tab, "agent" | "control">) => !!t.agent && t.control !== "person";

/** The listing a tab shows, when the hole should be drawn for it: the switch is on, the address is a listing, and the Agent is not driving. */
export function holeLink(tab: HoleTab | null | undefined): ListingLink | null {
  if (!tab || !extHoleOn.value || driving(tab)) return null;
  return listingOf(tab.url);
}

/** What was read for a tab, while it still shows that listing. */
export function holeFor(tab: HoleTab | null | undefined): HoleRead | undefined {
  const link = holeLink(tab);
  const h = tab ? holes.value[tab.id] : undefined;
  return link && h && sameListing(h.link, link) ? h : undefined;
}

const put = (tabId: string, h: HoleRead | null) => {
  const next = { ...holes.peek() };
  if (h) next[tabId] = h; else delete next[tabId];
  holes.value = next;
};

/**
 * Read the listing in this tab's page, once per listing. `run` runs a script in the tab's page (pages.ts `evalIn`). A page that
 * will not run it, or answers for another address, leaves only the name from the title or the address; that is said plainly.
 * A page that answers while it is still arriving is asked again a few times (only while the panel waits), so a half-loaded
 * listing is never kept as the reading.
 */
export const READ_TRIES = 8;
export const READ_WAIT_MS = 250;
/** A lost renderer reply is treated like an unreadable listing, rather than an endless spinner. */
const READ_REPLY_MS = 2000;
function readWithin(reply: Promise<unknown>): Promise<unknown> {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(null), READ_REPLY_MS);
    reply.then(value => { clearTimeout(timer); resolve(value); }, () => { clearTimeout(timer); resolve(null); });
  });
}
export async function readHole(tab: HoleTab, run: (script: string) => Promise<unknown>, visit?: AbortSignal): Promise<HoleRead | undefined> {
  const link = holeLink(tab);
  if (!link || visit?.aborted) return undefined;
  const had = holeFor(tab);
  if (had) return had;
  const mine = ++seq;
  put(tab.id, { link, state: "reading", seq: mine });
  const retire = () => {
    const now = holes.peek()[tab.id];
    if (now?.state === "reading" && now.seq === mine) put(tab.id, null);
  };
  visit?.addEventListener("abort", retire, { once: true });
  try {
    // A dismissed panel or a retired tab read may not retry or replace a newer result.
    const stale = () => visit?.aborted || holes.peek()[tab.id]?.seq !== mine || !extHoleOn.peek();
    let raw: unknown = null;
    for (let i = 0; i < READ_TRIES; i++) {
      if (stale()) return undefined;
      try { raw = await readWithin(run(LISTING_READ_SCRIPT)); } catch { raw = null; }
      if (stale()) return undefined;
      if (!stillLoading(raw) || i === READ_TRIES - 1) break;
      await new Promise((r) => setTimeout(r, READ_WAIT_MS));
    }
    // The title the tab has now: the one it had when the piece was pressed may be the page before.
    const title = tabs.peek().tabs.find((t) => t.id === tab.id)?.title ?? tab.title;
    const listing = readListing(raw, link, title);
    const done: HoleRead = { link, state: "ready", listing, match: matchListing(listing), seq: mine };
    put(tab.id, done);
    return done;
  } finally {
    visit?.removeEventListener("abort", retire);
  }
}

/** "Use this" pressed: the piece wears `name`. */
export function fillHole(tabId: string, name: string): void {
  const h = holes.peek()[tabId];
  if (h) put(tabId, { ...h, filled: name });
}

/** "Take it out": the piece is a dashed hole again. */
export function emptyHole(tabId: string): void {
  const h = holes.peek()[tabId];
  if (h?.filled) { const { filled: _, ...rest } = h; put(tabId, rest); }
}

/** Forget readings for tabs that are gone or moved off their listing, and everything when the switch goes off. */
export function pruneHoles(): void {
  const cur = holes.peek();
  if (!Object.keys(cur).length) return;
  if (!extHoleOn.peek()) { holes.value = {}; return; }
  const byId = new Map(tabs.peek().tabs.map((t) => [t.id, t]));
  let changed = false;
  const next: Record<string, HoleRead> = {};
  for (const [id, h] of Object.entries(cur)) {
    const t = byId.get(id);
    if (t && sameListing(listingOf(t.url), h.link)) next[id] = h; else changed = true;
  }
  if (changed) holes.value = next;
}

let stop: (() => void) | null = null;
/** Keep the readings in step with the tabs and the switch. Idempotent; returns the stop. */
export function startExtHole(): () => void {
  stop ??= effect(() => { void tabs.value; void extHoleOn.value; pruneHoles(); });
  return () => { stop?.(); stop = null; };
}

/** Tests: forget everything. */
export function resetExtHoleForTests(): void { holes.value = {}; seq = 0; }
