// What changed in a team's items, as pure functions (docs/design/collaboration-framework.md, "What changed"): what an entry a
// teammate wrote may say, how one person's changes become one entry, which entries go when the room is full, and what is news.
// `teamActivity.ts` feeds these; no signals and no fetch here.
//
// Any teammate's Mini can write the room, so each field is checked. Who did it and when are the Portal's own stamps on the entry:
// one that says another person than its stamp counts for nothing, so nobody can say what somebody else did.
import { ID, actor, time, type Actor } from "@mini/types/discussionIndex";
import { discussionEntryId, shortHash } from "@mini/types/itemDiscussion";
import { parseDid, parseSharedItem, type SharedItem } from "@mini/types/sharedItem";
import type { CoreEntry, CoreOp } from "./coreRooms";
import { namesOf } from "./homeTeam";
import { CORE } from "./layout";

/** Entries the room may hold before the oldest go, and how many then stay. */
export const ACTIVITY_MAX = 200;
export const ACTIVITY_KEEP = 180;
/** The Portal takes at most this many changes at once. */
const DROP_MAX = 50;
/** A person's changes to one item no further apart than this are one entry. */
export const MERGE_MS = 4 * 3_600_000;
/** The different things one entry says were done: the last ones. */
export const DID_KEPT = 2;

/** What one person last did to one item. */
export interface ActivityEntry extends SharedItem {
  id: string;
  app: string;
  view?: string;
  by: Actor;
  /** When, by the Portal's clock. */
  at: number;
  /** In a few words each, oldest first; empty for a change nobody described. */
  did: readonly string[];
  /** The entry's place in the room: later changes have higher ones, on every computer. */
  seq: number;
}
/** An entry's place in the room, also of one that says nothing usable, so that it can go when the room is full. */
export interface ActivitySlot { id: string; seq: number; entry: ActivityEntry | null }

/** One entry for an item and a person: the same in every window of theirs. */
export const activityId = (app: string, key: string, person: string): string => shortHash(`${app}\u0000${key}\u0000${person}`);

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/** An entry as a teammate wrote it, or null when any part that matters is not usable. */
export function parseActivity(e: CoreEntry): ActivityEntry | null {
  const v = e.value;
  if (!isObj(v) || v.v !== 1 || typeof v.app !== "string" || !ID.test(v.app) || v.app === CORE) return null;
  const item = parseSharedItem(v), by = actor(v.by, v.byName), at = time(e.at);
  if (!item || !by || at === null || by.id !== e.by || e.id !== activityId(v.app, item.key, by.id)) return null;
  const did = (Array.isArray(v.did) ? v.did.slice(-DID_KEPT) : []).map(parseDid).filter((d) => d !== undefined);
  return { id: e.id, app: v.app, key: item.key, title: item.title, by, at, did, seq: e.seq, ...(typeof v.view === "string" && ID.test(v.view) ? { view: v.view } : {}) };
}
export const parseSlot = (e: CoreEntry): ActivitySlot => ({ id: e.id, seq: e.seq, entry: parseActivity(e) });

/** The entry as it is written. Its time is not in it: the Portal's is. */
export const activityValue = (e: ActivityEntry): Record<string, unknown> => ({
  v: 1, app: e.app, ...(e.view ? { view: e.view } : {}), key: e.key, title: e.title, by: e.by.id, byName: e.by.name, ...(e.did.length ? { did: e.did } : {}),
});

/** What was done, with the newest last: said twice it is said once, and only the last ones stay. */
export const addDid = (did: readonly string[], more: readonly string[]): string[] => [...did.filter((d) => !more.includes(d)), ...more].slice(-DID_KEPT);

/** A person's change put on what they did to the item before. After a few hours it is a new one, and the old words go. */
export function nextEntry(was: ActivityEntry | null | undefined, c: SharedItem & { app: string; view?: string; by: Actor; did: readonly string[] }, now: number): ActivityEntry {
  return {
    id: activityId(c.app, c.key, c.by.id), app: c.app, ...(c.view ? { view: c.view } : {}), key: c.key, title: c.title, by: c.by, at: now, seq: was?.seq ?? 0,
    did: was && now - was.at < MERGE_MS ? addDid(was.did, c.did) : addDid([], c.did),
  };
}

/** What goes when the room is over its size: the entries changed longest ago, usable or not. */
export function thinned(slots: Iterable<ActivitySlot>): CoreOp[] {
  const all = [...slots];
  if (all.length <= ACTIVITY_MAX) return [];
  return all.sort((a, b) => a.seq - b.seq).slice(0, Math.min(DROP_MAX, all.length - ACTIVITY_KEEP)).map((s) => ({ op: "del", id: s.id, ifSeq: s.seq }));
}

// ---------------------------------------------------------------- the list

/** Somebody's part in a change: a name, and what goes on from it. */
export interface Doing { name: string; did: string }
export interface ChangedItem extends SharedItem {
  /** The same for everyone's changes to this item. */
  id: string;
  app: string;
  view?: string;
  /** The newest change of all. */
  at: number;
  /** Newest first. */
  who: Doing[];
  /** A teammate changed it after the mark. */
  fresh: boolean;
}

const isNews = (e: ActivityEntry, me: string | undefined, mark: number): boolean => e.by.id !== me && e.seq > mark;
const newestFirst = (entries: Iterable<ActivityEntry>): ActivityEntry[] => [...entries].sort((a, b) => b.seq - a.seq);

/**
 * By item: what is new since the mark first, then the rest, each with the newest first. `mark`: the room's seq when the person
 * last looked. Their own changes are in the list and never make an item new.
 */
export function changedItems(entries: Iterable<ActivityEntry>, me: string | undefined, mark: number): ChangedItem[] {
  const out = new Map<string, ChangedItem>();
  for (const e of newestFirst(entries)) {
    const id = discussionEntryId(e.app, e.key), was = out.get(id);
    const doing = { name: e.by.id === me ? "You" : e.by.name, did: e.did.join(" and ") || "changed it" };
    if (was) { was.who.push(doing); was.fresh ||= isNews(e, me, mark); was.at = Math.max(was.at, e.at); continue; }
    out.set(id, { id, app: e.app, ...(e.view ? { view: e.view } : {}), key: e.key, title: e.title, at: e.at, who: [doing], fresh: isNews(e, me, mark) });
  }
  const all = [...out.values()];
  return [...all.filter((i) => i.fresh), ...all.filter((i) => !i.fresh)];
}

/** People named under one item; the rest are counted. */
export const WHO_SHOWN = 3;
export const moreWho = (n: number): string => (n === 1 ? "1 more person" : `${n} more people`);

/**
 * The home page's one line about it, or null when teammates changed nothing since. `shown`: what the page has already, which is
 * not counted again.
 */
export function newsLine(entries: Iterable<ActivityEntry>, me: string | undefined, mark: number, shown: (e: ActivityEntry) => boolean): string | null {
  const news = newestFirst(entries).filter((e) => isNews(e, me, mark)), left = news.filter((e) => !shown(e));
  const [first] = left;
  if (!first) return null;
  const people = [...new Map(left.map((e) => [e.by.id, e.by])).values()];
  const items = new Set(left.map((e) => discussionEntryId(e.app, e.key))).size;
  const what = items === 1 ? first.title : `${items} ${left.length < news.length ? "other " : ""}things`;
  return `${namesOf(people)} changed ${what} since you were here`;
}

// ---------------------------------------------------------------- the mark, on this computer

/** Workspaces and projects a mark is kept for; the one looked at longest ago goes first. */
export const MARKS_MAX = 40;
export function parseMarks(raw: unknown): Record<string, number> {
  return isObj(raw) ? Object.fromEntries(Object.entries(raw).filter((m): m is [string, number] => Number.isSafeInteger(m[1]) && (m[1] as number) >= 0)) : {};
}
export function putMark(all: Record<string, number>, place: string, seq: number): Record<string, number> {
  const { [place]: _old, ...rest } = all;
  return Object.fromEntries([...Object.entries(rest), [place, seq] as const].slice(-MARKS_MAX));
}
/** The mark to go by. None yet, or one from a room that has started over: what is there now counts as seen. */
export const markIn = (mark: number | undefined, head: number): number => (mark === undefined || mark > head ? head : mark);
