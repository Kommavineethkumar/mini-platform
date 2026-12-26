// "Bring things to a meeting" (Labs, `labsBring`, off by default): notes, files, pages and whatever another app hands over, kept
// beside one event so they open together when it starts. Pure: useBring.ts keeps them, BringList.tsx draws them, bringFind.ts
// looks for them in the other apps.
//
// The list is this person's own, on this device (storage.kv), also for a team's event. Nothing of it is written into the event or a
// shared room: a title alone could tell the others about something they were never shown. What an item opens is only a way back
// to it in its own app, so that app decides, each time, whether it may be seen.
//
// One record for each event: what was brought to one date of a repeating event says which (`day`), and without it comes every time.
import { openable } from "./meetingLinks";
import { dayFromKey } from "./model";
import { appName } from "./origin";

export const BRING_PREFIX = "schedule.bring.v1/";
/** The most one time of an event holds. */
export const BRING_MAX = 20;
/** The most kept for one event, over all of its dates. The oldest dates go first. */
export const KEPT_MAX = 200;
/** What was brought to one date is kept this long after it, to look back at and to bring again. */
export const KEPT_DAYS = 120;
export const TITLE_MAX = 200;
const PARAMS_MAX = 4096;
const PATH_MAX = 1024;

export type Thing =
  | { kind: "page"; url: string }
  /** A path inside the workspace folder, as Files names it. */
  | { kind: "file"; path: string }
  /** A view of an app, with the params that show the thing there. */
  | { kind: "view"; app: string; view: string; params: Record<string, unknown> };
export interface Brought { id: string; title: string; what: Thing; /** Only this date of a repeating event. */ day?: string; at: number }
export interface Kept { v: 1; items: Brought[] }
export const NOTHING_KEPT: Kept = { v: 1, items: [] };

/** Which event, and which date of it when it repeats. */
export interface BringTo { event: string; day?: string }
/** An Only me event keeps its own mark, as its notes do (meetingNotes.ts). */
export const bringTo = (eventId: string, isPrivate: boolean, repeating: boolean, day: string): BringTo =>
  ({ event: `${isPrivate ? "me:" : ""}${eventId}`, ...(repeating ? { day } : {}) });
/** Where one event's things are kept, in the schedule they belong to. */
export const bringKey = (scope: string, event: string): string => `${BRING_PREFIX}${encodeURIComponent(scope)}/${encodeURIComponent(event)}`;

const rec = (x: unknown): Record<string, unknown> | null => (typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const HIDDEN = /[\p{Cc}\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/gu;
/** One line, cut to size, never ending on half of a character. */
export function titleOf(x: unknown, fallback: string): string {
  const t = (typeof x === "string" ? x : "").slice(0, TITLE_MAX * 8).replace(HIDDEN, " ").replace(/\s+/g, " ").trim();
  return (t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1).replace(/[\uD800-\uDBFF]$/, "").trim()}…` : t) || fallback;
}
const APP_ID = /^[a-z0-9]+(?:[.-][a-z0-9]+){1,7}$/;
const VIEW_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const isPath = (x: unknown): x is string => typeof x === "string" && !!x.trim() && x.length <= PATH_MAX && !/\p{Cc}/u.test(x) && !/^(?:[\\/~]|[A-Za-z]:)/.test(x) && !x.split(/[\\/]/).includes("..");

/** What a stored or handed-over item opens, or null. Everything here was written by another app or an older Schedule. */
export function readThing(x: unknown): Thing | null {
  const r = rec(x);
  if (r?.kind === "page") {
    const u = typeof r.url === "string" ? openable(r.url) : null;
    return u ? { kind: "page", url: u.href } : null;
  }
  if (r?.kind === "file") return isPath(r.path) ? { kind: "file", path: r.path } : null;
  if (r?.kind !== "view" || typeof r.app !== "string" || r.app.length > 100 || !APP_ID.test(r.app) || typeof r.view !== "string" || !VIEW_ID.test(r.view)) return null;
  const params = rec(r.params);
  try { return params && JSON.stringify(params).length <= PARAMS_MAX ? { kind: "view", app: r.app, view: r.view, params } : null; } catch { return null; }
}

export function readKept(x: unknown): Kept {
  const r = rec(x);
  if (r?.v !== 1 || !Array.isArray(r.items)) return NOTHING_KEPT;
  const seen = new Set<string>();
  const items = r.items.flatMap((i): Brought[] => {
    const b = rec(i), what = readThing(b?.what);
    if (!b || !what || typeof b.id !== "string" || !b.id || b.id.length > 80 || seen.has(b.id) || typeof b.at !== "number" || !Number.isFinite(b.at)) return [];
    if (b.day !== undefined && (typeof b.day !== "string" || dayFromKey(b.day) === null)) return [];
    seen.add(b.id);
    return [{ id: b.id, title: titleOf(b.title, "Untitled"), what, ...(b.day ? { day: b.day as string } : {}), at: b.at }];
  });
  return { v: 1, items };
}

/**
 * What to store once `fn` has changed it (undefined: nothing). A thing that cannot be read here (a newer Schedule kept it) stays with
 * the rest, and when none of it can be read it throws: writing would lose what the person brought.
 */
export function changeKept<T>(stored: unknown, fn: (kept: Kept) => { kept: Kept; said: T }): { kept: Kept; said: T; store: unknown } {
  const r = rec(stored);
  if (stored !== undefined && stored !== null && (r?.v !== 1 || !Array.isArray(r.items))) throw new Error(NOT_READ);
  const was = readKept(stored), { kept, said } = fn(was);
  if (kept === was) return { kept, said, store: stored ?? undefined };
  const read = new Set<unknown>(was.items.map((b) => b.id)), rest = (Array.isArray(r?.items) ? r.items : []).filter((b) => !read.has(rec(b)?.id));
  return { kept, said, store: kept.items.length + rest.length > 0 ? { ...kept, items: [...kept.items, ...rest] } : undefined };
}
export const NOT_READ = "What was brought to this event could not be read. Nothing was changed, and what was kept is still there. An update of Schedule, or a backup, may bring it back.";

/** The same thing whatever it is called now: one page, one file, one place in one app. */
export function sameKey(t: Thing): string {
  if (t.kind === "page") return `page ${t.url}`;
  if (t.kind === "file") return `file ${t.path}`;
  return `view ${t.app} ${t.view} ${JSON.stringify(Object.entries(t.params).sort(([a], [b]) => (a < b ? -1 : 1)))}`;
}

/** What comes to this time of the event: what comes every time first, then what was added for it, each in the order it was added. */
export const broughtTo = (kept: Kept, to: BringTo): Brought[] => {
  const mine = kept.items.filter((b) => b.day === undefined || b.day === to.day);
  return [...mine].sort((a, b) => Number(a.day !== undefined) - Number(b.day !== undefined) || a.at - b.at);
};

export type Added = { ok: true; kept: Kept; item: Brought } | { ok: false; why: "here" | "full" };
export function addThing(kept: Kept, to: BringTo, item: { title: string; what: Thing }, now: number, id: string): Added {
  const here = broughtTo(kept, to);
  if (here.some((b) => sameKey(b.what) === sameKey(item.what))) return { ok: false, why: "here" };
  if (here.length >= BRING_MAX) return { ok: false, why: "full" };
  const last = here[here.length - 1]?.at ?? 0;
  const made: Brought = { id, title: titleOf(item.title, "Untitled"), what: item.what, ...(to.day ? { day: to.day } : {}), at: Math.max(now, last + 1) };
  return { ok: true, kept: tidy({ v: 1, items: [...kept.items, made] }, now), item: made };
}
export const removeThing = (kept: Kept, id: string): Kept => ({ v: 1, items: kept.items.filter((b) => b.id !== id) });
/** Puts back what was taken away, unless the same thing came back by itself. */
export const putBack = (kept: Kept, item: Brought): Kept => (kept.items.some((b) => b.id === item.id) ? kept : { v: 1, items: [...kept.items, item] });
/** Every time, or only the date `to` names. Coming every time takes the place of the same thing on single dates. */
export function setEvery(kept: Kept, to: BringTo, id: string, every: boolean): Kept {
  const item = kept.items.find((b) => b.id === id);
  if (!item || !to.day || every === (item.day === undefined)) return kept;
  const { day: _day, ...rest } = item;
  const next: Brought = every ? rest : { ...rest, day: to.day };
  return { v: 1, items: kept.items.flatMap((b) => (b.id === id ? [next] : every && sameKey(b.what) === sameKey(item.what) ? [] : [b])) };
}

/** Without dates long past, and never more than fits. What comes every time always stays. */
export function tidy(kept: Kept, now: number): Kept {
  const from = now - KEPT_DAYS * 86_400_000;
  const items = kept.items.filter((b) => b.day === undefined || (dayFromKey(b.day) ?? 0) >= from);
  if (items.length <= KEPT_MAX) return items.length === kept.items.length ? kept : { v: 1, items };
  const drop = new Set(items.filter((b) => b.day !== undefined).sort((a, b) => ((a.day as string) < (b.day as string) ? -1 : 1)).slice(0, items.length - KEPT_MAX).map((b) => b.id));
  return { v: 1, items: items.filter((b) => !drop.has(b.id)) };
}

/**
 * One date of a series became an event by itself, or with `onwards` a series with every later date: what was brought to those dates
 * is there too. It is copied and not moved, because taking that change back brings the old dates back.
 */
export function followed(kept: Kept, day: string, onwards: boolean): Kept {
  return { v: 1, items: kept.items.flatMap((b): Brought[] => {
    if (b.day === undefined) return [b];
    if (onwards) return b.day >= day ? [b] : [];
    if (b.day !== day) return [];
    const { day: _day, ...rest } = b;
    return [rest];
  }) };
}

// ------------------------------------------------------------------ last time

export interface LastBrought { day: string; items: Brought[] }
/** What the latest earlier date had that this one has not, for a repeating event. */
export function lastBrought(kept: Kept, to: BringTo): LastBrought | null {
  if (!to.day) return null;
  const { day } = to, earlier = kept.items.filter((b) => b.day !== undefined && b.day < day);
  const last = earlier.reduce<string | null>((l, b) => (!l || (b.day as string) > l ? (b.day as string) : l), null);
  if (!last) return null;
  const here = new Set(broughtTo(kept, to).map((b) => sameKey(b.what)));
  const items = earlier.filter((b) => b.day === last && !here.has(sameKey(b.what))).sort((a, b) => a.at - b.at);
  return items.length > 0 ? { day: last, items } : null;
}

// ------------------------------------------------------------------ opening

/** Views side by side at most: Mini shows no more than this beside each other. */
export const BESIDE_MAX = 3;
export interface OpenPlan {
  /** Pages, opened as one group of tabs in Browser. */
  pages: string[];
  /** The rest, in the order of the list. */
  others: (Exclude<Thing, { kind: "page" }>)[];
  /** How many of the list did not fit side by side. */
  left: number;
}
export function openPlan(items: readonly Brought[]): OpenPlan {
  const pages: string[] = [], others: OpenPlan["others"] = [];
  for (const { what } of items) if (what.kind === "page") pages.push(what.url); else others.push(what);
  const fit = others.slice(0, BESIDE_MAX - (pages.length > 0 ? 1 : 0));
  return { pages, others: fit, left: others.length - fit.length };
}

export const isPdf = (path: string): boolean => /\.pdf$/i.test(path);
/** Files that are not text: Files shows them in their folder. Text and code open in the app for text. */
const NOT_TEXT = /\.(?:png|jpe?g|gif|webp|avif|bmp|ico|tiff?|heic|mp[34]|m4[av]|mov|webm|mkv|avi|wav|flac|og[gav]|aac|zip|gz|tgz|7z|rar|tar|dmg|pkg|exe|msi|docx?|pptx?|od[tp]|pages|key|epub|sqlite|db)$/i;
const TABLE = /\.(?:csv|tsv|xlsx)$/i;
export type FileWay = { intent: "open.file" | "show.file"; mime?: string };
export const fileWay = (path: string): FileWay =>
  NOT_TEXT.test(path) ? { intent: "show.file" } : TABLE.test(path) || isPdf(path) ? { intent: "open.file" } : { intent: "open.file", mime: "text/plain" };

// ------------------------------------------------------------------ words

interface AppWords { name: string; icon: string; /** One of them, when it has no title. */ one: string }
const APPS: Record<string, AppWords> = {
  "dev.mini.notes": { name: "Notes", icon: "note", one: "A note" },
  "dev.mini.canvas": { name: "Canvas", icon: "lay1", one: "A board" },
  "dev.mini.creative": { name: "Creative", icon: "users", one: "A session" },
  "dev.mini.builder": { name: "Builder", icon: "box", one: "An app" },
  "dev.mini.teamboard": { name: "Board", icon: "kanban", one: "A task" },
  "dev.mini.reader": { name: "Reader", icon: "book", one: "A PDF" },
  "dev.mini.editor": { name: "Editor", icon: "code", one: "A file" },
  "dev.mini.browser": { name: "Browser", icon: "globe", one: "A page" },
  "dev.mini.agent": { name: "Agent", icon: "agent", one: "A chat" },
  "dev.mini.tables": { name: "Tables", icon: "grid", one: "A table" },
};
export const appWords = (app: string): AppWords => (Object.hasOwn(APPS, app) ? (APPS[app] as AppWords) : { name: appName(app, null), icon: "box", one: "Something" });
export const hostOf = (url: string): string => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; } };
export const fileName = (path: string): string => path.split(/[\\/]/).pop() || path;
const folderOf = (path: string): string => path.split(/[\\/]/).slice(0, -1).join("/");
export const thingIcon = (t: Thing): string => (t.kind === "page" ? "globe" : t.kind === "file" ? (isPdf(t.path) ? "book" : "file") : appWords(t.app).icon);
/** Where it is, under its title: the site, the folder, or the app. */
export const thingWhere = (t: Thing): string => (t.kind === "page" ? hostOf(t.url) : t.kind === "file" ? folderOf(t.path) || "Workspace folder" : `In ${appWords(t.app).name}`);
export const countSaid = (n: number): string => `${n} ${n === 1 ? "thing" : "things"}`;
/** Said in Mini once they are open; null when everything is in sight. */
export const openedSaid = (plan: OpenPlan): string | null =>
  plan.left > 0 ? `Mini shows ${BESIDE_MAX} side by side. ${plan.left === 1 ? "One more is" : `${plan.left} more are`} in the event.` : null;
