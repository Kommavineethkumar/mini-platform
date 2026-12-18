// Live sessions from the Schedule (Labs, `labsLiveAhead`): the live sessions planned in Schedule, shown on Creative's list
// before they start, as tickets that warm up as the start nears. People say they're in (or maybe, or can't), get one quiet
// reminder a few minutes before, and when it starts, one clear "starting now" moment that takes them straight in.
//
// Schedule answers what is planned (`schedule.live.upcoming.v1`, interface `live.events`); Creative never writes to the
// schedule. Planning one opens Schedule's own New event form with Live in Mini on. Who is in is Creative's own shared room
// ("going"), one entry per person per session, which only that person writes.
//
// Everything here is pure, so the warmth, the words and who to nudge are tested without a screen.
import { dateText, isKind, parseParams, SESSION_ID, type Kind, type Opening, type Person } from "./model";

export const LIVE_AHEAD_ACTION = "schedule.live.upcoming.v1";
export const SCHEDULE_APP = "dev.mini.schedule";
export const GOING_ROOM = "going";
/** At most this many tickets from one answer. */
export const AHEAD_MAX = 8;
export const MINUTE = 60_000;
/** How long before the start the quiet reminder comes. */
export const REMIND_AHEAD = 5 * MINUTE;
/** How long after the start the "starting now" moment can still come, for someone who opens Creative a little late. */
export const START_WINDOW = 10 * MINUTE;
/** The ticket's fuse burns through the last hour before the start. */
export const FUSE = 60 * MINUTE;

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const line = (x: unknown, max: number): string => typeof x === "string" ? x.replace(/\s+/g, " ").trim().slice(0, max) : "";

/** Creative's `labsLiveAhead` setting. */
export const liveAheadLab = (settings: Record<string, unknown> | undefined | null): boolean => settings?.labsLiveAhead === true;

/** One live session on the schedule, ready to show and to open. */
export interface Ahead {
  /** What "Go in" opens: the same session, title, kind and times Schedule's own "Join in Mini" hands over. */
  opening: Opening & { starts: number; ends: number };
  /** The event in Schedule. */
  eventId: string;
  host: Person;
  /** Ids of the people asked to come. */
  invited: string[];
  repeating: boolean;
}

/**
 * What Schedule answered, read strictly: anything that is not a live session with real times is left out, never guessed.
 * The params Schedule sends are read by the same `parseParams` that reads "Join in Mini", so a session opened from a ticket
 * is the very session the schedule's own button opens.
 */
export function readAhead(raw: unknown): Ahead[] {
  const list = isRecord(raw) && Array.isArray(raw.sessions) ? raw.sessions : [];
  const out: Ahead[] = [];
  const seen = new Set<string>();
  for (const s of list.slice(0, AHEAD_MAX * 2)) {
    if (!isRecord(s) || !isRecord(s.host)) continue;
    const opening = parseParams(s.params);
    if (!opening || opening.starts === undefined || opening.ends === undefined || seen.has(opening.session)) continue;
    const hostId = line(s.host.id, 200);
    if (!hostId) continue;
    seen.add(opening.session);
    out.push({
      opening: opening as Ahead["opening"],
      eventId: line(s.eventId, 200),
      host: { id: hostId, name: line(s.host.name, 80) || "Someone" },
      invited: Array.isArray(s.invited) ? s.invited.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 200).slice(0, 64) : [],
      repeating: s.repeating === true,
    });
    if (out.length >= AHEAD_MAX) break;
  }
  return out.sort((a, b) => a.opening.starts - b.opening.starts || (a.opening.session < b.opening.session ? -1 : 1));
}

// ------------------------------------------------------------------ warmth: how near the start is

/**
 * later: not today. today: later today. hour: within the hour (the fuse burns). soon: the last ten minutes (the ticket
 * breathes). now: the first minutes after the start (the moment). on: running for a while. over: ended.
 */
export type Warmth = "later" | "today" | "hour" | "soon" | "now" | "on" | "over";

const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

export function warmthOf(starts: number, ends: number, now: number): Warmth {
  if (now >= ends) return "over";
  if (now >= starts) return now - starts < START_WINDOW ? "now" : "on";
  const left = starts - now;
  if (left <= 10 * MINUTE) return "soon";
  if (left <= FUSE) return "hour";
  return sameDay(starts, now) ? "today" : "later";
}

/** How much of the fuse has burned: 0 an hour or more before the start, 1 at the start. */
export function fuseOf(starts: number, now: number): number {
  return Math.max(0, Math.min(1, 1 - (starts - now) / FUSE));
}

const TIME: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };
const WEEKDAY: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" };

/** "Today", "Tomorrow" or "Fri, Dec 20": the day the session starts, said from today. */
export function dayWords(starts: number, now: number): string {
  if (sameDay(starts, now)) return "Today";
  if (sameDay(starts, now + 86_400_000)) return "Tomorrow";
  return dateText(starts, WEEKDAY);
}

/** The two lines of time on a ticket: when it starts, and how far away that is (or how far in it is). */
export function whenWords(starts: number, ends: number, now: number): { when: string; near: string } {
  const when = `${dayWords(starts, now)} · ${dateText(starts, TIME)}`;
  const w = warmthOf(starts, ends, now);
  if (w === "over") return { when, near: "Ended" };
  if (w === "now") return { when, near: "Starting now" };
  if (w === "on") return { when, near: `On now · ${Math.floor((now - starts) / MINUTE)} min in` };
  const left = starts - now;
  if (left < MINUTE) return { when, near: "In a moment" };
  if (left < 60 * MINUTE) { const m = Math.ceil(left / MINUTE); return { when, near: `In ${m} min` }; }
  if (left < 24 * 60 * MINUTE) { const h = Math.round(left / (60 * MINUTE)); return { when, near: h === 1 ? "In an hour" : `In ${h} hours` }; }
  const days = Math.round((new Date(starts).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
  return { when, near: days <= 1 ? "Tomorrow" : `In ${days} days` };
}

/** The big date on the ticket's stub: weekday and day of the month. */
export function stubOf(starts: number): { weekday: string; day: string } {
  return { weekday: dateText(starts, { weekday: "short" }), day: dateText(starts, { day: "numeric" }) };
}

// ------------------------------------------------------------------ who is in

export const ANSWERS = ["in", "maybe", "out"] as const;
export type Answer = (typeof ANSWERS)[number];
export const ANSWER_WORDS: Record<Answer, string> = { in: "I'm in", maybe: "Maybe", out: "Can't make it" };

/** One person's answer for one session. */
export interface Going { session: string; who: Person; answer: Answer; at: number }

export const goingId = (session: string, personId: string): string => `${session}~${personId}`;

/** The "going" room's `validate`: one answer, under the id of the session and the person who gave it. */
export function validGoing(id: string, value: unknown): string | null {
  if (!isRecord(value) || !isRecord(value.who)) return "An answer must say who it is from.";
  const { session, who, answer, at } = value as Record<string, unknown> & { who: Record<string, unknown> };
  if (typeof session !== "string" || !SESSION_ID.test(session)) return "An answer must name a session.";
  if (typeof who.id !== "string" || !who.id || who.id.length > 190 || typeof who.name !== "string" || who.name.length > 80) return "An answer must say who it is from.";
  if (id !== goingId(session, who.id)) return "An answer is kept under its session and person.";
  if (typeof answer !== "string" || !(ANSWERS as readonly string[]).includes(answer)) return "An answer is in, maybe or out.";
  if (typeof at !== "number" || !Number.isSafeInteger(at) || at < 0) return "An answer needs a time.";
  return null;
}

/** The answers given for one session, from entries of the room. An entry someone wrote for another person is not counted. */
export interface Answers { in: Person[]; maybe: Person[]; out: Person[]; mine?: Answer }

export function answersFor(entries: readonly { id: string; value: Going; by?: string }[], session: string, me: Person): Answers {
  const out: Answers = { in: [], maybe: [], out: [] };
  const latest = new Map<string, Going>();
  for (const e of entries) {
    const v = e.value;
    if (v.session !== session || validGoing(e.id, v) !== null) continue;
    // Only the person writes their own answer: a personal workspace's "me" is the one exception, as nobody else is there.
    if (e.by !== undefined && e.by !== v.who.id && v.who.id !== "me") continue;
    const had = latest.get(v.who.id);
    if (!had || v.at >= had.at) latest.set(v.who.id, v);
  }
  for (const v of [...latest.values()].sort((a, b) => a.at - b.at)) {
    out[v.answer].push(v.who);
    if (v.who.id === me.id) out.mine = v.answer;
  }
  return out;
}

/** "Ana is in", "Ana and Kenji are in", "Ana, Kenji and 3 more are in": who is coming, in a line. */
export function goingWords(a: Answers, me: Person): string {
  const names = a.in.map((p) => (p.id === me.id ? "You" : p.name));
  // "You" first: it is what the person looks for.
  names.sort((x, y) => (x === "You" ? -1 : y === "You" ? 1 : 0));
  if (names.length === 0) return a.maybe.length > 0 ? `${a.maybe.length} maybe` : "Nobody has said yet";
  const lead = names.length === 1 ? names[0] ?? "" : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names[0]}, ${names[1]} and ${names.length - 2} more`;
  const verb = names.length === 1 && lead !== "You" ? "is" : "are";
  return `${lead} ${verb} in${a.maybe.length > 0 ? ` · ${a.maybe.length} maybe` : ""}`;
}

/** Whether this person is expected: they host it, said they're in, or were asked and have not said no. */
export function expected(ahead: Ahead, answers: Answers, me: Person): boolean {
  if (answers.mine === "out") return false;
  return ahead.host.id === me.id || answers.mine === "in" || answers.mine === "maybe" || ahead.invited.includes(me.id);
}

// ------------------------------------------------------------------ the reminder and the moment

export type Nudge = { kind: "remind" | "start"; ahead: Ahead; key: string };

/**
 * The one nudge to show now, or null: "start" while a session the person is expected at has just started, else "remind" in
 * the few minutes before it starts. A session the person is already in, and one already told, is skipped.
 */
export function nudgeOf(aheads: readonly Ahead[], answersOf: (session: string) => Answers, me: Person, now: number, told: ReadonlySet<string>, inSession?: string): Nudge | null {
  let remind: Nudge | null = null;
  for (const a of aheads) {
    const { session, starts, ends } = a.opening;
    if (session === inSession || now >= ends || !expected(a, answersOf(session), me)) continue;
    const startKey = `start:${session}:${starts}`;
    if (now >= starts && now - starts < START_WINDOW && !told.has(startKey)) return { kind: "start", ahead: a, key: startKey };
    const remindKey = `remind:${session}:${starts}`;
    if (!remind && now < starts && starts - now <= REMIND_AHEAD && !told.has(remindKey) && !told.has(startKey)) remind = { kind: "remind", ahead: a, key: remindKey };
  }
  return remind;
}

/** The words of a nudge: a headline and who is hosting and coming. */
export function nudgeWords(n: Nudge, answers: Answers, me: Person, now: number): { head: string; sub: string } {
  const { title, starts } = n.ahead.opening;
  const host = n.ahead.host.id === me.id ? "You're hosting" : `${n.ahead.host.name} hosts`;
  const coming = answers.in.filter((p) => p.id !== me.id).length;
  const sub = coming > 0 ? `${host} · ${coming} ${coming === 1 ? "other is" : "others are"} in` : host;
  if (n.kind === "start") return { head: `${title} is starting`, sub };
  const m = Math.max(1, Math.ceil((starts - now) / MINUTE));
  return { head: `${title} starts in ${m} min`, sub };
}

/** Told nudges are kept on this device for a day, so a reload does not tell them again. */
export const TOLD_KEY = "mini.creative.liveAhead.told";

export function readTold(raw: string | null, now: number): Map<string, number> {
  const out = new Map<string, number>();
  try {
    const v = raw ? JSON.parse(raw) as unknown : null;
    if (isRecord(v)) for (const [k, t] of Object.entries(v)) if (typeof t === "number" && now - t < 86_400_000 && k.length <= 200) out.set(k, t);
  } catch { /* unreadable: start afresh */ }
  return out;
}

export const writeTold = (told: ReadonlyMap<string, number>): string => JSON.stringify(Object.fromEntries([...told].slice(-50)));

/** What Schedule's New event form opens with when a session is planned from here. */
export function planParams(kind: Kind | undefined, title?: string): { plan: { kind: Kind; title: string } } {
  return { plan: { kind: kind && isKind(kind) ? kind : "brainstorm", title: (title ?? "").slice(0, 120) } };
}
