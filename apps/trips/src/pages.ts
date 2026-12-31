// The public page of a booking (a flight's status, a venue's own page) that Mini watches for the person, or only the page it was added from: its address, how often it is
// looked at as the day comes near, and what it said differently. Pure.
//
// This is never part of a trip. It is kept by itself (pageStore.ts), so nothing that carries a trip further can take it along: not the
// team's rooms, not a file, not a copy of the trip. What a page says is somebody else's text. It is shown as that, and it changes
// nothing in the trip: the person does, in the booking's own form.
import { clip, lastDayOf, problem, type Booking } from "./core";
import { isDay } from "./days";
import { TYPE_NAMES } from "./plan";

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const URL_MAX = 2000, SAID_MAX = 200, LINES_MAX = 6;

/** How the last look went. "signin": the page asks for one, so what is behind it is not read. "ended": the person ended the watch in the Browser.
 *  "link": it is not looked at, and only the way back to it is kept. */
export type PageState = "waiting" | "ok" | "signin" | "failed" | "ended" | "link";
/** Whether Mini looks at it. */
export const isWatched = (p: { state: PageState }): boolean => p.state !== "ended" && p.state !== "link";
/** One detail of a page, before and now. Empty: it was not there, or is not any more. */
export interface Line { was: string; now: string }
/** What the page said when the person last looked, and what it says now, however often it changed in between. */
export interface News { lines: Line[]; at: number; times: number; /** Something changed that the Browser could not hand over: it is known that it did, not what. */ more?: true }
export interface BookingPage {
  v: 1; booking: string; url: string; since: number;
  state: PageState; checked?: number; news?: News;
  /** The moment of the latest change that was taken in. */
  heard?: number;
  /** The change that the person was last sent a notice of, by its moment. */
  rung?: number;
  /** For a flight, train or bus: a notice may come at any hour in the last hours before it leaves. Only when the person said so. */
  anyHour?: true;
  /** The entries of such notices that are still in the island. */
  cards?: string[];
  /** What the Browser was last asked for. Left out while it watches nothing. */
  told?: string;
  /** The day its booking was found gone. It can still come back, and then the page is watched again. */
  gone?: string;
}
/** Without lines: only that something changed is known. */
export interface PageChange { lines: readonly Line[]; at: number }

// ------------------------------------------------------------------ the address

/** This computer, the network around it, or a bare number: no page that everyone can open. */
const NEARBY = /^(?:localhost|[^.]+|\[.*\]|[\d.]+|.*\.(?:local|localhost|internal|lan|home|test))$/i;
/** What a person typed or pasted as a page's address, in full. */
export function pageUrl(typed: unknown): string {
  const s = typeof typed === "string" ? typed.trim() : "";
  if (!s) throw problem("Paste the address of the page.");
  if (s.length > URL_MAX) throw problem("That address is too long.");
  let u: URL | null = null;
  try { u = /\s/.test(s) ? null : new URL(/^[a-z][a-z\d+.-]*:(?!\d)/i.test(s) ? s : `https://${s}`); } catch { /* said below */ }
  if (!u || (u.protocol !== "https:" && u.protocol !== "http:")) throw problem("That is not the address of a web page. It looks like example.com/flight.");
  if (u.username || u.password) throw problem("This address has a name or password in it. Use the address of a page that everyone can open.");
  if (NEARBY.test(u.hostname.replace(/\.$/, ""))) throw problem("Use the address of a page that everyone can open.");
  return u.href;
}
export const siteOf = (url: string): string => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; } };

const letters = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
/** Whether `text` has the booking's code in it. */
export function holdsCode(text: string, { code }: Pick<Booking, "code">): boolean {
  const c = letters(code ?? "");
  let plain = text;
  try { plain = decodeURIComponent(text); } catch { /* as it is */ }
  return c.length >= 4 && letters(plain).includes(c);
}
/** What the watch is called where Mini lists it or tells of it: never with the code. */
export const pageName = (b: Pick<Booking, "title" | "type" | "code">): string => (holdsCode(b.title, b) ? TYPE_NAMES[b.type] : b.title);

// ------------------------------------------------------------------ how often

/** `every`: minutes between two looks. `next`: when that changes. `stop`: when the looks end for good. */
export interface Pace { every: number; next: number; stop: number }

const parts = (day: string, time: string): [number, number, number, number, number] => [Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8)), Number(time.slice(0, 2)), Number(time.slice(3))];
const utc = (day: string, time: string): number => Date.UTC(...parts(day, time));
/** By this computer's clock. */
const here = (day: string, time: string): number => new Date(...parts(day, time)).getTime();
/** A booking's times are local to a place that nobody named. The first clock on Earth shows them 14 hours before UTC does, the last one 12 hours after. */
const EARLY = 14 * HOUR, LATE = 12 * HOUR;
/** A late departure is still on its page this long. */
const DELAY = 3 * HOUR;

type When = Pick<Booking, "type" | "from" | "fromTime">;
const isRide = ({ type }: Pick<Booking, "type">): boolean => type === "flight" || type === "train" || type === "bus";
/** Whoever is about to leave is where it leaves from, so this computer's clock is the right one for the last hours. */
const LAST = 4 * HOUR;
/** When a flight, train or bus leaves. Null for anything else, and without a time. */
export const leavesAt = (b: When): number | null => (isRide(b) && isDay(b.from) && b.fromTime ? here(b.from, b.fromTime) : null);
/** The hours in which a notice may come at any time, where the person chose that. */
export const inLastHours = (b: When, now: number): boolean => { const at = leavesAt(b); return at !== null && now >= at - LAST && now < at; };

/** How often to look at a booking's page at `now`. Null once it is over, or without a day. */
export function paceOf(b: Pick<Booking, "type" | "from" | "fromTime" | "to" | "toTime">, now: number): Pace | null {
  if (!isDay(b.from)) return null;
  const ride = isRide(b), leaves = leavesAt(b), late = LATE + (ride ? DELAY : 0);
  // By the clocks of two places an end can read earlier than the start: then the day itself is the end.
  const landsBefore = !!b.to && b.to < b.from, ends = b.toTime && !landsBefore && (b.to || !b.fromTime || b.toTime > b.fromTime) ? b.toTime : "23:59";
  const stop = utc(lastDayOf(b), ends) + late;
  if (now >= stop) return null;
  const first = utc(b.from, b.fromTime ?? "00:00") - EARLY, last = ride || !b.to ? stop : utc(b.from, b.fromTime ?? "23:59") + late;
  const spans: [number, number, number][] = [[0, stop, 24 * 60], [first - 14 * DAY, last, 12 * 60], [first - 3 * DAY, last, 3 * 60], [first - DAY, last, ride ? 60 : 3 * 60]];
  if (leaves !== null) spans.push([leaves - LAST, leaves + DELAY, 15]);
  return {
    stop,
    every: Math.min(...spans.filter(([from, to]) => now >= from && now < to).map(([, , every]) => every)),
    next: Math.min(stop, ...spans.flatMap((s) => s.slice(0, 2)).filter((at) => at > now)),
  };
}
const EVERY: Record<number, string> = { 15: "every 15 minutes", 60: "every hour", 180: "every 3 hours", 720: "twice a day", 1440: "once a day" };
export const everyText = (every: number): string => EVERY[every] ?? (every % 60 ? `every ${every} minutes` : `every ${every / 60} hours`);
/** "just now", "12 minutes ago", "3 hours ago", "2 days ago". */
export function sinceText(at: number, now: number): string {
  const say = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"} ago`, gone = Math.max(0, now - at);
  return gone < 2 * MIN ? "just now" : gone < HOUR ? say(Math.floor(gone / MIN), "minute") : gone < DAY ? say(Math.floor(gone / HOUR), "hour") : say(Math.floor(gone / DAY), "day");
}

// ------------------------------------------------------------------ what it says

/** A page's words on one line, without characters that hide or turn text around. */
export const said = (v: unknown): string => {
  const s = (typeof v === "string" ? v.slice(0, SAID_MAX * 8) : "").replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\u00ad]/g, "").replace(/[\s\p{Cc}]+/gu, " ").trim();
  return s.length <= SAID_MAX ? s : `${clip(s, SAID_MAX - 1).trim()}…`;
};

/** Goes on from what is known of each detail: "B12 to B14" and then "B14 to C2" is "B12 to C2", and one that is back is no news. */
function joined(known: readonly Line[], found: readonly Line[]): Line[] {
  const out = known.map((l) => ({ ...l }));
  for (const f of found) {
    const was = said(f.was), now = said(f.now), at = out.find((l) => (was ? l.now === was : !l.now && l.was === now));
    if (at) at.now = now; else if (was !== now) out.push({ was, now });
  }
  return out.filter((l) => l.was !== l.now).slice(0, LINES_MAX);
}
/** Takes in what the watch found. Several changes are one piece of news, from what the person knew to what holds now. */
export function withChanges(p: BookingPage, changes: readonly PageChange[]): BookingPage {
  let next = p;
  for (const c of [...changes].sort((a, b) => a.at - b.at)) {
    if (!Number.isFinite(c.at) || c.at <= (next.heard ?? p.since - 1)) continue;
    const { news, ...rest } = next, lines = joined(news?.lines ?? [], c.lines), more = !!news?.more || !c.lines.length;
    next = { ...rest, heard: c.at, ...(lines.length || more ? { news: { lines, at: c.at, times: (news?.times ?? 0) + 1, ...(more ? { more: true as const } : {}) } } : {}) };
  }
  return next;
}
/** The person has seen the news. */
export const withoutNews = ({ news: _news, ...p }: BookingPage): BookingPage => p;

const TIMES = /(?<![\d.:])(\d{1,2})[:.]([0-5]\d)(?![\d:]|\.\d)(?:\s*([ap])\.?m\b)?/gi;
function timesIn(s: string): string[] {
  return [...new Set([...s.matchAll(TIMES)].flatMap((m) => {
    const half = m[3]?.toLowerCase(), n = Number(m[1]);
    if (half ? n < 1 || n > 12 : n > 23) return [];
    return [`${String(half ? (n % 12) + (half === "p" ? 12 : 0) : n).padStart(2, "0")}:${m[2]}`];
  }))];
}
/** A new time for the booking, to fill in its form with: only where a line had the booking's own time and has one other in just that place. */
export function newTimes({ lines }: Pick<News, "lines">, b: Pick<Booking, "fromTime" | "toTime">): { fromTime?: string; toTime?: string } {
  const other = (t: string | undefined): string | undefined => {
    const found = new Set(lines.flatMap(({ was, now }) => {
      const before = timesIn(was), after = timesIn(now), i = t ? before.indexOf(t) : -1, fresh = after[i];
      return i >= 0 && before.length === after.length && fresh && fresh !== t ? [fresh] : [];
    }));
    return found.size === 1 ? [...found][0] : undefined;
  };
  if (b.fromTime === b.toTime) return {};
  const fromTime = other(b.fromTime), toTime = other(b.toTime);
  return { ...(fromTime ? { fromTime } : {}), ...(toTime ? { toTime } : {}) };
}

// ------------------------------------------------------------------ its entry in the island

/** An entry holds its trip, so a press on it opens that. Ids say nothing to whoever sees one. */
const CARD_ID = /^page\.([\w-]*)\.\w{1,20}$/;
/** Never the same twice: the host sends one notice for each. */
export const cardId = (trip: string, booking: string, at: number): string => `page.${/^[\w-]{1,36}$/.test(trip) ? trip : ""}.${at.toString(36)}${booking.replace(/\W/g, "").slice(-4)}`;
export const tripOfCard = (id: string): string => CARD_ID.exec(id)?.[1] ?? "";

// ------------------------------------------------------------------ what is stored

const CARDS_MAX = 8;
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const moment = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);
/** A stored value as a page, or null when it is not one. */
export function readPage(v: unknown): BookingPage | null {
  if (!isObj(v) || typeof v.booking !== "string" || !v.booking) return null;
  let url: string;
  try { url = pageUrl(v.url); } catch { return null; }
  const checked = moment(v.checked), heard = moment(v.heard), rung = moment(v.rung), n = isObj(v.news) ? v.news : null, at = moment(n?.at);
  const lines = joined([], (Array.isArray(n?.lines) ? n.lines : []).flatMap((l) => (isObj(l) ? [{ was: said(l.was), now: said(l.now) }] : [])));
  const cards = (Array.isArray(v.cards) ? v.cards : []).filter((c): c is string => typeof c === "string" && CARD_ID.test(c)).slice(-CARDS_MAX);
  const states: readonly unknown[] = ["waiting", "ok", "signin", "failed", "ended", "link"] satisfies PageState[];
  return {
    v: 1, booking: v.booking, url, since: moment(v.since) ?? 0, state: states.includes(v.state) ? (v.state as PageState) : "waiting",
    ...(checked ? { checked } : {}), ...(heard ? { heard } : {}), ...(rung ? { rung } : {}), ...(v.anyHour === true ? { anyHour: true as const } : {}), ...(cards.length ? { cards } : {}), ...(typeof v.told === "string" && v.told ? { told: v.told } : {}), ...(isDay(v.gone) ? { gone: v.gone } : {}),
    ...(at && (lines.length || n?.more === true) ? { news: { lines, at, times: typeof n?.times === "number" && n.times > 0 ? Math.floor(n.times) : 1, ...(n?.more === true ? { more: true as const } : {}) } } : {}),
  };
}
