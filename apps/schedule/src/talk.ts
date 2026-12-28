// What to talk about: the short shared agenda of one time of a team event, in the collab room "schedule-talk" beside the
// shared schedule. Pure: TalkView.tsx opens the room and draws.
//
// Whose point an entry is comes from `by`, the person the Portal recorded, so a point is an entry that only its author ever
// writes: its id ends in that person's id, and one that does not is nobody's. What anyone may do with it is written beside it,
// each in an entry of its own, so that two people doing two things to one point never undo each other:
//
//   p~<key>~<author>   the point: its words, and the time of the event it was added for
//   t~<key>~<author>   it was ticked off
//   r~<key>~<author>   where it stands, once somebody moved it
//   w~<key>~<author>   the later time of the event it was brought to
//   l~<event>          an event that was one date of a series until it was changed alone: that date's points go with it.
//                      With `onwards` it is the series from that date on, and the points of every later date go along
//   f~<event>          an event that was made to follow a time of another one ("Plan a follow-up"), and which time that was. Nothing
//                      goes along: the two are one family, so what one left to do is there at the other
//
// What a meeting left behind is in the same room under ids of its own (cameOfIt.ts). A Schedule from before that finds them
// unknown here and leaves them alone, as this one does with whatever comes later.
//
// A point keeps when its time started and when the event did, as an answer does (replies.ts), so it follows an event that moves.
import { dayOfReply } from "./replies";
import { MINUTE, addDays, dayKey, expandEvents, firstIndexFrom, lastDay, nthDay, startOfDay, startOnDay, type Person, type ScheduleEvent, type Stored } from "./model";

export const TALK_ROOM = "schedule-talk";
export const POINT_MAX = 200;
/** The most points one meeting holds, and the most that one press adds. */
export const AGENDA_MAX = 40;
export const PASTE_MAX = 20;
/** A point is kept this long after its day, or, while it is open and the event repeats, after the next one; its author's Schedule then removes it. */
export const KEEP_DAYS = 30;
/** What a meeting left behind is there to look up for longer. */
export const KEEP_LEFT_DAYS = 90;
/** The most entries one opening removes, and one request holds. */
export const BATCH_MAX = 50;
export const NAME_MAX = 80;
/** Points stand this far apart, so another fits between two. */
const GAP = 1000;
const HALF_DAY = 720 * MINUTE;
export const DAY = 1440 * MINUTE;

/** Which time of which event: when it started, and when the event itself (a series: its first time) did. */
export interface Place { event: string; start: number; of: number }
/** Which date an event came from, and whether every later one came along. */
export interface Link extends Place { onwards?: true }
export interface Point extends Place { text: string; at: number; /** The author's name as they had it, for when nothing here names them. */ name: string }
export interface Tick { done: true }
export interface Rank { at: number }
export type TalkValue = Point | Tick | Rank | Place | Link;
export interface TalkEntry { id: string; value: unknown; by: string; seq: number; /** When the Portal stored it. */ at?: number; pending?: true | undefined }
export type TalkOp = { op: "set"; id: string; value: TalkValue; ifSeq?: number } | { op: "del"; id: string; ifSeq?: number };

export const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isId = (x: unknown): x is string => typeof x === "string" && x.length > 0 && x.length <= 200;
export const isPlace = (v: Record<string, unknown>): boolean => isId(v.event) && Number.isSafeInteger(v.start) && Number.isSafeInteger(v.of);
export const oneLine = (text: string): string => text.replace(/[\p{Cc}\s]+/gu, " ").trim();
export const cut = (text: string, max: number): string => { const t = oneLine(text); return t.length <= max ? t : `${t.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "").trim()}…`; };

export function talkProblem(id: string, value: unknown): string | null {
  if (!isRecord(value)) return "This must be an object.";
  switch (id.slice(0, 2)) {
    case "p~": return typeof value.text !== "string" || !oneLine(value.text) || value.text.length > POINT_MAX || typeof value.name !== "string" || value.name.length > NAME_MAX
      || !Number.isFinite(value.at) || !isPlace(value) ? "This point is not valid." : null;
    case "t~": return value.done === true ? null : "This tick is not valid.";
    case "r~": return Number.isFinite(value.at) ? null : "This order is not valid.";
    case "w~": case "l~": case "f~": return isPlace(value) ? null : "This time is not valid.";
    default: return "This is not something Schedule knows.";
  }
}

const POINT_ID = /^p~[A-Za-z0-9-]{8,64}~/;
const isPointOf = (id: string, by: string): boolean => !!by && POINT_ID.exec(id)?.[0].length === id.length - by.length && id.endsWith(by);
export const pointId = (key: string, author: string): string => `p~${key}~${author}`;
export const tickId = (point: string): string => `t${point.slice(1)}`;
export const rankId = (point: string): string => `r${point.slice(1)}`;
export const placeId = (point: string): string => `w${point.slice(1)}`;
export const linkId = (event: string): string => `l~${event}`;
export const followId = (event: string): string => `f~${event}`;
/** Everything that says something about a point, and the point. */
const allOf = (point: string): string[] => [point, tickId(point), rankId(point), placeId(point)];

// ------------------------------------------------------------------ reading

/** Where a point belongs now. `on`: the event happens that day; false when that date of a series was deleted. */
export interface Home { event: string; day: string; start: number; on: boolean }
export interface TalkPoint { id: string; by: string; name: string; text: string; done: boolean; tickedBy: string | null; at: number; seq: number; pending: boolean; home: Home; /** Where it was added, when it was brought here from another time. */ came: Home | null }
export interface Talk {
  /** The points of one time of an event, in order. */
  of: (event: string, day: string) => readonly TalkPoint[];
  all: readonly TalkPoint[];
  /** The series an event was one date of, when it was. */
  seriesOf: (event: string) => string;
  /** Every event that is one row of meetings with this one, itself too: its series, dates and splits of that, and follow-ups in either direction. */
  family: (event: string) => ReadonlySet<string>;
  /** The time of another event that this one was made to follow, as that stands now. */
  follows: (event: string) => Home | null;
}
type Events = ReadonlyMap<string, ScheduleEvent>;
type Links = ReadonlyMap<string, { id: string; place: Link }[]>;

function homeOf(p: Place, events: Events, links: Links): Home | null {
  // The date was changed alone and is an event by itself now. How far into the series it stands is the same however the series moved.
  const into = (l: { place: Link }) => (p.start - p.of) - (l.place.start - l.place.of);
  const mine = links.get(p.event) ?? [], alone = mine.find((l) => !l.place.onwards && Math.abs(into(l)) < HALF_DAY);
  const itself = alone && events.get(alone.id);
  if (itself) return { event: alone.id, day: dayKey(itself.start), start: itself.start, on: true };
  // Or it is one of the dates that became a series of their own: the last such split before it. There it stands as far in as it stood after that date.
  const later = mine.filter((l) => l.place.onwards && l.id !== p.event && into(l) > -HALF_DAY).sort((a, b) => into(a) - into(b))[0];
  const start = later && events.get(later.id)?.start;
  if (later && start !== undefined) return homeOf({ event: later.id, start: start + into(later), of: start }, events, new Map([...links].filter(([from]) => from !== p.event)));
  const e = events.get(p.event);
  if (!e) return null;
  const day = dayOfReply(e, p);
  if (day !== null) return { event: p.event, day, start: startOnDay(e, day) ?? e.start, on: true };
  if (!e.skipped?.length) return null;
  const { skipped: _skipped, ...whole } = e;
  const was = dayOfReply(whole, p);
  return was === null ? null : { event: p.event, day: was, start: startOnDay(whole, was) ?? p.start, on: false };
}

interface Read { points: { entry: TalkEntry; value: Point; place: Place }[]; get: (id: string) => TalkEntry | undefined; links: Links; /** What each follow-up follows. */ follows: ReadonlyMap<string, Place> }
function read(entries: readonly TalkEntry[], events: Events): Read {
  const by = new Map<string, TalkEntry>();
  const links = new Map<string, { id: string; place: Link }[]>(), follows = new Map<string, Place>();
  for (const e of entries) {
    if (talkProblem(e.id, e.value) !== null) continue;
    by.set(e.id, e);
    if (e.id.startsWith("f~")) {
      const id = e.id.slice(2), place = e.value as Place;
      if (events.has(id) && place.event !== id) follows.set(id, place);
      continue;
    }
    const alone = e.id.startsWith("l~") ? e.id.slice(2) : "";
    if (!events.has(alone)) continue;
    const place = e.value as Link;
    links.set(place.event, [...(links.get(place.event) ?? []), { id: alone, place }]);
  }
  const points = [...by.values()].filter((e) => isPointOf(e.id, e.by)).map((entry) => {
    const value = entry.value as Point, brought = by.get(placeId(entry.id))?.value as Place | undefined;
    // Brought to an event that is gone: it is back where it was.
    return { entry, value, place: brought && (events.has(brought.event) || links.has(brought.event)) ? brought : value };
  });
  return { points, get: (id) => by.get(id), links, follows };
}

/** Where something kept for one time of an event belongs now, as `readTalk` finds it for a point. */
export function homesOf(entries: readonly TalkEntry[], events: Events): (place: Place) => Home | null {
  const { links } = read(entries, events);
  return (place) => homeOf(place, events, links);
}

/** Who goes on from whom, both ways: a row of meetings is all that hang together, however many steps apart, also where they go round. */
function familiesOf({ links, follows }: Pick<Read, "links" | "follows">): Talk["family"] {
  const beside = new Map<string, Set<string>>();
  const join = (a: string, b: string) => { for (const [x, y] of [[a, b], [b, a]] as const) { const had = beside.get(x); if (had) had.add(y); else beside.set(x, new Set([y])); } };
  for (const [from, list] of links) for (const l of list) join(from, l.id);
  for (const [id, place] of follows) join(id, place.event);
  const known = new Map<string, ReadonlySet<string>>();
  return (event) => {
    const had = known.get(event);
    if (had) return had;
    // A set is walked in the order it grows, so this goes on until nobody new is found.
    const all = new Set([event]);
    for (const id of all) for (const next of beside.get(id) ?? []) all.add(next);
    for (const id of all) known.set(id, all);
    return all;
  };
}

const inOrder = (a: TalkPoint, b: TalkPoint): number => a.at - b.at || (a.id < b.id ? -1 : 1);

/** The agendas in the room. Anything malformed, or a point written under another person's id, is left out. */
export function readTalk(entries: readonly TalkEntry[], events: Events, names: ReadonlyMap<string, string> = new Map()): Talk {
  const { points, get, links, follows } = read(entries, events);
  const all = points.flatMap(({ entry, value, place }): TalkPoint[] => {
    const home = homeOf(place, events, links);
    const tick = get(tickId(entry.id));
    return !home ? [] : [{
      id: entry.id, by: entry.by, name: names.get(entry.by) || cut(value.name, NAME_MAX) || "Someone", text: oneLine(value.text), done: !!tick, tickedBy: tick?.by ?? null,
      at: (get(rankId(entry.id))?.value as Rank | undefined)?.at ?? value.at, seq: entry.seq, home, came: place === value ? null : homeOf(value, events, links),
      pending: !!entry.pending || !!tick?.pending,
    }];
  }).sort(inOrder);
  const meetings = new Map<string, TalkPoint[]>();
  for (const p of all) {
    if (!p.home.on) continue;
    const key = `${p.home.event}@${p.home.day}`, list = meetings.get(key);
    if (list) list.push(p); else meetings.set(key, [p]);
  }
  const series = new Map([...links].flatMap(([from, list]) => list.map((l) => [l.id, from] as const)));
  return { all, of: (event, day) => meetings.get(`${event}@${day}`) ?? [], seriesOf: (event) => series.get(event) ?? event, family: familiesOf({ links, follows }),
    follows: (event) => { const place = follows.get(event); return place ? homeOf(place, events, links) : null; } };
}

/** One time of an event, as it is now. */
export interface Meeting { event: string; day: string; start: number; end: number }
export interface LastTime { start: number; points: TalkPoint[] }

const inFamily = (talk: Talk, event: string, events: Events): Stored[] =>
  [...talk.family(event)].flatMap((id) => { const value = events.get(id); return value ? [{ id, value, private: false, readOnly: true }] : []; });
/** Whether an event is ever more than one time: it repeats, or another goes on from it. */
const goesOn = (talk: Talk, event: string, events: Events): boolean => (events.get(event)?.repeat ?? "none") !== "none" || talk.family(event).size > 1;
/** Whether this is the time of its family that comes next, or is on now: no earlier time is still ahead, and this one is not over. */
export const comesNext = (talk: Talk, m: Pick<Meeting, "event" | "start" | "end">, events: Events, now: number): boolean =>
  m.end > now && !expandEvents(inFamily(talk, m.event, events), { start: now, end: m.start }).some((o) => o.value.start < m.start);

/**
 * What was not ticked off last time, offered for the next one and for no later one. Last time is the latest earlier date with
 * points, once it is over. A date that was deleted counts at once: what was to be talked about there was not.
 */
export function lastTime(talk: Talk, m: Meeting, events: Events, now: number): LastTime | null {
  if (m.end <= now || !goesOn(talk, m.event, events)) return null;
  const family = talk.family(m.event), earlier = (h: Home | null): h is Home => !!h && family.has(h.event) && h.start < m.start;
  // A point that was brought on counts for the date it left, or taking all of them would offer what the date before that left open.
  const last = talk.all.flatMap((p) => [p.home, p.came]).filter(earlier).reduce<Home | null>((l, h) => (!l || h.start > l.start ? h : l), null);
  if (!last) return null;
  const event = events.get(last.event);
  if (last.on && event && last.start + (event.end - event.start) > now) return null;
  if (!comesNext(talk, m, events, now)) return null;
  const points = talk.all.filter((p) => p.home.event === last.event && p.home.day === last.day && !p.done);
  return points.length > 0 ? { start: last.start, points } : null;
}

// ------------------------------------------------------------------ adding

/** What a pasted line starts with when it comes from a list. */
const BULLET = /^\s*(?:(?:[-*+•–—]|\d{1,3}[.)])\s+)?(?:\[[ xX]?\]\s+)?/;
/** One point for each line; empty lines are none. The marks of a list go only when there is more than one line. */
export function linesOf(text: string): string[] {
  const lines = text.split(/\r\n?|[\n\u2028\u2029]/).map(oneLine).filter(Boolean);
  return lines.length < 2 ? lines : lines.map((l) => l.replace(BULLET, "")).filter(Boolean);
}
/** Why these lines cannot be added, or null. */
export function linesProblem(lines: readonly string[]): string | null {
  const long = lines.findIndex((l) => l.length > POINT_MAX);
  if (long < 0) return null;
  return `${lines.length === 1 ? "Keep a point" : `Line ${long + 1} is too long. Keep each point`} under ${POINT_MAX} characters.`;
}

/** Adds `lines` after what is there. `now` only orders them, and never puts a new one before an old one when clocks differ. */
export function addOps(lines: readonly string[], o: { place: Place; points: readonly TalkPoint[]; me: Person; now: number; newKey: () => string }): TalkOp[] {
  const first = Math.max(o.now, (o.points[o.points.length - 1]?.at ?? 0) + GAP), name = cut(o.me.name, NAME_MAX);
  return lines.map((text, i) => ({ op: "set", id: pointId(o.newKey(), o.me.id), value: { text, ...o.place, at: first + i * GAP, name } }));
}

// ------------------------------------------------------------------ order, removing, tidying

/** Puts a point at place `to` of its list. One entry is written, or all of them when nothing fits between two any more. */
export function moveOps(points: readonly TalkPoint[], id: string, to: number): TalkOp[] {
  const point = points.find((p) => p.id === id), rest = points.filter((p) => p.id !== id);
  const at = Math.min(rest.length, Math.max(0, to));
  if (!point || points[at] === point) return [];
  const above = rest[at - 1], below = rest[at];
  const between = !above ? (below as TalkPoint).at - GAP : !below ? above.at + GAP : (above.at + below.at) / 2;
  const set = (p: TalkPoint, n: number): TalkOp => ({ op: "set", id: rankId(p.id), value: { at: n } });
  if ((!above || between > above.at) && (!below || between < below.at)) return [set(point, between)];
  const first = points[0]?.at ?? 0;
  return [...rest.slice(0, at), point, ...rest.slice(at)].map((p, i) => set(p, first + i * GAP));
}

/** Takes entries out of a room, with whatever stands beside them. */
export const removeOps = (point: string, has: (id: string) => boolean): TalkOp[] => allOf(point).filter(has).map((id) => ({ op: "del", id }));

/** When a repeating event happens next after a day, or null. */
function nextAfter(e: ScheduleEvent, day: number): number | null {
  if ((e.repeat ?? "none") === "none") return null;
  const last = lastDay(e) ?? Infinity, skipped = new Set(e.skipped);
  for (let k = firstIndexFrom(e, addDays(startOfDay(day), 1)), i = 0; i <= skipped.size; i++, k++) {
    const d = nthDay(e, k);
    if (d > last) return null;
    if (!skipped.has(dayKey(d))) return d;
  }
  return null;
}

/** Its one time is so long over that nothing before it is kept either. */
const followsLongAgo = (e: ScheduleEvent | undefined, now: number): boolean => !!e && (e.repeat ?? "none") === "none" && e.start + KEEP_LEFT_DAYS * DAY < now;

/** This person's entries that say nothing any more: old points, points of an event that is gone, and what stands beside no point. */
export function staleTalk(entries: readonly TalkEntry[], me: string, now: number, events: Events, exists: (event: string) => boolean): string[] {
  const { points, get, links } = read(entries, events);
  const old = (start: number) => start + KEEP_DAYS * DAY < now;
  const gone = points.filter(({ entry, place }) => {
    if (entry.by !== me || entry.pending) return false;
    const home = homeOf(place, events, links);
    if (!home) return !exists(place.event) || old(place.start);
    const e = events.get(home.event);
    return old(Math.max(home.start, (e && !get(tickId(entry.id)) && nextAfter(e, home.start)) || 0));
  });
  const ids = new Set(entries.map((e) => e.id));
  const beside = entries.filter((e) => e.by === me && !e.pending && (/^[trw]~/.test(e.id) ? !ids.has(`p${e.id.slice(1)}`)
    : e.id.startsWith("f~") ? !exists(e.id.slice(2)) || followsLongAgo(events.get(e.id.slice(2)), now)
    : e.id.startsWith("l~") && (!exists(e.id.slice(2)) || !(e.value as Link).onwards && (events.get(e.id.slice(2))?.start ?? now) + KEEP_LEFT_DAYS * DAY < now))).map((e) => e.id);
  // A point goes with everything beside it, or not this time.
  const out: string[] = [];
  for (const p of gone) {
    const with_ = allOf(p.entry.id).filter((id) => ids.has(id));
    if (out.length + with_.length > BATCH_MAX) break;
    out.push(...with_);
  }
  return [...out, ...beside].slice(0, BATCH_MAX);
}

// ------------------------------------------------------------------ words

export const pointsSaid = (n: number): string => `${n} ${n === 1 ? "point" : "points"}`;

/** What someone else just did to the list, said once; empty when there is nothing to say. */
export function newsOf(before: readonly TalkPoint[], after: readonly TalkPoint[], me: string): string {
  const was = new Map(before.map((p) => [p.id, p]));
  const added = after.filter((p) => !was.has(p.id) && p.by !== me), ticked = after.filter((p) => p.done && p.tickedBy !== me && was.get(p.id)?.done === false);
  const [one] = added, [done] = ticked;
  return [
    !one ? "" : added.length === 1 ? `${one.name} added “${cut(one.text, 80)}”.` : `${pointsSaid(added.length)} were added.`,
    !done ? "" : ticked.length === 1 ? `“${cut(done.text, 80)}” was ticked off.` : `${pointsSaid(ticked.length)} were ticked off.`,
  ].filter(Boolean).join(" ");
}
