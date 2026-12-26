// Read later: the pages a person put aside to read, so a tab need not stay open for it. The pure part: what a row holds, how a
// stored list is read back, and every change to it. The store and the words are in ../readLater.ts, the page in ui/ReadLater.tsx.
//
// A list of its own (`browser.readLater`), not a kind of bookmark: a bookmark is a place to come back to, this is something to get
// through. Bookmarks are also handed out in many places (the agents' `browser.bookmarks.list.v1`, `kept.items`, the address field,
// the launcher, a widget, packs of pages), and a row that comes and goes with every article would turn up in all of them. An older
// Mini reads bookmarks as { folders, items } and would drop anything it does not know, so nothing is added there either.
//
// Never here: a page of a private tab, or any address that is not a plain web page. No agent is handed this list; the person's own
// Notes may list what waits (core/kept.ts), titles and addresses only.
//
// A row can have a saved copy of the article's words beside it, under its own key (core/laterCopy.ts); the row says when it was
// taken, and where the person stopped reading.
import { oddRows } from "./unread";
import { bookmarkUrlKey } from "./bookmarks";
import { cleanPlace, type LaterPlace } from "./laterCopy";
import { STORE_PREFIX, validKey } from "./identity";
import { displayUrl, hostOf, isWebUrl, parseUrl } from "./url";

export interface LaterItem {
  id: string;
  url: string;
  title: string;
  addedAt: number;
  /** When it was marked as read; absent while it waits. */
  readAt?: number;
  /** About how long it takes to read, in whole minutes, when the page's text was there to count. Only the number is kept. */
  minutes?: number;
  /** The project profile it was saved from (`Tab.profile`), so it opens signed in as it was. Absent = the personal profile. */
  profile?: string;
  /** When a copy of its words was saved on this device; absent when there is none to read offline. */
  copyAt?: number;
  /** Where the person stopped reading. */
  place?: LaterPlace;
}
/** Newest first: the page saved last is on top. `v` lets a later shape tell itself apart. */
export interface LaterList { v: 1; items: LaterItem[] }

export const emptyLater = (): LaterList => ({ v: 1, items: [] });

/** The most pages kept. Pages already read make room for new ones; one still waiting is never dropped for another. */
export const LATER_MAX = 500;
/** The most saved copies kept. Copies of pages already read go first. */
export const LATER_COPIES_MAX = 300;
export const LATER_URL_MAX = 4096;
const TITLE_MAX = 300;
const MINUTES_MAX = 999;

/** Two addresses that are the same page to read: as bookmarks compare them, and a jump inside the page (`#comments`) aside. A site that keeps its pages behind `#/` or `#!` is left as written. */
export function laterKey(url: string): string {
  const at = url.indexOf("#");
  return bookmarkUrlKey(at >= 0 && !/^#[!/]/.test(url.slice(at)) ? url.slice(0, at) : url);
}

/** The address as it may be kept: a web page's, with a name and password in it left out. Null for anything else, or one too long. */
export function laterUrl(url: string): string | null {
  if (!isWebUrl(url)) return null;
  const clean = url.replace(/^(https?:\/\/)[^/?#]*@/i, "$1");
  return clean.length <= LATER_URL_MAX && parseUrl(clean)?.host ? clean : null;
}

// Control characters and the marks that turn text around: a title is one plain line.
// biome-ignore lint/suspicious/noControlCharactersInRegex: taking them out is the point.
const UNPLAIN = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g;
/** Any text as one plain line. */
export const plainLine = (s: string): string => s.replace(UNPLAIN, " ").replace(/\s+/g, " ").trim();
/** A page's title as one plain line; empty when it only repeats the address. */
export function laterTitle(title: string, url: string): string {
  const t = plainLine(title).slice(0, TITLE_MAX);
  return t === url || t === displayUrl(url) || t === hostOf(url) ? "" : t;
}

const time = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
export const cleanMinutes = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v >= 1 ? Math.min(MINUTES_MAX, Math.round(v)) : undefined);
const cleanProfile = (v: unknown): string | undefined => (typeof v === "string" && v.startsWith(STORE_PREFIX) && validKey(v.slice(STORE_PREFIX.length)) ? v : undefined);

function readItem(raw: unknown): LaterItem | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || !r.id || r.id.length > 80 || typeof r.url !== "string" || typeof r.title !== "string" || !time(r.addedAt)) return null;
  const url = laterUrl(r.url);
  if (!url) return null;
  const minutes = cleanMinutes(r.minutes), profile = cleanProfile(r.profile), place = cleanPlace(r.place);
  return {
    id: r.id, url, title: laterTitle(r.title, url), addedAt: r.addedAt,
    ...(time(r.readAt) ? { readAt: r.readAt } : {}), ...(minutes ? { minutes } : {}), ...(profile ? { profile } : {}),
    ...(time(r.copyAt) ? { copyAt: r.copyAt } : {}), ...(place ? { place } : {}),
  };
}

/**
 * A stored list, read back. Nothing stored is an empty list, and a row that cannot be one is left out. Undefined when the value is
 * not a list this Mini knows: it is then shown as unreadable and never written over.
 */
export function readLaterList(raw: unknown): LaterList | undefined {
  if (raw === undefined || raw === null) return emptyLater();
  if (typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const { v, items } = raw as { v?: unknown; items?: unknown };
  if (v !== 1 || !Array.isArray(items)) return undefined;
  const ids = new Set<string>(), keys = new Set<string>(), out: LaterItem[] = [];
  for (const x of items) {
    if (out.length >= LATER_MAX) break;
    const item = readItem(x);
    if (!item || ids.has(item.id) || keys.has(laterKey(item.url))) continue;
    ids.add(item.id); keys.add(laterKey(item.url)); out.push(item);
  }
  return { v: 1, items: out };
}

/** `next` as it is stored: with the rows of the stored value that cannot be read behind it, so that no change takes them away. */
export const laterOver = (raw: unknown, next: LaterList): LaterList => {
  const odd = oddRows((raw as { items?: unknown } | null | undefined)?.items, (x) => !!readItem(x), "Read later");
  return odd.length ? { ...next, items: [...next.items, ...odd as LaterItem[]] } : next;
};

// Menus and the bar ask on every draw, so the addresses of one list are worked out once.
const byKey = new WeakMap<readonly LaterItem[], Map<string, LaterItem>>();
export function findLater(s: LaterList, url: string): LaterItem | undefined {
  if (!s.items.length || !isWebUrl(url)) return undefined;
  let map = byKey.get(s.items);
  if (!map) { map = new Map(s.items.map((x) => [laterKey(x.url), x])); byKey.set(s.items, map); }
  return map.get(laterKey(url));
}

export const isWaiting = (x: Pick<LaterItem, "readAt">): boolean => x.readAt === undefined;
export const waitingLater = (s: LaterList): LaterItem[] => s.items.filter(isWaiting);

/** What a save did. `before` is the row the page already had and where it stood, so Undo can put it back. */
export type LaterAdded =
  | { kind: "added"; list: LaterList; item: LaterItem }
  | { kind: "moved"; list: LaterList; item: LaterItem; before: { item: LaterItem; index: number } }
  | { kind: "full"; list: LaterList };

/**
 * Put a page on top of the list. A page already on it moves up and waits again, and stays one row. When the list is full, the page
 * read longest ago makes room; with only waiting pages on it nothing is dropped, and the answer is "full".
 */
export function addLater(s: LaterList, p: { id: string; url: string; title: string; at: number; minutes?: number; profile?: string }): LaterAdded {
  const old = findLater(s, p.url);
  const title = laterTitle(p.title, p.url), minutes = cleanMinutes(p.minutes) ?? old?.minutes, profile = cleanProfile(p.profile);
  const item: LaterItem = {
    id: old?.id ?? p.id, url: p.url, title: title || old?.title || "", addedAt: p.at, ...(minutes ? { minutes } : {}), ...(profile ? { profile } : {}),
    // Its copy stays with it, and so does the place in a page not finished; one read to the end starts over.
    ...(old?.copyAt ? { copyAt: old.copyAt } : {}), ...(old?.place && isWaiting(old) ? { place: old.place } : {}),
  };
  if (old) return { kind: "moved", item, before: { item: old, index: s.items.indexOf(old) }, list: { v: 1, items: [item, ...s.items.filter((x) => x !== old)] } };
  let items = s.items;
  while (items.length >= LATER_MAX) {
    const gone = items.reduce<LaterItem | undefined>((a, x) => (x.readAt !== undefined && (a?.readAt === undefined || x.readAt < a.readAt) ? x : a), undefined);
    if (!gone) return { kind: "full", list: s };
    items = items.filter((x) => x !== gone);
  }
  return { kind: "added", item, list: { v: 1, items: [item, ...items] } };
}

/** Undo of a save: the row goes, or goes back to how and where it was. Left alone when the page was saved or read again since. */
export function undoAddLater(s: LaterList, done: Exclude<LaterAdded, { kind: "full" }>): LaterList {
  const now = s.items.find((x) => x.id === done.item.id);
  if (!now || now.addedAt !== done.item.addedAt || !isWaiting(now)) return s;
  const rest = s.items.filter((x) => x !== now);
  if (done.kind === "added") return { v: 1, items: rest };
  return { v: 1, items: [...rest.slice(0, done.before.index), done.before.item, ...rest.slice(done.before.index)] };
}

const change = (s: LaterList, id: string, to: (x: LaterItem) => LaterItem): LaterList => {
  const old = s.items.find((x) => x.id === id);
  const next = old && to(old);
  return old && next !== old ? { v: 1, items: s.items.map((x) => (x === old && next ? next : x)) } : s;
};

/** Mark a page as read (`at`), or as waiting again (null). */
export const setLaterRead = (s: LaterList, id: string, at: number | null): LaterList => change(s, id, (x) => {
  if ((at === null) === isWaiting(x)) return x;
  const { readAt: _was, ...rest } = x;
  return at === null ? rest : { ...rest, readAt: at };
});

/** How long a page takes, learned once its text was there. A number already known stays. */
export function setLaterMinutes(s: LaterList, url: string, minutes: number | undefined): LaterList {
  const m = cleanMinutes(minutes), item = findLater(s, url);
  return m && item && !item.minutes ? change(s, item.id, (x) => ({ ...x, minutes: m })) : s;
}

/** Say that a copy of the page's words is saved (`at`), or that there is none any more (null). */
export const setLaterCopy = (s: LaterList, id: string, at: number | null): LaterList => change(s, id, (x) => {
  if ((at ?? undefined) === x.copyAt) return x;
  const { copyAt: _was, ...rest } = x;
  return at === null ? rest : { ...rest, copyAt: at };
});

/** Keep where the person stopped reading. */
export const setLaterPlace = (s: LaterList, id: string, place: LaterPlace): LaterList => change(s, id, (x) =>
  (x.place && x.place.block === place.block && x.place.into === place.into && x.place.done === place.done ? x : { ...x, place }));

/**
 * The rows that give up their copy so that `keep` can have one within the limit: the page read longest ago first. Null when that is
 * not enough, because every other copy is of a page still waiting; those are never dropped for another.
 */
export function copiesToDrop(s: LaterList, keep: string, max = LATER_COPIES_MAX): string[] | null {
  const others = s.items.filter((x) => x.copyAt && x.id !== keep);
  const over = others.length + 1 - max;
  if (over <= 0) return [];
  const read = others.filter((x) => !isWaiting(x)).sort((a, b) => (a.readAt ?? 0) - (b.readAt ?? 0));
  return read.length >= over ? read.slice(0, over).map((x) => x.id) : null;
}

export const removeLater = (s: LaterList, id: string): LaterList => (s.items.some((x) => x.id === id) ? { v: 1, items: s.items.filter((x) => x.id !== id) } : s);

/** Undo of a removal: back at the place it left. Nothing changes when the page was saved again meanwhile, or the list has filled up. */
export function restoreLater(s: LaterList, item: LaterItem, index: number): LaterList {
  if (s.items.length >= LATER_MAX || s.items.some((x) => x.id === item.id) || findLater(s, item.url)) return s;
  const at = Math.max(0, Math.min(index, s.items.length));
  return { v: 1, items: [...s.items.slice(0, at), item, ...s.items.slice(at)] };
}

// ---------------------------------------------------------------- how the page shows it

export type LaterOrder = "newest" | "oldest";
export const laterOrderOf = (v: unknown): LaterOrder => (v === "oldest" ? "oldest" : "newest");
/** The person's choices on the Read later page. */
export interface LaterPrefs { closeTab: boolean; order: LaterOrder }
/** Stored choices, read back: anything unknown leaves the tab open, and the newest page first, as the list is kept. */
export function readLaterPrefs(raw: unknown): LaterPrefs {
  const r = raw && typeof raw === "object" ? raw as Partial<Record<keyof LaterPrefs, unknown>> : {};
  return { closeTab: r.closeTab === true, order: laterOrderOf(r.order) };
}
export const orderLater = (items: readonly LaterItem[], order: LaterOrder): LaterItem[] =>
  [...items].sort((a, b) => (order === "oldest" ? a.addedAt - b.addedAt : b.addedAt - a.addedAt));

/** What a row is called: its title, else its address without the scheme. */
export const laterName = (x: Pick<LaterItem, "title" | "url">): string => x.title || displayUrl(x.url) || x.url;

/** "4 min read", "1 hr 10 min read": about how long a page takes. Empty when it is not known. */
export function minutesWords(minutes: number | undefined): string {
  const m = cleanMinutes(minutes);
  if (!m) return "";
  if (m < 60) return `${m} min read`;
  const h = Math.floor(m / 60), rest = m % 60;
  return `${h} hr${rest ? ` ${rest} min` : ""} read`;
}

const dayOf = (ms: number) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
/** "Today", "Yesterday", "5 days ago", then the date: when a page was saved, in the person's own days. */
export function savedWords(at: number, now: number): string {
  const days = Math.round((dayOf(now) - dayOf(at)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 30) return `${days} days ago`;
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  return new Date(at).toLocaleDateString([], { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}
/** "Yesterday" inside a sentence. A date ("Nov 20") keeps its capital. */
export const midSentence = (words: string): string => (/^(Today|Yesterday)$/.test(words) ? words.toLowerCase() : words);
