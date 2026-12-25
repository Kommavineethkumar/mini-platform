// "Go round together": a team reads its check-ins one person at a time, and everyone who joined sees the same person. Pure:
// useRound.ts keeps the room and RoundPage.tsx draws it.
//
// The project's shared room "round" (this app's own) holds one entry, whatever is going on, so it cannot grow. Whoever wrote it
// last is leading: that is the user id the Portal recorded (`by`), never a name inside it. Every step is written only if the entry
// is still the one that was on the page, so two presses in the same moment move the round once. Who has joined is presence, which
// goes by itself when they leave or close their laptop, and a round with nobody in it is over.
import { authorId, isAutomatic } from "./checkinBody";
import type { Update } from "./core";
import { blockersOf, type BlockerTask, type Reply, type Thread } from "./replies";

export const ROOM = "round", KEY = "round";
export const STOPS_MAX = 60;
const NAME_MAX = 80, ID_MAX = 200;

export interface Person { id: string; name: string }
export interface RoundValue {
  kind: "round"; id: string;
  /** When the day began for whoever started it, so everyone means the same "today" whatever their time zone. */
  since: number;
  /** The people in the order the round takes them, the one it is at, and the furthest it has been. */
  stops: Person[]; at: number; far: number;
  /** What to call whoever wrote this, when the project no longer knows them. */
  name: string;
  /** When it began, by the Portal's clock. Left out in the first entry, whose own time says it. */
  began?: number;
  over?: true;
  /** Those the round went over because they were away. Whoever is taken after all is no longer in it. */
  passed?: string[];
}
export interface RoundEntry { id: string; value: RoundValue; seq: number; by: string; at: number; pending?: true }

const text = (v: unknown, max: number, min = 1): v is string => typeof v === "string" && v.trim().length >= min && v.length <= max;
const time = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const index = (v: unknown, below: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v < below;

/** Why a value cannot be kept, or null. What does not fit is refused on the way out and left out on the way in. */
export function roundProblem(id: string, value: unknown): string | null {
  const v = value as Partial<Record<keyof RoundValue, unknown>> | null;
  if (id !== KEY || !v || typeof v !== "object" || v.kind !== "round" || !text(v.id, ID_MAX) || !text(v.name, NAME_MAX, 0) || !time(v.since)) return "not a round";
  const stops = v.stops;
  if (!Array.isArray(stops) || !stops.length || stops.length > STOPS_MAX || !stops.every(s => s && text(s.id, ID_MAX) && text(s.name, NAME_MAX, 0))
    || new Set(stops.map(s => s.id)).size !== stops.length) return "a round needs its people, each once";
  if (!index(v.far, stops.length) || !index(v.at, v.far + 1)) return "a round needs to be at one of its people";
  return (v.began === undefined || time(v.began)) && (v.over === undefined || v.over === true) ? null : "a round needs real times";
}

// ------------------------------------------------------------------ who it goes round

export const dayStart = (now: number): number => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
const WEEK = 7 * 86_400_000;
const named = (name: string | undefined): string => (name ?? "").replace(/\s+/g, " ").trim().slice(0, NAME_MAX).replace(/[\uD800-\uDBFF]$/, "").trimEnd();

/** What people wrote themselves, by who they are, oldest first. A post that does not say who wrote it is nobody's turn. */
export function written(feed: readonly Update[], from: number): (Update & { who: string })[] {
  return feed.flatMap(u => {
    const id = authorId(u), raw = String((u.author as { id?: unknown } | undefined)?.id);
    return !id || raw.startsWith("bot:") || isAutomatic(u) || u.createdAt < from ? [] : [{ ...u, who: id }];
  }).sort((a, b) => a.createdAt - b.createdAt);
}
/** Each person's latest check-in of the round's day. */
export function todays(feed: readonly Update[], since: number): Map<string, Update> {
  return new Map(written(feed, since).map(({ who, ...u }) => [who, u]));
}
/** Those with a check-in today in the order they first posted, then whoever checked in this past week or is `here`, by name. */
export function whoToAsk(feed: readonly Update[], here: readonly Person[], since: number): Person[] {
  const out = new Map<string, Person>();
  const add = (id: string, name: string | undefined) => { if (!out.has(id)) out.set(id, { id, name: named(name) }); };
  for (const u of written(feed, since)) add(u.who, u.author?.name);
  const rest = [...written(feed, since - WEEK).map(u => ({ id: u.who, name: u.author?.name ?? "" })), ...here];
  for (const p of rest.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))) add(p.id, p.name);
  return [...out.values()].slice(0, STOPS_MAX);
}
/** Whoever joined or posted since it began and is not in it yet. They go last, so nobody's place changes. */
export function newcomers(value: RoundValue, feed: readonly Update[], here: readonly Person[]): Person[] {
  const has = new Set(value.stops.map(s => s.id)), posted = new Set(todays(feed, value.since).keys()), joined = new Set(here.map(p => p.id));
  return whoToAsk(feed, here, value.since).filter(p => !has.has(p.id) && (posted.has(p.id) || joined.has(p.id))).slice(0, STOPS_MAX - value.stops.length);
}
/** Worth offering: somebody has checked in today, and there is somebody else to read it with. */
export function canGoRound(feed: readonly Update[], me: string, others: boolean, now: number): boolean {
  const since = dayStart(now);
  return todays(feed, since).size > 0 && (others || whoToAsk(feed, [], since).some(p => p.id !== me));
}

// ------------------------------------------------------------------ moving

export const passedOf = (v: RoundValue): string[] => Array.isArray(v.passed) ? v.passed.filter(id => typeof id === "string") : [];
/** Whoever the round goes over: `gone` says that they are away and not here. Not those it was at already. */
export const goesOver = (v: RoundValue, i: number, gone: (id: string) => boolean): boolean => {
  const id = v.stops[i]?.id;
  return id !== undefined && i !== v.at && (i > v.far || passedOf(v).includes(id)) && gone(id);
};
/** Where a step leads, or -1. */
export function stepTo(v: RoundValue, by: 1 | -1, gone: (id: string) => boolean): number {
  let at = v.at + by;
  while (at >= 0 && at < v.stops.length && goesOver(v, at, gone)) at += by;
  return at < v.stops.length ? at : -1;
}
const withPassed = (v: RoundValue, ids: readonly string[]): RoundValue => { const { passed: _, ...rest } = v; return ids.length ? { ...rest, passed: [...ids] } : rest; };
export function step(value: RoundValue, by: 1 | -1, gone: (id: string) => boolean = () => false): RoundValue | null {
  const at = stepTo(value, by, gone);
  if (at < 0) return null;
  const over = by > 0 ? value.stops.slice(value.at + 1, at).filter((_, i) => goesOver(value, value.at + 1 + i, gone)).map(s => s.id) : [];
  const passed = [...new Set([...passedOf(value), ...over])].filter(id => id !== value.stops[at]?.id);
  return withPassed({ ...value, at, far: Math.max(value.far, at) }, passed);
}
/** Somebody's turn now, wherever they stood: right after the one it is at, so that nobody else's place changes. */
export function takeNow(v: RoundValue, id: string): RoundValue | null {
  const from = v.stops.findIndex(s => s.id === id), who = v.stops[from], now = v.stops[v.at];
  if (!who || !now || from === v.at) return null;
  const rest = v.stops.filter(s => s.id !== id), at = rest.indexOf(now) + 1;
  return withPassed({ ...v, stops: [...rest.slice(0, at), who, ...rest.slice(at)], at, far: from > v.far ? v.far + 1 : Math.max(v.far, at) }, passedOf(v).filter(x => x !== id));
}
/** How long a round counts as going before anyone in it has been heard from: presence comes a moment after the entry. */
export const GRACE_MS = 45_000;
/** `heard`: someone in it is here. Both ways, as this computer's clock may differ from the Portal's. */
export const isGoing = (e: Pick<RoundEntry, "value" | "at">, heard: boolean, now: number): boolean => !e.value.over && (heard || Math.abs(now - e.at) < GRACE_MS);

// ------------------------------------------------------------------ what was raised

export interface RaisedBlocker { key: string; who: string; text: string; task?: BlockerTask & { state: "made" }; /** The task was linked while the round went on. */ during: boolean }
export interface Raised { blockers: RaisedBlocker[]; replies: { to: string; reply: Reply }[] }
/** Only from the check-ins the round got to. `until` is when it ended, when that is known. Both times are the Portal's, like the replies' own. */
export function raised(value: RoundValue, began: number, until: number | undefined, feed: readonly Update[], thread: (on: string) => Thread, nameOf: (p: Person) => string): Raised {
  const today = todays(feed, value.since), out: Raised = { blockers: [], replies: [] };
  const during = (at: number) => at >= began && (until === undefined || at <= until);
  for (const stop of value.stops.slice(0, value.far + 1)) {
    const u = today.get(stop.id), who = nameOf(stop);
    if (!u) continue;
    const { tasks, replies } = thread(u.id);
    for (const b of blockersOf(u)) {
      const task = tasks.find((t): t is BlockerTask & { state: "made" } => t.state === "made" && t.key === b.key);
      out.blockers.push({ key: b.key, who, text: b.text, ...(task ? { task } : {}), during: !!task && during(task.at) });
    }
    for (const reply of replies) if (during(reply.at)) out.replies.push({ to: who, reply });
  }
  out.replies.sort((a, b) => a.reply.at - b.reply.at);
  return out;
}

const NAMES = 3;
/** "Ben", "Ben and Cara", "Ben, Cara, Dev and 4 more". */
export function listNames(names: readonly string[]): string {
  if (names.length < 2) return names.join("");
  return names.length <= NAMES + 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : `${names.slice(0, NAMES).join(", ")} and ${names.length - NAMES} more`;
}
