// Which Browser view holds each tab's page. Two views (a pane and a window, two panes) share the tab list through
// storage.kv, but a page can be placed only once: the view that claimed it keeps it, the other shows a "open
// elsewhere" card until the person moves it. Pure functions over the kv value; the heartbeat lives in pages.ts.
import type { TabMuteStatus } from "./sidebar";

/**
 * `epoch`: the tab owner record's epoch (handoffClaim.ts) this entry stands for: the take's transaction epoch while it
 * moves, the committed epoch once it holds. A take never overwrites another view's entry with a higher epoch (that
 * view's take or commit is newer), and the holder the record names repairs an entry that disagrees with it.
 */
export interface Owner { instance: string; at: number; wvId?: string; engine?: string; adapter?: "native" | "offscreen"; loading?: boolean; /** Why the page did not open, so the view that binds it next says so over the engine's own error page. */ failed?: string; audible?: boolean; sharing?: boolean;
  /** The holder's unsettled mute request for the page (only the holder knows it): other views show it, not their own guess. */
  mute?: TabMuteStatus;
  /** Labs, Ask from where it asked: the holder's sentence for a permission card waiting for the person (core/askPulse.ts). */
  asking?: string;
  /** The icon the page shows now, when it changed it while open (tabIcons.ts): a small data URL, so every view draws the same row. */
  icon?: string;
  transferring?: boolean; epoch?: number }

/** May a write backed by record epoch `gen` replace `tabId`'s entry for `instance`? (Its own, unstamped, or older.) */
export const supersedes = (o: Owners, tabId: string, instance: string, gen: number | undefined): boolean => {
  const e = o[tabId];
  return !e || e.instance === instance || e.epoch === undefined || (gen !== undefined && gen > e.epoch);
};
export type Owners = Record<string, Owner>;
/** A holder that has not refreshed for this long is presumed gone (closed, crashed). */
export const OWNER_TTL = 8000;

const live = (o: Owners, tabId: string, now: number) => {
  const e = o[tabId];
  return e && now - e.at < OWNER_TTL ? e : undefined;
};

/** Instance that holds the tab's page right now, if any. */
export const ownerOf = (o: Owners, tabId: string, now: number): string | null => live(o, tabId, now)?.instance ?? null;

/** True when this instance may place the tab's page (nobody else holds it). */
export const canPlace = (o: Owners, tabId: string, instance: string, now: number): boolean => {
  const e = live(o, tabId, now);
  return !e || e.instance === instance;
};

export const claim = (o: Owners, tabId: string, instance: string, now: number): Owners => ({ ...o, [tabId]: { ...o[tabId], instance, at: now } });

/** Refresh every tab this instance holds; forget stale holders and tabs that no longer exist. */
export function heartbeat(o: Owners, held: string[], instance: string, now: number, existing?: ReadonlySet<string>): Owners {
  const next: Owners = {};
  for (const [id, e] of Object.entries(o)) {
    if (existing && !existing.has(id)) continue;
    if (e.instance === instance) continue; // re-added below if still held
    if (now - e.at < OWNER_TTL) next[id] = e;
  }
  for (const id of held) {
    if (existing && !existing.has(id)) continue; // local page teardown can outlast its tab
    // someone else claimed it since: leave their claim, the caller sees `lost`
    const other = next[id];
    if (!other) next[id] = { ...o[id], instance, at: now };
  }
  return next;
}

/** Tabs this instance thought it held but another instance now holds. */
export const lostTabs = (o: Owners, held: string[], instance: string, now: number): string[] =>
  held.filter((id) => { const e = live(o, id, now); return !!e && e.instance !== instance; });

export const release = (o: Owners, tabId: string, instance: string): Owners => {
  if (o[tabId]?.instance !== instance) return o;
  const { [tabId]: _g, ...rest } = o;
  return rest;
};
