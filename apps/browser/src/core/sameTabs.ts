// Tabs on the same page ("Close duplicate tabs", tab menu): which tabs could be closed because another tab already shows the page.
// Pure: no DOM, no storage, no host calls. It only returns tab ids; closing and Undo belong to the caller (as for unpinnedToClose).
import { CLOSED_CAP } from "./closed";
import { normalisePageUrl } from "./lookAgain";
import { keepsTime } from "./snooze";
import type { Tab } from "./types";

/** The tabs to close (oldest first, at most CLOSED_CAP, the size of the closed-tabs ring) and how many more twins did not fit. */
export interface DuplicatePick { ids: string[]; left: number }

/** A fragment that names a page of a hash-routed web app (`#/inbox`, `#!/inbox`); a plain `#section` is only a place in the page. */
const routing = (url: string): string => {
  const at = url.indexOf("#");
  const hash = at < 0 ? "" : url.slice(at);
  return hash.startsWith("#/") || hash.startsWith("#!") ? hash : "";
};

/** What makes two tabs the same page, or null when the tab can never be a twin: private, agent, peek, snoozed, blank, internal, not a web page, or a copy made on purpose (`forkedFrom`). */
function pageKey(t: Tab): string | null {
  if (t.private || t.agent || t.peek || keepsTime(t) || t.forkedFrom) return null;
  const raw: unknown = t.url;
  if (typeof raw !== "string") return null;
  const page = normalisePageUrl(raw);
  if (page === null) return null;
  // The same page kept under two group IDs serves two separate workstreams.
  return `${t.profile ?? ""}\n${t.engine ?? ""}\n${t.group ?? ""}\n${page}${routing(raw.trim())}`;
}

const used = (t: Tab): number => (Number.isFinite(t.lastActive) ? t.lastActive : 0);

/** The tabs of one page to close. Kept: the tab in front, pinned tabs, deliberately renamed tabs and the tabs a copy was made from; if none of those, the most recently used. */
function extras(group: readonly Tab[], activeId: string | null, sources: ReadonlySet<string>): Tab[] {
  if (group.length < 2) return [];
  const kept = group.filter((t) => t.id === activeId || t.pinned || (typeof t.name === "string" && t.name.trim() !== "") || sources.has(t.id));
  if (kept.length) return group.filter((t) => !kept.includes(t));
  let newest = group[0];
  for (const t of group) if (used(t) > used(newest)) newest = t;
  return group.filter((t) => t !== newest);
}

/** Candidate tabs grouped by page, in strip order. `eligible` runs first, so a tab the caller cannot close is neither a twin nor the one kept; the tab in front is grouped regardless, so it can still be the one kept. */
function groups(tabs: readonly Tab[], activeId: string | null, eligible?: (t: Tab) => boolean): Tab[][] {
  const byPage = new Map<string, Tab[]>();
  for (const t of tabs) {
    const key = pageKey(t);
    if (key === null || (t.id !== activeId && eligible && !eligible(t))) continue;
    const group = byPage.get(key);
    if (group) group.push(t);
    else byPage.set(key, [t]);
  }
  return [...byPage.values()];
}

/** The tabs that `forkedFrom` names, over the whole list, so a copy keeps its source open. */
const forkSources = (tabs: readonly Tab[]): Set<string> => {
  const out = new Set<string>();
  for (const t of tabs) if (typeof t.forkedFrom === "string") out.add(t.forkedFrom);
  return out;
};

const activeIsPrivate = (tabs: readonly Tab[], activeId: string | null): boolean => !!activeId && tabs.some((t) => t.id === activeId && t.private);

/** Tabs to close so each page stays open in its group (or outside groups), oldest first. Nothing while a private tab is in front (as "Close unpinned tabs"). */
export function duplicatesToClose(tabs: readonly Tab[], activeId: string | null, eligible?: (t: Tab) => boolean): DuplicatePick {
  if (activeIsPrivate(tabs, activeId)) return { ids: [], left: 0 };
  const sources = forkSources(tabs);
  const order = new Map(tabs.map((t, i) => [t, i]));
  const picked = groups(tabs, activeId, eligible).flatMap((g) => extras(g, activeId, sources));
  picked.sort((a, b) => used(a) - used(b) || (order.get(a) ?? 0) - (order.get(b) ?? 0));
  return { ids: picked.slice(0, CLOSED_CAP).map((t) => t.id), left: Math.max(0, picked.length - CLOSED_CAP) };
}

/**
 * For the agent's tab list: each tab "Close duplicate tabs" would close, mapped to the id of a twin that stays open (the first
 * kept one in strip order). Only ids go out, so the agent can find duplicates without ever seeing an address. A private tab in
 * front counts as no tab in front, so it changes nothing here and says nothing about itself.
 */
export function duplicateOf(tabs: readonly Tab[], activeId: string | null): Map<string, string> {
  const front = activeIsPrivate(tabs, activeId) ? null : activeId;
  const sources = forkSources(tabs);
  const out = new Map<string, string>();
  for (const g of groups(tabs, front)) {
    const close = extras(g, front, sources);
    const keep = g.find((t) => !close.includes(t));
    if (keep) for (const t of close) out.set(t.id, keep.id);
  }
  return out;
}

/** Whether `duplicatesToClose` would return something, without building the sorted list (for the menu). */
export function canCloseDuplicates(tabs: readonly Tab[], activeId: string | null, eligible?: (t: Tab) => boolean): boolean {
  if (activeIsPrivate(tabs, activeId)) return false;
  const sources = forkSources(tabs);
  return groups(tabs, activeId, eligible).some((g) => extras(g, activeId, sources).length > 0);
}
