// History: capped list, private tabs never recorded.
import { HISTORY_CAP, type HistoryEntry } from "./types";
import { displayUrl, hostOf, isWebUrl, parseUrl } from "./url";

export interface RecordOpts { private?: boolean; by?: "you" | "agent"; cap?: number; run?: string; runName?: string; /** `project-<key>`; absent = personal. */ profile?: string }

/** Re-visits of the same page within this window update the last entry instead of adding another. */
const MERGE_WINDOW_MS = 30 * 60_000;

/** Revisit matching ignores fragments and keeps the existing host aliases, but path and query case can identify different pages. */
export function historyUrlKey(url: string): string {
  const u = parseUrl(url);
  return u ? u.host.toLowerCase().replace(/^www\./, "") + u.pathname.replace(/\/$/, "") + u.search : url;
}

/** The host stores at most one MiB of UTF-8 JSON per KV value (mini-caps/src/kv.rs).
 * Keep the newest visits that fit. A single impossible row must not evict the entire list. */
const HISTORY_BYTES = 1024 * 1024;
const historyEncoder = new TextEncoder();
const entryByteCache = new WeakMap<HistoryEntry, number>();

function entryJsonBytes(row: HistoryEntry): number {
  const cached = entryByteCache.get(row);
  if (cached !== undefined) return cached;
  const s = JSON.stringify(row);
  let ascii = true;
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) >= 0x80) { ascii = false; break; }
  }
  const bytes = ascii ? s.length : historyEncoder.encode(s).length;
  entryByteCache.set(row, bytes);
  return bytes;
}

export function historyWindow(entries: HistoryEntry[]): HistoryEntry[] {
  let remaining = HISTORY_BYTES - 1; // one array bracket plus a comma (or the second bracket) per row
  const first = Math.max(0, entries.length - HISTORY_CAP);
  let skippedOversized = false;
  let kept: HistoryEntry[] | null = null;
  for (let i = entries.length - 1; i >= first; i--) {
    const row = entries[i];
    if (!row) continue;
    const size = entryJsonBytes(row) + 1;
    if (size >= HISTORY_BYTES) {
      // Skip a single impossible row without evicting older valid rows.
      if (!kept) kept = entries.slice(i + 1).reverse();
      skippedOversized = true;
      continue;
    }
    if (size > remaining) {
      if (kept) return kept.reverse();
      return entries.slice(i + 1);
    }
    remaining -= size;
    if (kept) kept.push(row);
  }
  if (skippedOversized && kept) return kept.reverse();
  return first ? entries.slice(first) : entries;
}

/** Match history_record's 300 Unicode scalar limit without splitting an astral character. */
export const historyTitle = (title: string) => title.length <= 300 ? title : Array.from(title.slice(0, 600)).slice(0, 300).join("");

export const historyScope = (v: Pick<HistoryEntry, "by" | "profile" | "run">) =>
  JSON.stringify([v.by, v.by === "agent" ? v.run : v.profile]);

/** The page's own name, or "" when the title says nothing the address does not already say (empty, the site, or the address). */
export function ownTitle(title: string | undefined, url: string): string {
  const t = title?.trim() ?? "";
  return t && t !== url && t !== hostOf(url) && t !== displayUrl(url) ? t : "";
}

const withoutFragment = (url: string) => { const at = url.indexOf("#"); return at < 0 ? url : url.slice(0, at); };

/**
 * The last good name the list has for this address, by the same party in the same profile, or "". A page that is opened again
 * and has not said its title yet is listed under this instead of its bare site name.
 */
export function lastTitle(list: readonly HistoryEntry[], url: string, who: Pick<HistoryEntry, "by" | "profile">): string {
  const address = withoutFragment(url);
  for (let i = list.length - 1; i >= 0; i--) {
    const h = list[i];
    if (!h || h.by !== who.by || h.profile !== who.profile || withoutFragment(h.url) !== address) continue;
    const title = ownTitle(h.title, h.url);
    if (title) return title;
  }
  return "";
}

/**
 * Returns the new list (oldest first). The input list is not mutated.
 * Skipped: private tabs, non-web URLs, empty URLs.
 */
export function recordVisit(list: HistoryEntry[], e: { url: string; title?: string; at: number }, opts: RecordOpts = {}): HistoryEntry[] {
  if (opts.private || !e.url || !isWebUrl(e.url)) return list;
  const cap = opts.cap ?? HISTORY_CAP;
  const by = opts.by ?? "you";
  // A queued visit can be older than one another view already stored. Keep the list in visit order.
  let at = list.length;
  while (at > 0 && list[at - 1].visitedAt > e.at) at--;
  const last = list[at - 1];
  const next = list.slice();
  const title = ownTitle(e.title, e.url) || lastTitle(list, e.url, { by, profile: by === "you" ? opts.profile : undefined }) || e.title || "";
  // Consecutive visits of the same page, by the same party and scope, can be merged within the window.
  if (last && historyUrlKey(last.url) === historyUrlKey(e.url) && last.by === by && last.run === (by === "agent" ? opts.run : undefined) && last.profile === (by === "you" ? opts.profile : undefined) && e.at - last.visitedAt < MERGE_WINDOW_MS) {
    next[at - 1] = { ...last, url: e.url, title: title || last.title, visitedAt: e.at, ...(by === "agent" && opts.runName ? { runName: opts.runName } : {}) };
  } else {
    next.splice(at, 0, { url: e.url, title, visitedAt: e.at, by, ...(by === "agent" && opts.run ? { run: opts.run, ...(opts.runName ? { runName: opts.runName } : {}) } : {}), ...(by === "you" && opts.profile ? { profile: opts.profile } : {}) });
  }
  return next.length > cap ? next.slice(next.length - cap) : next;
}

/** A page whose title arrives after navigation: patch the latest entry for that URL. */
export function updateTitle(list: HistoryEntry[], url: string, title: string, scope?: string): HistoryEntry[] {
  if (!title) return list;
  const key = historyUrlKey(url);
  for (let i = list.length - 1; i >= Math.max(0, list.length - 20); i--) {
    const row = list[i];
    if (row && historyUrlKey(row.url) === key && (scope === undefined || historyScope(row) === scope)) {
      // A page that only gives its site's name keeps the better name it already has.
      if (row.title === title || (!ownTitle(title, url) && ownTitle(row.title, row.url))) return list;
      const next = list.slice();
      next[i] = { ...row, title };
      return next;
    }
  }
  return list;
}

// Match both Greek lowercase sigma forms, as in Bookmarks, without changing the original text.
export const historySearchText = (value: string) => value.toLowerCase().replaceAll("ς", "σ").normalize("NFC");

/** Only visits inside this window count; both ends are epoch milliseconds and inclusive. */
export interface HistoryWindow { since?: number; until?: number }

/** `also`: visits the words find in another way than by their own title and address. */
export function searchHistory(list: HistoryEntry[], q: string, limit = 25, by?: "you" | "agent", window?: HistoryWindow, also?: (h: HistoryEntry) => unknown): HistoryEntry[] {
  const tokens = historySearchText(q).split(/\s+/).filter(Boolean);
  const out: HistoryEntry[] = [];
  for (let i = list.length - 1; i >= 0 && out.length < limit; i--) {
    const h = list[i];
    if (by && h.by !== by) continue;
    if (window?.since !== undefined && h.visitedAt < window.since) continue;
    if (window?.until !== undefined && h.visitedAt > window.until) continue;
    if (tokens.length) {
      const hay = historySearchText(h.title + " " + h.url + (h.by === "agent" ? " " + (h.runName ?? "") : ""));
      if (!tokens.every((t) => hay.includes(t)) && !also?.(h)) continue;
    }
    out.push(h);
  }
  return out;
}

export function removeHistory(list: HistoryEntry[], pred: (h: HistoryEntry) => boolean): HistoryEntry[] {
  return list.filter((h) => !pred(h));
}

/** The site a visit belongs to, for "More from this site": its host without www. Empty for an address with none. */
export const historySite = (url: string): string => hostOf(url).toLowerCase().replace(/^www\./, "");

/** The days that hold visits, newest first, named as the list's headings name them. `day` is its first moment, `end` its last. */
export function historyDays(list: readonly HistoryEntry[], now = Date.now()): { day: number; end: number; label: string }[] {
  const newest = new Map<number, HistoryEntry>();
  let start = 0, next = 0; // most visits share the day of the one before them
  for (const h of list) {
    if (h.visitedAt < start || h.visitedAt >= next) {
      const d = new Date(h.visitedAt);
      d.setHours(0, 0, 0, 0);
      start = d.getTime();
      d.setDate(d.getDate() + 1);
      next = d.getTime();
    }
    if (!newest.has(start)) newest.set(start, h);
  }
  return groupByDay([...newest].sort((a, b) => b[0] - a[0]).map(([, h]) => h), now).map(({ day, label }) => {
    const end = new Date(day);
    end.setDate(end.getDate() + 1);
    return { day, end: end.getTime() - 1, label };
  });
}

/** Group newest-first entries by local calendar day label. */
export function groupByDay(entries: HistoryEntry[], now = Date.now()): { day: number; label: string; entries: HistoryEntry[] }[] {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  yesterday.setHours(0, 0, 0, 0);
  const todayDay = today.getTime(), yesterdayDay = yesterday.getTime(), year = today.getFullYear();
  const groups: { day: number; label: string; entries: HistoryEntry[] }[] = [];
  for (const h of entries) {
    const date = new Date(h.visitedAt);
    date.setHours(0, 0, 0, 0);
    const day = date.getTime();
    const g = groups[groups.length - 1];
    if (g && g.day === day) { g.entries.push(h); continue; }
    const label = day === todayDay ? "Today" : day === yesterdayDay ? "Yesterday" :
      date.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric", year: date.getFullYear() === year ? undefined : "numeric" });
    groups.push({ day, label, entries: [h] });
  }
  return groups;
}

// ---------------------------------------------------------------- BRW-18: delete a range, ⌘Y

export type HistoryRange = "hour" | "today" | "week" | "all";
export const HISTORY_RANGES: { value: HistoryRange; label: string }[] = [
  { value: "hour", label: "Last hour" },
  { value: "today", label: "Today" },
  { value: "week", label: "Last 7 days" },
  { value: "all", label: "Everything" },
];
const PHRASE: Record<HistoryRange, string> = { hour: "from the last hour", today: "from today", week: "from the last 7 days", all: "" };

/** Where a range starts (visits at or after it go): an hour ago, local midnight, seven times 24 hours ago (as Settings, Privacy and data counts them), or the beginning. */
export function rangeStart(range: HistoryRange, now = Date.now()): number {
  if (range === "hour") return now - 3_600_000;
  if (range === "today") { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); }
  if (range === "week") return now - 7 * 86_400_000;
  return Number.NEGATIVE_INFINITY;
}

export const countSince = (list: readonly HistoryEntry[], since: number): number => list.reduce((n, h) => n + (h.visitedAt >= since ? 1 : 0), 0);

const pages = (n: number, more = false) => `${n.toLocaleString()}${more ? "+" : ""} ${n === 1 && !more ? "page" : "pages"}`;

/** Whose history a deletion covers, where History keeps workspaces apart (Labs: History by workspace). Not given: there is only one list. */
export type HistoryReach = "here" | "everywhere";
const REACH: Record<HistoryReach, string> = { here: " in this workspace", everywhere: " in all workspaces" };

/** The confirm, naming the count: "Delete 12 pages from the last hour?", "Delete all history (340 pages)?". `more`: the list shown may not hold them all. `project`: the list shows only that project's pages, and this deletes from all of them. */
export function rangeConfirm(range: HistoryRange, count: number, more = false, project?: string, reach?: HistoryReach): string {
  const wide = project ? `, not only what is in ${project}` : "", where = reach ? REACH[reach] : "";
  if (range === "all") return `Delete all history${where} (${pages(count, more)})${wide}?`;
  return `Delete ${pages(count, more)} ${PHRASE[range]}${where}${wide}?`;
}

/** The confirmed range; the count shown before deletion is only a preview. */
export function rangeDone(range: HistoryRange, reach?: HistoryReach): string {
  const where = reach ? REACH[reach] : "";
  if (range === "all") return `Deleted all history${where}.`;
  return `Cleared history ${PHRASE[range]}${where}.`;
}

/** Undo: the entries put back among the ones there now, oldest first, none twice. */
export function restoreEntries(list: readonly HistoryEntry[], back: readonly HistoryEntry[]): HistoryEntry[] {
  const has = new Set(list.map((h) => `${h.visitedAt}\u0000${h.url}\u0000${h.by}\u0000${h.profile ?? ""}\u0000${h.run ?? ""}`));
  const add = back.filter((h) => !has.has(`${h.visitedAt}\u0000${h.url}\u0000${h.by}\u0000${h.profile ?? ""}\u0000${h.run ?? ""}`));
  return [...list, ...add].sort((a, b) => a.visitedAt - b.visitedAt);
}

/**
 * The key that opens History: ⌘Y on a Mac (⌘H hides the app there), Ctrl+H elsewhere (Ctrl+Y is Redo in every text field).
 * On a layout without Latin letters the physical key counts; on a Latin one the letter does, so ⌘Z on a German keyboard
 * (where Z sits on the Y key) stays Undo.
 */
export function isHistoryShortcut(e: Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">, apple: boolean): boolean {
  if (e.altKey || e.shiftKey) return false;
  const k = e.key.toLowerCase();
  const is = (letter: string) => k === letter || (!/^[a-z]$/.test(k) && e.code === `Key${letter.toUpperCase()}`);
  return apple ? e.metaKey && !e.ctrlKey && is("y") : e.ctrlKey && !e.metaKey && is("h");
}
