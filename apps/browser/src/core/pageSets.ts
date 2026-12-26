// A set of pages that opens by itself: the pages a person reads as a routine (morning dashboards), and the time they want them. A few
// minutes before, its pages are put in the tab list as snoozed tabs, so that they can load unseen (../pageSets.ts); at the time they
// come back together as one tab group. It is a snooze from end to end: the rule for the time is the snooze's own
// (@mini/types/snoozeRepeat), and the check that brings snoozed tabs back runs this too (`wakeDue` in tabs.ts), with a Browser view
// open or not. Pure: no clock, no host.
//
// A set is kept under the id of its tab group and a page under the id of its tab, as an open group and its set are one thing to the
// person. So a set that opens again finds the tabs it has, and never makes a second pile.
//
// What is left alone when a set opens: the tab in front, pinned tabs, tabs the person snoozed themselves, and pages open in another
// group. No tab is ever brought to the front.
import { dayOf, momentOf, nextRepeat, readRepeat, repeatSaid, type SnoozeRepeat } from "@mini/types/snoozeRepeat";
import { MAX_GROUP_NAME } from "./groupName";
import { normalisePageUrl } from "./neverList";
import { snoozeLabel } from "./snooze";
import { GROUP_COLORS, type PageSet, type SetPage, type Tab, type TabsState } from "./types";
import { hostOf, isWebUrl, pageTitle } from "./url";
import type { TabAction } from "./tabs";

export const SETS_MAX = 12;
export const SET_PAGES_MAX = 12;
/** Pages start loading this long before the time. One page may take 30 seconds, and they go one after another. */
export const SET_LEAD_MS = 5 * 60_000;
/** A set whose time passed while the computer slept still opens later that day, or this long after, whichever is longer. */
export const SET_LATE_MS = 3 * 3_600_000;
/** After this many openings in a row that nobody looked at, a set opens without loading its pages or saying so, until it is looked at. */
export const SET_QUIET_AFTER = 3;

// ---------------------------------------------------------------- as it is kept

/** The colour of the nth set that has no group to take one from. */
export const setColor = (n: number): string => GROUP_COLORS[n % GROUP_COLORS.length] ?? "#2f6fe4"; // style-ok: only when the list of group colours is empty; a set keeps its colour as a value, as groups do
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const TAB_ID = /^[A-Za-z0-9_-]{1,120}$/;
const isDay = (v: unknown): v is string => typeof v === "string" && momentOf(v, "12:00") !== null;

function readPage(v: unknown): SetPage | null {
  if (!isObj(v) || typeof v.id !== "string" || !v.id || typeof v.url !== "string" || !isWebUrl(v.url)) return null;
  return { id: v.id, url: v.url, title: typeof v.title === "string" ? v.title : "", ...(typeof v.profile === "string" ? { profile: v.profile } : {}) };
}

/** The sets of a saved tab list, checked. Anything that is not one is left out, and so is a set with no page or no time. */
export function restoreSets(raw: unknown): PageSet[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: PageSet[] = [], seen = new Set<string>();
  for (const v of raw) {
    if (out.length >= SETS_MAX || !isObj(v) || typeof v.id !== "string" || !v.id || seen.has(v.id)) continue;
    const when = readRepeat(v.when), ids = new Set<string>();
    const pages = (Array.isArray(v.pages) ? v.pages : []).flatMap((p) => { const page = readPage(p); if (!page || ids.has(page.id)) return []; ids.add(page.id); return [page]; }).slice(0, SET_PAGES_MAX);
    if (!when || !isDay(v.day) || !pages.length) continue;
    seen.add(v.id);
    const o = isObj(v.opened) && typeof v.opened.at === "number" && Number.isFinite(v.opened.at)
      ? { at: v.opened.at, unread: typeof v.opened.unread === "number" && v.opened.unread > 0 ? Math.floor(v.opened.unread) : 0 } : undefined;
    out.push({
      id: v.id, name: typeof v.name === "string" ? v.name.slice(0, MAX_GROUP_NAME) : "", color: typeof v.color === "string" ? v.color : setColor(0),
      pages, when, day: v.day, ...(isDay(v.ready) ? { ready: v.ready } : {}), ...(o ? { opened: o } : {}), ...(typeof v.missed === "number" && Number.isFinite(v.missed) ? { missed: v.missed } : {}),
    });
  }
  return out.length ? out : undefined;
}

/** What a set's name reads as. */
export const setName = (set: Pick<PageSet, "name">): string => set.name.trim() || "Your pages";

// ---------------------------------------------------------------- when

/** When a set opens next, by the clock where the person is now: after a trip, 9:00 is 9:00 there. */
export const opensAt = (set: Pick<PageSet, "day" | "when">): number => momentOf(set.day, set.when.at) ?? nextRepeat(set.when, 0);

/** Opened, or found missed, at a time that is still to come: the computer's clock was ahead and has been put right. Its next day was counted from there. */
const fromAhead = (set: PageSet, now: number): boolean => Math.max(set.opened?.at ?? 0, set.missed ?? 0) > now + 3_600_000;

/** The times at which `runSets` has something to do for these sets. */
export const setTimes = (sets: readonly PageSet[] | undefined, now: number): number[] =>
  (sets ?? []).map((set) => { const at = opensAt(set); return fromAhead(set, now) ? now : set.ready !== set.day && at > now ? Math.max(now, at - SET_LEAD_MS) : at; });

export const setsDue = (sets: readonly PageSet[] | undefined, now: number): boolean => setTimes(sets, now).some((t) => t <= now);

/** The last time that has come by `now`, of a set that was due by then: the one before it was missed for good. */
function lastDue(set: PageSet, now: number): number {
  let at = opensAt(set);
  for (let next = nextRepeat(set.when, Math.max(at, now - 27 * 3_600_000)); next <= now; next = nextRepeat(set.when, next)) at = next;
  return at;
}

const later = (set: PageSet, after: number): PageSet => { const { ready: _, missed: __, ...rest } = set; return { ...rest, day: dayOf(nextRepeat(set.when, after)) }; };

/** Leave out the next time: a holiday, a day off. */
export const skipNext = (set: PageSet, now: number): PageSet => later(set, Math.max(now, opensAt(set)));

/** Is a time that has passed still worth opening for? Friday's pages are not wanted on Saturday, and this morning's are at noon. */
const timely = (at: number, now: number): boolean => dayOf(at) === dayOf(now) || now - at <= SET_LATE_MS;

// ---------------------------------------------------------------- which pages

/** What tells one page from another: the address without what only tracks, the page a web app names after `#/`, and the profile. */
const pageKey = (url: string, profile?: string): string | null => {
  const page = normalisePageUrl(url), hash = url.slice(url.indexOf("#"));
  return page === null ? null : `${profile ?? ""}\n${page}${url.includes("#") && /^#!?\//.test(hash) ? hash : ""}`;
};
/** A tab whose page can be in a set. Never a private one: a set is kept, and a private tab leaves nothing behind. */
export const canBeInSet = (t: Tab): boolean => !t.private && !t.agent && !t.peek && isWebUrl(t.url);

const find = (s: TabsState, id: string) => s.tabs.find((t) => t.id === id);
/** The page's own tab, still at its page or somewhere else on the same site. One that went to another site is the person's now. */
const isAt = (t: Tab, p: SetPage): boolean => hostOf(t.url) === hostOf(p.url);

/** The pages the person can choose from for a set: those it has, then the other tabs they have open (of its group, or all of them). */
export function pagesToPick(s: TabsState, group: string | null, set?: PageSet): SetPage[] {
  const out: SetPage[] = [], had = new Set<string>();
  const add = (p: SetPage) => { const key = pageKey(p.url, p.profile); if (key === null || had.has(key)) return; had.add(key); out.push(p); };
  for (const p of set?.pages ?? []) add(p);
  for (const t of s.tabs) {
    if (!canBeInSet(t) || t.snoozedUntil || (group !== null ? t.group !== group : !!t.group || t.pinned)) continue;
    // A tab the set has already is offered as the page the set opens, not as where the person went from there.
    if (set?.pages.some((p) => p.id === t.id && isAt(t, p))) continue;
    add({ id: t.id, url: t.url, title: pageTitle(t), ...(t.profile ? { profile: t.profile } : {}) });
  }
  return out;
}

// ---------------------------------------------------------------- opening

const withSet = (s: TabsState, set: PageSet): TabsState => ({ ...s, sets: (s.sets ?? []).map((x) => (x.id === set.id ? set : x)), rev: s.rev + 1 });

type Reduce = (s: TabsState, a: TabAction) => TabsState;

/** Put the pages of a set that have no tab in the list, in its group: snoozed until `until`, or open. */
function place(s: TabsState, set: PageSet, now: number, until: number | null, reduce: Reduce): { state: TabsState; set: PageSet } {
  const elsewhere = new Map<string, Tab>();
  for (const t of s.tabs) {
    const key = canBeInSet(t) && !t.snoozedUntil ? pageKey(t.url, t.profile) : null;
    if (key !== null && !elsewhere.has(key)) elsewhere.set(key, t);
  }
  const fresh: SetPage[] = [], joins: string[] = [], day = set.day.replaceAll("-", "");
  const pages = set.pages.map((p) => {
    const own = find(s, p.id);
    if (own && (own.pinned || own.snoozedUntil || isAt(own, p))) return p;
    const twin = elsewhere.get(pageKey(p.url, p.profile) ?? "");
    if (twin) {
      // Open already: one that stands by itself joins the group, unless the person is looking at it. Not before the time.
      const loose = !twin.group && !twin.pinned && twin.id !== s.activeId && !set.pages.some((x) => x.id === twin.id);
      if (until !== null || !loose) return p;
      joins.push(twin.id);
      return { ...p, id: twin.id };
    }
    // Its tab went to another site: that one stays as it is, and the page opens in a tab of its own.
    const base = p.id.replace(/_\d{8}$/, "");
    const next = own ? { ...p, id: `${TAB_ID.test(base) ? base : "ps"}_${day}` } : p;
    fresh.push(next);
    return next;
  });
  let state = s;
  if (fresh.length || joins.length) state = reduce(state, { type: "createGroup", id: set.id, name: setName(set), color: set.color, ifMissing: true });
  for (const id of joins) state = reduce(state, { type: "setGroup", id, group: set.id });
  if (fresh.length) {
    state = reduce(state, { type: "openMany", items: fresh.map((p) => ({ id: p.id, url: p.url, title: p.title, group: set.id, now, ...(p.profile ? { profile: p.profile } : {}) })), activateLast: false });
    if (until !== null) for (const p of fresh) state = reduce(state, { type: "snooze", id: p.id, until, now });
  }
  return { state, set: { ...set, pages } };
}

/** The set's tabs that are open in its group. */
export const setTabs = (s: TabsState, set: PageSet): Tab[] =>
  set.pages.flatMap((p) => { const t = find(s, p.id); return t && t.group === set.id && !t.snoozedUntil && canBeInSet(t) ? [t] : []; });

/** One of a set's own tabs: the set speaks for it. */
export const inSet = (s: TabsState, t: Tab): boolean => (s.sets ?? []).some((set) => set.id === t.group && set.pages.some((p) => p.id === t.id));

/** It opened, and nobody has looked at any of its pages since. A group whose tabs were closed was dealt with. */
const untouched = (s: TabsState, set: PageSet): boolean => {
  const open = setTabs(s, set), at = set.opened?.at;
  return at !== undefined && open.length > 0 && open.every((t) => t.id !== s.activeId && t.lastActive <= at);
};

function runSet(s: TabsState, set: PageSet, now: number, reduce: Reduce): TabsState {
  const at = opensAt(set);
  // The tabs that were made ready for this time, and no others: one that the person snoozed is theirs.
  const waiting = set.ready === set.day ? set.pages.flatMap((p) => { const t = find(s, p.id); return t?.snoozedUntil && t.group === set.id && !t.snoozeRepeat && dayOf(t.snoozedUntil) === set.day ? [t.id] : []; }) : [];
  // Without the tabs that were made ready for a time that will not come, and on to the next one.
  const goOn = (x: PageSet): TabsState => { const go = new Set(waiting); return withSet(go.size ? { ...s, tabs: s.tabs.filter((t) => !go.has(t.id)) } : s, { ...later(x, now), ...(at <= now ? { missed: now } : {}) }); };
  if (fromAhead(set, now)) { const { opened, ...rest } = set; return goOn(opened && opened.at <= now ? set : rest); }
  if (at > now) {
    if (at - now > SET_LEAD_MS || set.ready === set.day) return s;
    const placed = place(s, set, now, at, reduce);
    return withSet(placed.state, { ...placed.set, ready: set.day });
  }
  const last = lastDue(set, now);
  if (!timely(last, now)) return goOn(set);
  const unread = untouched(s, set) ? (set.opened?.unread ?? 0) + 1 : 0;
  let state = s;
  for (const id of waiting) state = reduce(state, { type: "unsnooze", id, now });
  const placed = place(state, { ...set, day: dayOf(last) }, now, null, reduce);
  return withSet(placed.state, { ...later(placed.set, now), opened: { at: now, unread } });
}

/** Do what is due for every set: make the pages of one that opens soon ready, and open one whose time has come. However many times were missed, it opens once. */
export const runSets = (s: TabsState, now: number, reduce: Reduce): TabsState => (s.sets ?? []).reduce((next, set) => runSet(next, set, now, reduce), s);

/** Open a set now, whatever its time. Its next time stays, unless it was being made ready for it. */
export function openSetNow(s: TabsState, id: string, now: number, reduce: Reduce): TabsState {
  const set = s.sets?.find((x) => x.id === id);
  if (!set) return s;
  let state = s;
  if (set.ready === set.day) for (const p of set.pages) { const t = find(state, p.id); if (t?.snoozedUntil && t.group === set.id && !t.snoozeRepeat) state = reduce(state, { type: "unsnooze", id: t.id, now }); }
  const placed = place(state, set, now, null, reduce);
  return withSet(placed.state, { ...(set.ready === set.day ? later(placed.set, opensAt(set)) : placed.set), opened: { at: now, unread: 0 } });
}

/** The sets that opened at `now`, and may say so. */
export const openedJustNow = (s: TabsState | undefined, now: number): PageSet[] => (s?.sets ?? []).filter((set) => set.opened?.at === now && set.opened.unread < SET_QUIET_AFTER);

// ---------------------------------------------------------------- loading them

/** The sets that opened and that nobody has looked at yet: news for the new tab page. */
export const setsWaiting = (s: TabsState): PageSet[] => (s.sets ?? []).filter((set) => (set.opened?.unread ?? SET_QUIET_AFTER) < SET_QUIET_AFTER && untouched(s, set));

/** A tab that waits for the time of its set. */
export const beingReadied = (s: TabsState, t: Tab): boolean => (s.sets ?? []).some((set) => set.ready === set.day && set.id === t.group && set.pages.some((p) => p.id === t.id));

/** How long after a set opened its pages are still loaded unasked, when the Browser was not there at the time. */
const LOAD_FOR_MS = 12 * 3_600_000;

export interface SetLoad { tabId: string; /** The address the set has for it. */ url: string; /** The tab was there before: it is brought back to `url` and loaded again. */ again: boolean; /** Names this load, so that a page is tried once before the time and once at it. */ key: string }

/** The pages that should load unseen now, in order: those being made ready, then those of an open set that nobody has looked at. */
export function setLoads(s: TabsState, now: number): SetLoad[] {
  const out: SetLoad[] = [];
  for (const set of s.sets ?? []) {
    const o = set.opened, live = o && o.unread < SET_QUIET_AFTER && now - o.at < LOAD_FOR_MS;
    for (const p of set.pages) {
      const t = find(s, p.id);
      if (!t || t.group !== set.id || t.pinned || t.id === s.activeId || !canBeInSet(t) || !isAt(t, p)) continue;
      if (t.snoozedUntil) { if (set.ready === set.day && !t.snoozeRepeat && dayOf(t.snoozedUntil) === set.day) out.push({ tabId: t.id, url: p.url, again: false, key: `${t.id}:${set.day}` }); }
      else if (live && t.lastActive <= o.at) out.push({ tabId: t.id, url: p.url, again: (t.openedAt ?? 0) < o.at - SET_LEAD_MS - 60_000, key: `${t.id}:${o.at}` });
    }
  }
  return out;
}

// ---------------------------------------------------------------- in words

const count = (n: number) => `${n} ${n === 1 ? "page" : "pages"}`;
/** "Tomorrow 9:00 AM": when it opens next. */
export const nextSaid = (set: PageSet, now: number): string => snoozeLabel(opensAt(set), now);
/** "every weekday at 9:00 AM". */
export const setTimeSaid = (when: SnoozeRepeat): string => repeatSaid(when);
/** One line for every set that opened together. */
export function readyWords(sets: readonly PageSet[]): string {
  const [first, ...more] = sets;
  if (!first) return "";
  if (!more.length) return `${setName(first).slice(0, 40)} is ready: ${count(first.pages.length)}`;
  return `${setName(first).slice(0, 40)} and ${more.length} more ${more.length === 1 ? "set" : "sets"} of pages are ready`;
}
