// Since you last looked: what changed for the team while this person was away. Pure: what is remembered of the last look, what counts
// as changed, and the words. sinceState.ts keeps the record and reads the rooms; ui/Since.tsx draws it.
//
// What is remembered is what the person saw, not when: for every notice, question, goal, date, duty and link one short mark
// (`base`). What changed is the difference between that and what is there now, so a thing that is removed again is not listed, one
// that was changed twice is listed once, and one that was changed and changed back not at all. `left` names the ones that came while
// the person was away. Whatever comes while they look only moves the mark along: it is on the page, so it was not missed.
//
// All of it is this person's own, in their own storage on this device. Nothing of it is ever in a shared room.
import { dayNumber, dayShown, type TeamDate } from "./dates";
import { beginOf, dayIn, dayText, daysId, turnsId, untilWords, type Duty } from "./duties";
import { coveredFor, coveredMark, daysWords } from "./dutyAway";
import { shown } from "./amounts";
import { ofWords, whereWords, type Goal } from "./goals";
import { nameOf, type Notice } from "./notices";
import { outcomeWords, picksOf, type Question } from "./questions";
import type { RoomEntry, TeamLink } from "./teamLinks";

/** In `storage.kv` (per workspace), one for each room scope: a project has its own. */
export const sinceKey = (scope: string) => `dashboard.since.v1:${scope}`;
/** Gone for less than this it is still the same look: a moment in another app is not being away. */
export const AWAY_MS = 60 * 60_000;
/** More than any list here can hold, and longer than any mark. */
const KEPT_MAX = 300, MARK_MAX = 300;

export const SOURCES = ["questions", "duties", "notices", "goals", "dates", "links"] as const;
export type Source = (typeof SOURCES)[number];
/** One thing the team has now. `mark`: what is remembered of it. `news`: what to say to somebody who last saw `was`, or null. */
export interface Thing { id: string; mark: string; news: (was: string | undefined) => Told | null }
/** `who` did it, when that is worth a word; `did` and the rest go on from there. `need`: it waits for this person. */
export interface Told { need: boolean; at: number; who?: string; did: string; title: string; tail: string }
export interface News extends Told { source: Source; id: string }

export interface Look {
  v: 1; me: string;
  /** When everything had been seen: what the line counts from. */
  at: number;
  /** When the Dashboard was last on screen. */
  on: number;
  /** When this look began, and when the one before it ended. */
  from: number; past: number;
  base: Partial<Record<Source, Record<string, string>>>;
  left: Partial<Record<Source, string[]>>;
  /** Not read yet since the person came back. */
  due: Source[];
}

// ---------------------------------------------------------------- the record

export const firstLook = (me: string, now: number): Look => ({ v: 1, me, at: now, on: now, from: now, past: now, base: {}, left: {}, due: [] });

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** What was kept, or null when it is not this person's or not a record at all. A time that is still to come was a wrong clock's. */
export function parseLook(v: unknown, me: string, now: number): Look | null {
  if (!isObj(v) || v.v !== 1 || v.me !== me || !isObj(v.base) || !isObj(v.left)) return null;
  const time = (t: unknown) => (typeof t === "number" && Number.isFinite(t) && t > 0 ? Math.min(t, now) : now);
  const look: Look = { v: 1, me, at: time(v.at), on: time(v.on), from: time(v.from), past: time(v.past), base: {}, left: {}, due: [] };
  for (const s of SOURCES) {
    const base = v.base[s], left = v.left[s];
    if (!isObj(base)) continue;
    look.base[s] = Object.fromEntries(Object.entries(base).filter((x): x is [string, string] => typeof x[1] === "string" && x[1].length <= MARK_MAX).slice(0, KEPT_MAX));
    if (Array.isArray(left)) look.left[s] = left.filter((id): id is string => typeof id === "string").slice(0, KEPT_MAX);
    if (Array.isArray(v.due) && v.due.includes(s)) look.due.push(s);
  }
  return look;
}

const quiet = (l: Look): boolean => !l.due.length && SOURCES.every((s) => !l.left[s]?.length);
/**
 * The Dashboard is on screen at `now`. After a while away a new look begins, and everything is to be read before it counts as seen.
 * A computer that slept with the Dashboard on screen was away, too.
 */
export function onScreen(l: Look, now: number): Look {
  if (now - l.on >= AWAY_MS) return { ...l, on: now, from: now, past: l.on, due: SOURCES.filter((s) => l.base[s]) };
  return { ...l, on: now, at: quiet(l) ? now : l.at };
}

/** It leaves the screen, or did at `at`. */
export const offScreen = (l: Look, at: number): Look => { const on = Math.max(l.on, at); return { ...l, on, at: quiet(l) ? on : l.at }; };
/** What of a record is worth writing at once: not that the time went on. */
export const gist = (l: Look): string => JSON.stringify({ ...l, on: 0, at: quiet(l) ? 0 : l.at });

const marksOf = (things: readonly Thing[]): Record<string, string> => Object.fromEntries(things.map((t) => [t.id, t.mark]));
/**
 * The Portal has said what there is of one source. What is there the first time ever is not new. `late`: the connection was gone in
 * this look, so what others wrote before it began may only get here now, and was missed as well.
 */
export function readNow(l: Look, source: Source, things: readonly Thing[], late = false): Look {
  const base = l.base[source], due = l.due.filter((s) => s !== source);
  if (!base) return { ...l, base: { ...l.base, [source]: marksOf(things) }, left: { ...l.left, [source]: [] }, due };
  const had = new Set(l.left[source]), back = l.due.includes(source), left: string[] = [], next: Record<string, string> = {};
  let at = l.at;
  for (const t of things) {
    const was = base[t.id], news = t.news(was);
    if (!news || !(had.has(t.id) || back || (late && news.at < l.from))) { next[t.id] = t.mark; continue; }
    if (!had.has(t.id)) at = Math.min(at, l.past);
    left.push(t.id);
    if (was !== undefined) next[t.id] = was;
  }
  return { ...l, at, base: { ...l.base, [source]: next }, left: { ...l.left, [source]: left }, due };
}
/** The person hid this part of the Dashboard: when it shows again, that is a first time. */
export function forgotten(l: Look, source: Source): Look {
  if (!l.base[source]) return l;
  const { [source]: _b, ...base } = l.base, { [source]: _l, ...left } = l.left;
  return { ...l, base, left, due: l.due.filter((s) => s !== source) };
}
/** "All seen": what is there now is what the person has seen. What was not read yet stays to be read. */
export function allSeen(l: Look, now: number, things: Partial<Record<Source, readonly Thing[]>>): Look {
  const base = { ...l.base };
  for (const s of SOURCES) if (base[s] && things[s]) base[s] = marksOf(things[s]);
  return { ...l, at: l.due.length ? l.at : now, on: now, base, left: {} };
}

/** What to list of one source. */
export function missed(l: Look, source: Source, things: readonly Thing[]): News[] {
  const left = new Set(l.left[source]);
  return things.flatMap((t) => { const n = left.has(t.id) ? t.news(l.base[source]?.[t.id]) : null; return n ? [{ ...n, source, id: t.id }] : []; });
}
/** What waits for the person first, then the rest by kind; the latest first within each. */
export const inOrder = (news: readonly News[]): News[] =>
  [...news].sort((a, b) => Number(b.need) - Number(a.need) || SOURCES.indexOf(a.source) - SOURCES.indexOf(b.source) || b.at - a.at || (a.id < b.id ? -1 : 1));

// ---------------------------------------------------------------- what there is, and what is news of it

type Me = string | undefined;
export const noticeThings = (list: readonly Notice[], me: Me, folded: (n: Notice) => boolean): Thing[] => list.map((n) => ({
  id: n.id, mark: String(n.rev),
  news: (was) => (n.by === me || was === String(n.rev) || folded(n) ? null : { need: false, at: n.at, who: nameOf(n), did: was === undefined ? "put up a notice:" : "changed a notice:", title: n.text, tail: "" }),
}));

const CLOSED = "-closed";
/** `answers`: this person may answer. One they answered, or folded away, they have dealt with. */
export const questionThings = (list: readonly Question[], me: Me, answers: boolean, folded: (q: Question) => boolean): Thing[] => list.map((q) => {
  const mark = `${q.rev}${q.closed ? CLOSED : ""}`;
  return {
    id: q.id, mark,
    news: (was) => {
      if (was === mark || folded(q)) return null;
      if (q.closed) return was?.endsWith(CLOSED) || (q.by === me && q.early) ? null : { need: false, at: q.ended, did: "Question closed:", title: q.ask, tail: outcomeWords(q) };
      return q.by === me || picksOf(q, me).length ? null : { need: answers, at: q.at, who: nameOf(q), did: was === undefined ? "asks:" : "changed a question:", title: q.ask, tail: "" };
    },
  };
});

/**
 * A goal that counts itself from tasks says only that it was added: Board does not tell who finished a task, and a person's own
 * is no news to them.
 */
export const goalThings = (list: readonly Goal[], me: Me): Thing[] => list.map((g) => {
  const mark = g.tasks ? "tasks" : `${g.total}|${g.reached ? 1 : 0}|${Math.max(0, ...g.log.map((s) => (s.pending ? 0 : s.seq)))}`;
  return {
    id: g.key, mark,
    news: (was) => {
      if (was === undefined) return g.by === me ? null : { need: false, at: g.at, who: g.name || "A teammate", did: "added a goal:", title: g.title, tail: g.target === null || g.tasks ? "" : whereWords(g) };
      if (g.tasks || was === "tasks") return null;
      const [total = 0, reached = 0, seq = 0] = was.split("|").map(Number), step = g.log.find((s) => !s.pending && s.seq > seq && s.by !== me);
      if (!step || (total === g.total && !!reached === g.reached)) return null;
      const say = (did: string, tail: string): Told => ({ need: false, at: step.at, did, title: g.title, tail });
      if (g.reached && !reached) return say("Goal reached:", g.target === null ? "" : whereWords(g));
      if (g.target === null) return g.reached ? null : say("Goal is no longer done:", "");
      return say("Goal moved:", `from ${shown(total)} to ${shown(g.total)} ${ofWords(g)}`);
    },
  };
});

export const dateThings = (list: readonly TeamDate[], me: Me, now: number): Thing[] => list.map((d) => ({
  id: d.key, mark: d.day,
  news: (was) => (d.by === me || was === d.day ? null : was === undefined
    ? { need: false, at: d.at, who: d.name || "A teammate", did: "added a date:", title: d.title, tail: dayShown(d.day, now) }
    : { need: false, at: d.at, did: "Date moved:", title: d.title, tail: `from ${dayShown(was, now)} to ${dayShown(d.day, now)}` }),
}));

/** A turn is news once it is this person's, whoever or whatever made it so but they themselves. `rows`: the room, for who handed it over. */
export const dutyThings = (list: readonly Duty[], rows: readonly RoomEntry[], me: Me, now: number): Thing[] => list.flatMap((d): Thing[] => {
  const mark = d.on ? d.has.who.id : "", covers = coverThing(d, rows, me, now);
  return [{
    id: d.key, mark,
    news: (was) => {
      if (!d.on || !me || mark !== me || was === me) return null;
      const over = rows.filter((e) => e.id === turnsId(d.key) || e.id === daysId(d.key));
      // After days that somebody covered the turn is theirs again from the day after.
      const today = dayIn(d.zone, now), back = d.covered.filter((c) => c.start === d.has.start).flatMap((c) => c.days).map((day) => (dayNumber(day) ?? 0) + 1).filter((n) => n <= today);
      const last = [{ by: "", at: beginOf(d.zone, back.length ? dayText(Math.max(...back)) : d.has.start) }, d, ...over].reduce((a, b) => (b.at > a.at ? b : a));
      return last.by === me ? null : { need: true, at: last.at, did: "Your turn:", title: d.title, tail: untilWords(d, now) };
    },
  }, ...(covers ? [covers] : [])];
});
/** So many of them stay under the longest mark. */
const COVERS = "+days", COVERS_KEPT = 5;
/** The thing itself, for a line that says something of a part of it. */
export const placeOf = (id: string): string => (id.endsWith(COVERS) ? id.slice(0, -COVERS.length) : id);
/** Single days of a duty that somebody covers are news to the two they are about, once each, when somebody else arranged it. */
function coverThing(d: Duty, rows: readonly RoomEntry[], me: Me, now: number): Thing | null {
  const all = me ? coveredFor(d, me, now).slice(-COVERS_KEPT) : [], row = rows.find((e) => e.id === daysId(d.key)), today = dayText(dayIn(d.zone, now));
  if (!row || !all.length) return null;
  return {
    id: `${d.key}${COVERS}`, mark: all.map(coveredMark).join(","),
    news: (was) => {
      const had = new Set(was?.split(","));
      // Days this person has today are told as their turn, and those they had and are over as nothing.
      const c = row.by === me ? undefined : all.find((x) => !had.has(coveredMark(x)) && (x.for.id === me || (x.days.some((day) => day > today) && !(d.has.who.id === me && x.days.includes(today)))));
      if (!c) return null;
      const over = c.days.every((day) => day < today);
      return { need: c.who.id === me, at: row.at, ...(c.who.id === me ? { did: `You cover for ${c.for.name}:` } : { who: c.who.name, did: over ? "covered for you:" : "covers for you:" }), title: d.title, tail: daysWords(c.days, now) };
    },
  };
}

export const linkThings = (list: readonly TeamLink[], me: Me): Thing[] => list.map((l) => ({
  id: l.key, mark: "1",
  news: (was) => (was !== undefined || l.added.by === me ? null : { need: false, at: l.added.at, who: l.added.name || "A teammate", did: "added a link:", title: l.title, tail: "" }),
}));

// ---------------------------------------------------------------- words

/** "since Friday", in the reader's own days. */
export function sinceWords(at: number, now: number): string {
  const d = new Date(at), n = new Date(now), day = (back: number) => new Date(n.getFullYear(), n.getMonth(), n.getDate() - back);
  if (d >= day(0)) return `since ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
  if (d >= day(1)) return "since yesterday";
  return `since ${d >= day(6) ? d.toLocaleDateString(undefined, { weekday: "long" }) : d.toLocaleDateString(undefined, { day: "numeric", month: "long", ...(d.getFullYear() === n.getFullYear() ? {} : { year: "numeric" }) })}`;
}
export const lineWords = (n: number, at: number, now: number): string => `${n} ${n === 1 ? "thing" : "things"} changed ${sinceWords(at, now)}`;
