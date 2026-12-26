// What changed in a team's items, as pure functions (docs/design/collaboration-framework.md, "What changed"): what an entry a
// teammate wrote may say, how one person's changes become one entry, which entries go when the room is full, and what is news.
// `teamActivity.ts` feeds these; no signals and no fetch here.
//
// What an entry says, and whose it is, is read with `@mini/types/teamActivity`, as apps read it.
import type { Actor } from "@mini/types/discussionIndex";
import { discussionEntryId } from "@mini/types/itemDiscussion";
import type { SharedItem } from "@mini/types/sharedItem";
import { DID_KEPT, DID_STOPPED, TAKEN_BACK, activityId, isTakenBack, parseActivity, type ActivityEntry } from "@mini/types/teamActivity";
import type { CoreEntry, CoreOp } from "./coreRooms";
import { namesOf } from "./homeTeam";

export { DID_KEPT, activityId, parseActivity, type ActivityEntry } from "@mini/types/teamActivity";

/** Entries the room may hold before the oldest go, and how many then stay. */
export const ACTIVITY_MAX = 200;
export const ACTIVITY_KEEP = 180;
/** The Portal takes at most this many changes at once. */
const DROP_MAX = 50;
/** A person's changes to one item no further apart than this are one entry. */
export const MERGE_MS = 4 * 3_600_000;
/** An entry's place in the room, also of one that says nothing usable, so that it can go when the room is full. */
export interface ActivitySlot { id: string; seq: number; entry: ActivityEntry | null; /** An item was taken back here: older lines about it count no more. */ taken?: true }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

export const parseSlot = (e: CoreEntry): ActivitySlot => ({ id: e.id, seq: e.seq, entry: parseActivity(e), ...(isTakenBack(e.value) ? { taken: true as const } : {}) });

/** When (`seq`) the item with this `discussionEntryId` was last taken back, or 0. */
export const takenAt = (slots: ReadonlyMap<string, ActivitySlot> | undefined, id: string): number => { const s = slots?.get(id); return s?.taken ? s.seq : 0; };
/** The lines that count: about items that were not taken back since. */
export const liveEntries = (slots: ReadonlyMap<string, ActivitySlot> | undefined): ActivityEntry[] =>
  [...(slots?.values() ?? [])].flatMap(({ entry: e }) => (e && e.seq > takenAt(slots, discussionEntryId(e.app, e.key)) ? [e] : []));

/**
 * What takes an item out of the room: everyone's lines about it, then the mark that it was taken back.
 * No more than the Portal takes at once; `more` when there are others.
 */
export function takenOps(slots: ReadonlyMap<string, ActivitySlot>, id: string): { ops: CoreOp[]; more: boolean } {
  const lines = [...slots.values()].filter((s) => s.entry && discussionEntryId(s.entry.app, s.entry.key) === id);
  return {
    ops: [...lines.slice(0, DROP_MAX - 1).map((s) => ({ op: "del" as const, id: s.id, ifSeq: s.seq })), { op: "set", id, value: TAKEN_BACK, ifSeq: slots.get(id)?.seq ?? 0 }],
    more: lines.length >= DROP_MAX,
  };
}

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
export interface Doing { name: string; did: string; /** The person themselves. */ me?: true }
export interface ChangedItem extends SharedItem {
  /** The same for everyone's changes to this item. */
  id: string;
  app: string;
  view?: string;
  /** The newest change of all. */
  at: number;
  /** The newest change by a teammate; absent when only the person changed it. */
  theirsAt?: number;
  /** Newest first. */
  who: Doing[];
  /** A teammate changed it after the mark. */
  fresh: boolean;
  /** It is new, and one the person hears about (state/itemYours.ts). */
  yours: boolean;
}

const isNews = (e: ActivityEntry, me: string | undefined, mark: number): boolean => e.by.id !== me && e.seq > mark;
const newestFirst = (entries: Iterable<ActivityEntry>): ActivityEntry[] => [...entries].sort((a, b) => b.seq - a.seq);

/**
 * By item: what is new since the mark first, the person's own items (`yours`, by the item's id) before the others, then the rest,
 * each with the newest first. `mark`: the room's seq when the person last looked. Their own changes are in the list and never make
 * an item new.
 */
export function changedItems(entries: Iterable<ActivityEntry>, me: string | undefined, mark: number, yours: (id: string) => boolean = () => false): ChangedItem[] {
  const out = new Map<string, ChangedItem>();
  for (const e of newestFirst(entries)) {
    const id = discussionEntryId(e.app, e.key), was = out.get(id);
    const mine = e.by.id === me, theirsAt = Math.max(was?.theirsAt ?? 0, mine ? 0 : e.at);
    const doing: Doing = { name: mine ? "You" : e.by.name, did: e.did.join(" and ") || "changed it", ...(mine ? { me: true } : {}) };
    if (was) { was.who.push(doing); was.fresh ||= isNews(e, me, mark); was.at = Math.max(was.at, e.at); if (theirsAt) was.theirsAt = theirsAt; continue; }
    out.set(id, { id, app: e.app, ...(e.view ? { view: e.view } : {}), key: e.key, title: e.title, at: e.at, ...(theirsAt ? { theirsAt } : {}), who: [doing], fresh: isNews(e, me, mark), yours: false });
  }
  const all = [...out.values()];
  for (const i of all) i.yours = i.fresh && yours(i.id);
  return [...all.filter((i) => i.yours), ...all.filter((i) => i.fresh && !i.yours), ...all.filter((i) => !i.fresh)];
}

/** People named under one item; the rest are counted. */
export const WHO_SHOWN = 3;
/** The kit's `ago` inside a sentence: "just now", "yesterday". A date keeps its capital. */
export const agoWords = (said: string): string => said.replace(/^(Just now|Yesterday)$/, (w) => w.toLowerCase());
export const moreWho = (n: number): string => (n === 1 ? "1 more person" : `${n} more people`);

/**
 * The home page's one line about it, or null when teammates changed nothing since. `shown`: what the page has already, which is
 * not counted again. An item that is `yours` is named first: "Launch plan and 4 other things".
 */
export function newsLine(entries: Iterable<ActivityEntry>, me: string | undefined, mark: number, shown: (e: ActivityEntry) => boolean, yours: (id: string) => boolean = () => false): string | null {
  // That somebody keeps a thing of theirs to themselves again is in the list, and no news of a thing.
  const news = newestFirst(entries).filter((e) => isNews(e, me, mark) && e.did.at(-1) !== DID_STOPPED), left = news.filter((e) => !shown(e));
  const [first] = left;
  if (!first) return null;
  const people = [...new Map(left.map((e) => [e.by.id, e.by])).values()];
  const items = new Set(left.map((e) => discussionEntryId(e.app, e.key))).size;
  const named = items > 1 ? left.find((e) => yours(discussionEntryId(e.app, e.key))) : undefined;
  const what = items === 1 ? first.title : named ? `${named.title} and ${items === 2 ? "1 other thing" : `${items - 1} other things`}` : `${items} ${left.length < news.length ? "other " : ""}things`;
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
