// History: capped list, private tabs never recorded.
import { HISTORY_CAP, type HistoryEntry } from "./types";
import { isWebUrl, urlKey } from "./url";

export interface RecordOpts { private?: boolean; by?: "you" | "agent"; cap?: number; run?: string; runName?: string; /** `project-<key>`; absent = personal. */ profile?: string }

/** Re-visits of the same page within this window update the last entry instead of adding another. */
const MERGE_WINDOW_MS = 30 * 60_000;

/**
 * Returns the new list (oldest first). The input list is not mutated.
 * Skipped: private tabs, non-web URLs, empty URLs.
 */
export function recordVisit(list: HistoryEntry[], e: { url: string; title?: string; at: number }, opts: RecordOpts = {}): HistoryEntry[] {
  if (opts.private || !e.url || !isWebUrl(e.url)) return list;
  const cap = opts.cap ?? HISTORY_CAP;
  const by = opts.by ?? "you";
  const last = list[list.length - 1];
  let next: HistoryEntry[];
  // The same page again, by the same party and (for the agent) in the same run, within the window: one entry.
  if (last && urlKey(last.url) === urlKey(e.url) && last.by === by && last.run === (by === "agent" ? opts.run : undefined) && last.profile === (by === "you" ? opts.profile : undefined) && e.at - last.visitedAt < MERGE_WINDOW_MS) {
    next = list.slice(0, -1);
    next.push({ ...last, url: e.url, title: e.title || last.title, visitedAt: e.at, ...(by === "agent" && opts.runName ? { runName: opts.runName } : {}) });
  } else {
    next = [...list, { url: e.url, title: e.title ?? "", visitedAt: e.at, by, ...(by === "agent" && opts.run ? { run: opts.run, ...(opts.runName ? { runName: opts.runName } : {}) } : {}), ...(by === "you" && opts.profile ? { profile: opts.profile } : {}) }];
  }
  return next.length > cap ? next.slice(next.length - cap) : next;
}

/** A page whose title arrives after navigation: patch the latest entry for that URL. */
export function updateTitle(list: HistoryEntry[], url: string, title: string): HistoryEntry[] {
  if (!title) return list;
  const key = urlKey(url);
  for (let i = list.length - 1; i >= Math.max(0, list.length - 20); i--) {
    if (urlKey(list[i]!.url) === key) {
      if (list[i]!.title === title) return list;
      const next = list.slice();
      next[i] = { ...list[i]!, title };
      return next;
    }
  }
  return list;
}

export function searchHistory(list: HistoryEntry[], q: string, limit = 25, by?: "you" | "agent"): HistoryEntry[] {
  const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
  const out: HistoryEntry[] = [];
  for (let i = list.length - 1; i >= 0 && out.length < limit; i--) {
    const h = list[i]!;
    if (by && h.by !== by) continue;
    if (tokens.length) {
      const hay = (h.title + " " + h.url + (h.by === "agent" ? " " + (h.runName ?? "") : "")).toLowerCase();
      if (!tokens.every((t) => hay.includes(t))) continue;
    }
    out.push(h);
  }
  return out;
}

export function removeHistory(list: HistoryEntry[], pred: (h: HistoryEntry) => boolean): HistoryEntry[] {
  return list.filter((h) => !pred(h));
}

/** Group newest-first entries by local calendar day label. */
export function groupByDay(entries: HistoryEntry[], now = Date.now()): { label: string; entries: HistoryEntry[] }[] {
  const start = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const today = start(now);
  const groups: { label: string; entries: HistoryEntry[] }[] = [];
  for (const h of entries) {
    const day = start(h.visitedAt);
    const diff = Math.round((today - day) / 86_400_000);
    const label = diff <= 0 ? "Today" : diff === 1 ? "Yesterday" : new Date(day).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
    const g = groups[groups.length - 1];
    if (g && g.label === label) g.entries.push(h); else groups.push({ label, entries: [h] });
  }
  return groups;
}
