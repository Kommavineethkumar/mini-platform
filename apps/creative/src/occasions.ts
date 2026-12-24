// Occasions (Labs, `labsOccasions`, off by default): small seasonal and celebration touches in a Creative session.
//
// From "Apps made together", Vinny's live-building prototype, where a room that builds together marks the moments it gets
// to. Playful sessions (play.ts) already celebrates the board's own milestones with one line at the top; Occasions adds to
// that same line rather than drawing a second one, and brings what it does not cover:
//   - a few days in the year that belong to everyone, kept neutral on purpose: the year's last sessions, a new year, the
//     longest night and the longest day, the first days of spring and autumn. The season follows the person's own time
//     zone, so a board opened in Sydney in December has the longest day, not the longest night;
//   - on those days a string of lights hangs across the top of the lanes with one bulb per person here, in their colour.
//     Someone coming in lights a bulb; any group moment sends a ripple of light along the wire. Mini's own idea: the
//     decoration is the people in the room, not clip-art;
//   - moments of the group that the board did not mark before: every lane has a card, everyone here picked the same card,
//     the first card of a new year, and "Happy new year" when the room is together as the clock goes past midnight.
// Nothing here is stored on the board or sent to anyone. Which occasion it is comes from this device's clock and time zone.
import type { Moment } from "./play";

/** Creative's own Labs switch, in its manifest (default off). */
export const OCCASIONS_SETTING = "labsOccasions";
/** The lab is on only when the setting is exactly `true`. */
export function occasionsLab(settings: Readonly<Record<string, unknown>> | null | undefined): boolean {
  return settings?.[OCCASIONS_SETTING] === true;
}

// ---------------------------------------------------------------- the calendar

export type OccasionId = "yearsend" | "newyear" | "longnight" | "longday" | "spring" | "autumn";
/** The colour the lights take on: a warm amber, a bright gold, a fresh green, a russet, or the clear light of a long day. */
export type Tone = "warm" | "gold" | "fresh" | "russet" | "clear";

export interface Occasion {
  id: OccasionId;
  /** The occasion's name, short: "The longest night". */
  name: string;
  /** What the little tag on the lights says when the board opens: "Longest night: the lights are on". */
  line: string;
  tone: Tone;
  /** The year the day belongs to, in this person's time zone. */
  year: number;
}

/** A day as this person's calendar has it. */
export interface LocalDay { year: number; month: number; day: number }

const formats = new Map<string, Intl.DateTimeFormat>();
function dayFormat(timeZone: string | undefined): Intl.DateTimeFormat {
  const key = timeZone ?? "";
  let f = formats.get(key);
  if (!f) {
    try { f = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric", day: "numeric" }); }
    catch { f = new Intl.DateTimeFormat("en-US", { year: "numeric", month: "numeric", day: "numeric" }); }
    formats.set(key, f);
  }
  return f;
}

/** The calendar day `at` falls on in `timeZone` (this device's own when not given or not known). */
export function localDay(at: Date, timeZone?: string): LocalDay {
  const parts = dayFormat(timeZone).formatToParts(at);
  const num = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? Number.NaN);
  return { year: num("year"), month: num("month"), day: num("day") };
}

/** The time zone this device says it is in, or undefined when it does not say. */
export function deviceZone(): string | undefined {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; }
}

// Time zones south of the equator with real seasons. Near the equator a solstice is a solstice wherever you are, so the
// tropics count as north; that only names which longest day it is.
const SOUTH = /^(Australia\/|Antarctica\/|Pacific\/(Auckland|Chatham|Norfolk|Fiji|Tongatapu|Apia|Noumea|Efate|Rarotonga|Tahiti|Easter)$|America\/(Argentina\/|Santiago|Punta_Arenas|Sao_Paulo|Montevideo|Asuncion|Porto_Alegre)|Africa\/(Johannesburg|Maputo|Harare|Lusaka|Windhoek|Gaborone|Maseru|Mbabane|Blantyre|Lubumbashi)$|Indian\/(Mauritius|Reunion|Antananarivo)$|Atlantic\/(Stanley|South_Georgia)$)/;

/** Whether a time zone is in the southern hemisphere, where June has the longest night. */
export function southOf(timeZone: string | undefined): boolean {
  return typeof timeZone === "string" && SOUTH.test(timeZone);
}

const make = (id: OccasionId, year: number): Occasion => {
  switch (id) {
    case "yearsend": return { id, year, tone: "warm", name: "The year's last sessions", line: `The last sessions of ${year}` };
    case "newyear": return { id, year, tone: "gold", name: "A new year", line: `The first sessions of ${year}` };
    case "longnight": return { id, year, tone: "warm", name: "The longest night", line: "Longest night: the lights are on" };
    case "longday": return { id, year, tone: "clear", name: "The longest day", line: "The longest day of the year" };
    case "spring": return { id, year, tone: "fresh", name: "First of spring", line: "The first days of spring" };
    case "autumn": return { id, year, tone: "russet", name: "First of autumn", line: "The first days of autumn" };
  }
};

/**
 * The occasion on `d`, if any, for someone in the southern hemisphere when `south`. The solstices and equinoxes hold for
 * their day and the day after (the dates are the usual ones, within a day of the sky's), and come before the year's end:
 * on 21 December in the north it is the longest night. The year's end runs 24 to 31 December, a new year 1 to 3 January.
 */
export function occasionOn(d: LocalDay, south = false): Occasion | null {
  const { year, month, day } = d;
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;
  const on = (m: number, from: number, to = from + 1) => month === m && day >= from && day <= to;
  if (on(12, 21)) return make(south ? "longday" : "longnight", year);
  if (on(6, 21)) return make(south ? "longnight" : "longday", year);
  if (on(3, 20)) return make(south ? "autumn" : "spring", year);
  if (on(9, 22)) return make(south ? "spring" : "autumn", year);
  if (on(12, 24, 31)) return make("yearsend", year);
  if (on(1, 1, 3)) return make("newyear", year);
  return null;
}

/** The occasion at `at` for this device, or for `timeZone` when given. */
export function occasionAt(at: Date, timeZone: string | undefined = deviceZone()): Occasion | null {
  return occasionOn(localDay(at, timeZone), southOf(timeZone));
}

/** A key for "this occasion, today", so the tag on the lights says its line once a day on this device. */
export function occasionDayKey(o: Occasion, d: LocalDay): string {
  return `${o.id}:${d.year}-${d.month}-${d.day}`;
}

// ---------------------------------------------------------------- the lights

/** How many bulbs hang on the wire, lit or not. */
export const SOCKETS = 13;
/** How long the tag hangs down with its line before it folds up to a small label. */
export const TAG_MS = 5200;
/** How long one ripple of light takes to run the length of the wire. */
export const CHASE_MS = 1400;

/** The wire's sag at x (0 to 1), in the wire's own units (0 at the hooks, 1 at the lowest point): three scallops. */
export function sagAt(x: number): number {
  const t = Math.min(1, Math.max(0, x)) * 3;
  const f = t - Math.floor(t);
  return Math.sin(Math.PI * (Math.floor(t) === 3 ? 0 : f));
}

/**
 * Which socket each person's bulb hangs in: `n` people spread evenly along the wire, each to a socket of their own, the
 * same arrangement for the same count. More people than sockets share the last ones; nobody is left off.
 */
export function socketsFor(n: number, sockets = SOCKETS): number[] {
  if (n <= 0) return [];
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    let s = Math.min(sockets - 1, Math.floor(((i + 0.5) * sockets) / n));
    if (n <= sockets) while (out.includes(s) && s < sockets - 1) s++;
    out.push(s);
  }
  return out;
}

// ---------------------------------------------------------------- group moments

/** The few entries a moment needs: cards (with their lane, time and writer) and votes, by entry id. */
export interface MomentEntry { id: string; value: unknown }

/** What the board knows that Occasions' moments are made of. */
export interface OccasionFacts {
  entries: readonly MomentEntry[];
  /** The lanes this session has, by id. */
  lanes: readonly string[];
  /** The people here now, by id, me included. */
  here: readonly string[];
  /** While votes are hidden, a card everyone picked is not said. */
  veiled: boolean;
  /** Today's occasion, if any. */
  occasion: Occasion | null;
  /** The year a card's time falls in, for this person. */
  yearOf(at: number): number;
}

/** The longest stretch of a card's words a moment quotes. */
export const QUOTE_MAX = 32;
/** A card's words, short enough to sit in one line at the top: one line, cut with "…" past QUOTE_MAX characters. */
export function quote(text: string): string {
  const one = text.replace(/\s+/g, " ").trim();
  const chars = [...one];
  return chars.length <= QUOTE_MAX ? one : `${chars.slice(0, QUOTE_MAX - 1).join("").trimEnd()}…`;
}

interface CardFact { id: string; text: string; lane: string; at: number; by: { id: string; name: string } | null }
const cardOf = (id: string, v: unknown): CardFact | null => {
  const c = v as { t?: unknown; text?: unknown; lane?: unknown; at?: unknown; by?: { id?: unknown; name?: unknown }; last?: unknown } | null;
  if (c?.t !== "card" || typeof c.text !== "string" || typeof c.lane !== "string" || typeof c.at !== "number") return null;
  const by = !c.last && typeof c.by?.id === "string" ? { id: c.by.id, name: typeof c.by.name === "string" ? c.by.name : "" } : null;
  return { id, text: c.text, lane: c.lane, at: c.at, by };
};

/**
 * The moments true of the board now that Playful sessions does not mark, biggest news first. Each has a stable id, so the
 * shared moment line celebrates it once: a card everyone here picked (two or more people, votes shown), every lane with a
 * card (two lanes or more), and, during a new year, the first card written in it.
 */
export function occasionMomentsOf(f: OccasionFacts): Moment[] {
  const out: Moment[] = [];
  const cards: CardFact[] = [];
  const voters = new Map<string, Set<string>>();
  for (const e of f.entries) {
    const c = cardOf(e.id, e.value);
    if (c) { cards.push(c); continue; }
    const v = e.value as { t?: unknown; card?: unknown; by?: { id?: unknown } } | null;
    if (v?.t === "vote" && typeof v.card === "string" && typeof v.by?.id === "string") {
      let s = voters.get(v.card);
      if (!s) { s = new Set(); voters.set(v.card, s); }
      s.add(v.by.id);
    }
  }
  const n = f.here.length;
  if (n >= 2 && !f.veiled) {
    const picked = cards.find((c) => f.here.every((id) => voters.get(c.id)?.has(id)));
    if (picked) out.push({ id: `everyone-picked:${picked.id}`, mark: "♥", text: n === 2 ? `You both picked “${quote(picked.text)}”` : `All ${n} of you picked “${quote(picked.text)}”` });
  }
  if (f.lanes.length >= 2 && f.lanes.every((l) => cards.some((c) => c.lane === l))) {
    out.push({ id: "every-lane", mark: "✶", text: "Every lane has a card" });
  }
  const o = f.occasion;
  if (o?.id === "newyear") {
    const first = cards.filter((c) => f.yearOf(c.at) === o.year).sort((a, b) => a.at - b.at)[0];
    if (first) {
      const who = first.by?.name.trim();
      out.push({ id: `first-of-${o.year}`, mark: "✺", text: who ? `The first card of ${o.year}, from ${who}` : `The first card of ${o.year}` });
    }
  }
  return out;
}

/**
 * "Happy new year" when the room is together as the clock goes past midnight into a new year: from `was` (the last time
 * this window looked) to `now`, both as this person's calendar days. Null when no new year began between them.
 */
export function newYearMoment(was: LocalDay, now: LocalDay, here: number): Moment | null {
  if (!(now.year > was.year)) return null;
  const text = here >= 3 ? `Happy new year, all ${here} of you` : here === 2 ? "Happy new year, you two" : "Happy new year";
  return { id: `happy-${now.year}`, mark: "✺", text };
}
