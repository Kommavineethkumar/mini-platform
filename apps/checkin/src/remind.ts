// "Remind me to check in": which days and what time, one reminder for each project, and one card at the top of Mini when it is time.
// Pure: remindRun.ts asks the host, the portal and the Board; useRemind.ts and RemindDialog.tsx draw it.
//
// The card's words hold no task title, whoever is looking: the island shows an app's words as they are, also while Mini presents.
import { bare, type Context, type Update } from "./core";
import { authorId, isAutomatic } from "./checkinBody";
import { dayWords, localDay } from "./days";

export interface Place extends Context { /** What the project (or workspace) is called; "" when that is not known. */ name: string }
export interface Reminder { id: string; place: Place; /** 0 for Sunday to 6 for Saturday. */ days: number[]; /** "HH:MM", where the person is. */ time: string; /** Minutes east of UTC the host was told. */ offset: number }
/** Everything kept about reminders in one workspace. `showing`: the card that is up, `write`: a press on Write it that a view has yet to act on. */
export interface Book { list: Reminder[]; showing?: Mark; write?: Mark; /** The one-time offer was made. */ offered?: true }
export interface Mark { id: string; at: number }

export const RUN = "checkin.remind.run.v1", SET = "checkin.remind.set.v1", OFF = "checkin.remind.off.v1", ANSWER = "checkin.remind.answer.v1";
/** One card at a time: a second one takes the first one's place. */
export const CARD_ID = "checkin-reminder";
export const MINUTE = 60_000, HOUR = 60 * MINUTE;
/** An unanswered card keeps another project's waiting this long. */
export const HOLD = HOUR;
/** The check-in the third of which brings the offer. */
export const OFFER_AFTER = 3;
export const WEEKDAYS = [1, 2, 3, 4, 5], EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
/** Monday first, as the rest of Check-ins counts weeks. */
export const WEEK = [1, 2, 3, 4, 5, 6, 0];

export const placeId = (c: Context): string => bare(c.project) || "own";
export const sameDays = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every(d => b.includes(d));

const realTime = (v: unknown): v is string => typeof v === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v);
/** The days and time as they may be kept, or what is wrong with them. */
export function readWhen(days: unknown, time: unknown): { days: number[]; time: string } | string {
  const list = Array.isArray(days) ? [...new Set(days)].filter((d): d is number => Number.isInteger(d) && d >= 0 && d <= 6).sort((a, b) => a - b) : [];
  if (!list.length) return "Pick at least one day.";
  return realTime(time) ? { days: list, time } : "Pick a time, like 17:30.";
}

const text = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);
const mark = (v: unknown): Mark | undefined => {
  const m = v as Partial<Mark> | null | undefined;
  return typeof m?.id === "string" && typeof m.at === "number" ? { id: m.id, at: m.at } : undefined;
};
export function readBook(v: unknown): Book {
  const b = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const list = (Array.isArray(b.list) ? b.list : []).flatMap((x: unknown): Reminder[] => {
    const r = (x && typeof x === "object" ? x : {}) as Record<string, unknown>, p = (r.place && typeof r.place === "object" ? r.place : {}) as Record<string, unknown>;
    const id = text(r.id), workspace = text(p.workspace), when = readWhen(r.days, r.time);
    if (!id || !workspace || typeof when === "string") return [];
    const place: Place = { workspace, name: text(p.name) ?? "" };
    for (const k of ["account", "org", "project"] as const) { const at = text(p[k]); if (at) place[k] = at; }
    return [{ id, place, ...when, offset: typeof r.offset === "number" ? r.offset : 0 }];
  });
  const showing = mark(b.showing), write = mark(b.write);
  return { list, ...(showing ? { showing } : {}), ...(write ? { write } : {}), ...(b.offered === true ? { offered: true } : {}) };
}

// ------------------------------------------------------------------ in words

const dayName = (d: number, style: "long" | "short") => new Date(2024, 0, 7 + d, 12).toLocaleDateString(undefined, { weekday: style });
export const dayLong = (d: number): string => dayName(d, "long");
export const dayShort = (d: number): string => dayName(d, "short");
const listed = (words: string[]): string => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);
export function daysWords(days: readonly number[]): string {
  if (sameDays(days, EVERY_DAY)) return "Every day";
  if (sameDays(days, WEEKDAYS)) return "Weekdays";
  if (sameDays(days, [0, 6])) return "Weekends";
  return listed(WEEK.filter(d => days.includes(d)).map(d => (days.length > 2 ? dayShort(d) : `${dayLong(d)}s`)));
}
/** "5:30 PM" or "17:30", the way this computer writes a time. */
export const clock = (at: number): string => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).replace(/\s+/g, " ");
export function timeWords(time: string): string {
  const [h = 0, m = 0] = time.split(":").map(Number);
  return clock(new Date(2024, 0, 7, h, m).getTime());
}
/** "Weekdays at 5:30 PM". */
export const whenWords = (r: Pick<Reminder, "days" | "time">): string => `${daysWords(r.days)} at ${timeWords(r.time)}`;
/** The same inside a sentence: "weekdays at 5:30 PM", "on Mondays at 9:00 AM". */
export function whenInside(r: Pick<Reminder, "days" | "time">): string {
  const words = whenWords(r);
  return /^(?:Every|Weekdays|Weekends)/.test(words) ? words.replace(/^./, c => c.toLowerCase()) : `on ${words}`;
}

// ------------------------------------------------------------------ when

/** The next time it is due after `now`, where this computer is. */
export function nextDue(r: Pick<Reminder, "days" | "time">, now: number): number {
  const [h = 0, m = 0] = r.time.split(":").map(Number), d = new Date(now);
  for (let i = 0; i < 8; i++) {
    const at = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i, h, m);
    if (at.getTime() > now && r.days.includes(at.getDay())) return at.getTime();
  }
  return now;
}
/** Minutes this computer is east of UTC then. */
const eastAt = (at: number): number => -new Date(at).getTimezoneOffset() || 0;
/** The time as it falls on the day of `now`. */
const dueOnDay = (r: Pick<Reminder, "time">, now: number): number => { const [h = 0, m = 0] = r.time.split(":").map(Number), d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime(); };
/**
 * Minutes east of UTC at the next time it is due: the host keeps a fixed offset, so a clock change needs a new one. On the last day
 * before the clocks go back that one would ring again an hour after today's, so today's stays: the next day it rings an hour early,
 * says nothing (`isEarly`) and is set right.
 */
export function offsetFor(r: Pick<Reminder, "days" | "time">, now: number): number {
  const at = nextDue(r, now), next = eastAt(at), today = dueOnDay(r, now), again = today + (eastAt(today) - next) * MINUTE;
  return again > now && again !== at && r.days.includes(new Date(now).getDay()) ? eastAt(now) : next;
}
/** The host rang up to two hours before the time, by the offset from before the clocks changed. */
export const isEarly = (r: Pick<Reminder, "time">, rang: number): boolean => { const ahead = dueOnDay(r, rang) - rang; return ahead > MINUTE && ahead <= 2 * HOUR; };

/** The host's entry. Of the times missed while Mini was closed only the newest runs, and remindRun.ts drops it unless it is from today. */
export const hostEntry = (r: Reminder) => ({ id: `remind.${r.id}`.slice(0, 64), action: RUN, input: { id: r.id }, label: `Remind you to check in${r.place.name ? ` on ${r.place.name}` : ""}`,
  enabled: true, daily: r.time, days: r.days, tzOffsetMinutes: r.offset, missed: "once" as const });
/** Asking again later today. The host has no entry that runs once, so the run takes it away. */
export const againEntry = (r: Reminder, minutes: number, tries = 0) => ({ id: `again.${r.id}`.slice(0, 64), action: RUN, input: { id: r.id, again: true, ...(tries ? { tries } : {}) },
  label: `Remind you to check in again${r.place.name ? ` on ${r.place.name}` : ""}`, enabled: true, every: Math.max(1, Math.ceil(minutes)), missed: "once" as const });
export const sameDay = (a: number, b: number): boolean => localDay(a) === localDay(b);

// ------------------------------------------------------------------ whether to say anything

/** Whether this person wrote a check-in here today. `me` is their id in a shared project, or "only-me". */
export const checkedInToday = (feed: readonly Update[], me: string | "only-me", now: number): boolean =>
  feed.some(u => sameDay(u.createdAt, now) && !isAutomatic(u) && (me === "only-me" || authorId(u) === me));
/** How many check-ins this person wrote here, of those that were read. */
export const ownCount = (feed: readonly Update[], me: string | "only-me"): number => feed.filter(u => !isAutomatic(u) && (me === "only-me" || authorId(u) === me)).length;

/** What happened since the last check-in. `null`: it could not be read, so the reminder comes without a count. */
export type News = { finished: number; changed: number } | null;
export interface Card { title: string; subtitle: string }
const things = (n: number) => `${n} ${n === 1 ? "thing" : "things"}`;
/** `last`: when the person last checked in here, or null for never. */
export function cardWords(name: string, news: News, last: number | null, now: number): Card {
  const place = name.replace(/[\p{Cc}\u2028\u2029\u202a-\u202e\u2066-\u2069]+/gu, " ").replace(/\s+/g, " ").trim(), short = [...place];
  const since = last === null ? "in the last 7 days" : `since ${dayWords(last, now)}`;
  const title = `Time to check in${place ? ` on ${short.length > 48 ? `${short.slice(0, 47).join("").trimEnd()}…` : place}` : ""}`;
  const n = news?.finished ? `${things(news.finished)} finished ${since}` : news?.changed ? `${news.changed} ${news.changed === 1 ? "update" : "updates"} ${since}` : last === null ? "Your first one here" : `Your last one was ${dayWords(last, now)}`;
  return { title, subtitle: n };
}

// ------------------------------------------------------------------ where a card is from

// A press on the card reaches Check-ins in the workspace the person is in, which may be another one, and brings only the
// button's id (64 characters). So that id says where the reminder is kept: the account and the workspace, in a shorter spelling.
const HEX = /^[0-9a-f]{32}$/;
const pack = (hex: string) => (hex.match(/.{1,5}/g) ?? []).map(p => Number.parseInt(p, 16).toString(32).padStart(p.length === 5 ? 4 : 2, "0")).join("");
const unpack = (s: string): string | null => {
  const hex = (s.match(/.{1,4}/g) ?? []).map(p => Number.parseInt(p, 32).toString(16).padStart(p.length === 4 ? 5 : 2, "0")).join("");
  return HEX.test(hex) ? hex : null;
};
export type Answer = "write" | "later" | "posted" | "dismissed";
/** The id of a button on the card. A place whose ids look different gets a plain id, which works in its own workspace. */
export function buttonId(answer: "write" | "later", c: Context): string {
  const own = /^local:ws_([0-9a-f]{32})$/.exec(c.workspace), team = /^acct_([0-9a-f]{32})\/ws_([0-9a-f]{32})$/.exec(c.workspace);
  return own?.[1] ? `${answer}.${pack(own[1])}` : team?.[1] && team[2] ? `${answer}.${pack(team[1])}.${pack(team[2])}` : answer;
}
export function readButton(action: unknown): { answer: "write" | "later"; context: Context | null } | null {
  const m = typeof action === "string" ? /^(write|later)(?:\.([0-9a-v]{26}))?(?:\.([0-9a-v]{26}))?$/.exec(action) : null;
  if (!m) return null;
  const answer = m[1] as "write" | "later", ids = [m[2], m[3]].flatMap(p => { const id = p ? unpack(p) : null; return id ? [id] : []; });
  return { answer, context: ids.length === 2 ? { account: `acct_${ids[0]}`, workspace: `acct_${ids[0]}/ws_${ids[1]}` } : ids.length === 1 ? { workspace: `local:ws_${ids[0]}` } : null };
}
