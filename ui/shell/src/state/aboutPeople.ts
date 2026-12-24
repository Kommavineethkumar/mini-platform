// What people of a workspace write about themselves (docs/design/project-starters.md, "Meet your team"): what they do, how to reach
// them, when they are usually here and what is good to know. Pure: reading an entry, and saying somebody's hours in the reader's own
// time. The reads, the writes and the signals are aboutStore.ts, the dialog is frame/MeetTeamDialog.tsx.
//
// Each person writes only their own entry: one that somebody else wrote in their name is not read.
import type { CoreEntry } from "@mini/types/coreRoom";
import { dateWords } from "./dateWords";

export const LINE_MAX = 120, NOTE_MAX = 300;
const DAY = 1440, MIN = 60_000;

/** Usual hours, in minutes of the clock where the person is. `to` before `from` runs past midnight. */
export interface Hours { from: number; to: number; /** Their time zone, as in "Europe/Berlin". */ zone: string }
export interface Said { does?: string; reach?: string; note?: string; hours?: Hours }
export interface About extends Said { who: string; name: string; at: number; seq: number; /** As it was kept, for Undo. */ value: unknown }

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const line = (v: unknown, max: number): string => (typeof v === "string" ? [...v.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim()].slice(0, max).join("").trim() : "");
const lines = (v: unknown, max: number): string => (typeof v === "string" ? [...v.replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ").replace(/(?!\n)[\p{Cc}\p{Cf}]+/gu, "").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim()].slice(0, max).join("").trim() : "");
const minute = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v < DAY;

export const aboutId = (who: string): string => `about-${who}`;
/** What is kept of what somebody typed: nothing empty, nothing longer than it may be. */
export function cleanSaid(v: unknown): Said {
  const r = isObj(v) ? v : {}, h = isObj(r.hours) ? r.hours : null, does = line(r.does, LINE_MAX), reach = line(r.reach, LINE_MAX), note = lines(r.note, NOTE_MAX);
  const hours = h && minute(h.from) && minute(h.to) && h.from !== h.to && typeof h.zone === "string" && offsetIn(h.zone, 0) !== null ? { from: h.from, to: h.to, zone: h.zone } : null;
  return { ...(does && { does }), ...(reach && { reach }), ...(note && { note }), ...(hours && { hours }) };
}
export const saysNothing = (s: Said): boolean => !Object.keys(cleanSaid(s)).length;
export const sameSaid = (a: Said, b: Said): boolean => JSON.stringify(cleanSaid(a)) === JSON.stringify(cleanSaid(b));
export const aboutValue = (s: Said, name: string): Record<string, unknown> => ({ v: 1, name, ...cleanSaid(s) });

export function parseAbout(e: CoreEntry): About | null {
  if (!e.by || e.id !== aboutId(e.by) || !isObj(e.value)) return null;
  const said = cleanSaid(e.value), name = line(e.value.name, 80);
  return name && !saysNothing(said) ? { ...said, who: e.by, name, at: e.at, seq: e.seq, value: e.value } : null;
}

// ------------------------------------------------------------------ hours

/** How far the clock of a zone is ahead of UTC at `now`, in minutes. Null for a zone this computer does not know. */
export function offsetIn(zone: string, now: number): number | null {
  try {
    const p = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(now);
    const n = (t: string) => Number(p.find((x) => x.type === t)?.value);
    return Math.round((Date.UTC(n("year"), n("month") - 1, n("day"), n("hour") % 24, n("minute")) - Math.floor(now / MIN) * MIN) / MIN);
  } catch { return null; }
}
const wrap = (m: number): number => ((m % DAY) + DAY) % DAY;
const clockAt = dateWords({ hour: "numeric", minute: "2-digit", timeZone: "UTC" }, true);
/** A minute of the day as the reader writes a time. */
export const clockOf = (m: number): string => clockAt(wrap(m) * MIN);
/** "09:30", as a time field holds it, and back. */
export const fieldOf = (m: number): string => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
export function minuteOf(v: string): number | null { const m = /^(\d\d):(\d\d)/.exec(v), n = m ? Number(m[1]) * 60 + Number(m[2]) : -1; return minute(n) ? n : null; }
/** "Europe/Berlin" as "Berlin". */
export const zoneName = (zone: string): string => (zone.split("/").pop() ?? zone).replaceAll("_", " ");
export const myZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

export interface HoursSaid {
  /** Their hours in the reader's time. */ yours: string;
  /** The same hours as they wrote them; only when the reader's clock shows another time. */ theirs?: string;
  /** What time it is for them now; only when it is another time than the reader's. */ clock?: string;
  /** They are usually here now. */ inside: boolean;
}
/** Somebody's hours for a reader in `mine`. The two clocks are compared as they are now, so it holds when one of them changes for summer. */
export function hoursSaid(h: Hours, now: number, mine = myZone()): HoursSaid | null {
  const there = offsetIn(h.zone, now), here = offsetIn(mine, now);
  if (there === null || here === null) return null;
  const by = there - here, at = wrap(Math.floor(now / MIN) + there), span = (from: number, to: number) => `${clockOf(from)} to ${clockOf(to)}`;
  return {
    yours: span(h.from - by, h.to - by),
    ...(wrap(by) !== 0 && { theirs: `${span(h.from, h.to)} in ${zoneName(h.zone)}`, clock: clockOf(at) }),
    inside: h.from < h.to ? at >= h.from && at < h.to : at >= h.from || at < h.to,
  };
}
/** One short line for a list: "It is 9:40 PM for them, after their usual hours". "" when there is nothing a reader would not know. */
export function nowSaid(h: Hours | undefined, now: number, mine = myZone()): string {
  const s = h ? hoursSaid(h, now, mine) : null;
  if (!s) return "";
  return s.clock ? `It is ${s.clock} for them${s.inside ? "" : ", outside their usual hours"}` : s.inside ? "" : "Outside their usual hours now";
}

// ------------------------------------------------------------------ the list

export interface Teammate { id: string; name: string; about?: About }
const fold = (v: string): string => v.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
/** Everybody in the place but the reader: who is here now first, then who wrote something, then by name. */
export function teammates(members: readonly { userId: string; name: string }[], abouts: readonly About[], me: string, here: ReadonlySet<string>): Teammate[] {
  const of = new Map(abouts.map((a) => [a.who, a]));
  const rank = (t: Teammate) => (here.has(t.id) ? 0 : 2) + (t.about ? 0 : 1);
  return members.filter((m) => m.userId !== me && m.name.trim()).map((m): Teammate => ({ id: m.userId, name: m.name.trim(), ...(of.has(m.userId) && { about: of.get(m.userId) }) }))
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}
/** Those whose name, words or topics hold each word that is looked for. */
export function findMates(all: readonly Teammate[], q: string, topics: (id: string) => string = () => ""): Teammate[] {
  const want = fold(q).split(/\s+/).filter(Boolean);
  return want.length ? all.filter((t) => { const said = fold([t.name, t.about?.does, t.about?.reach, t.about?.note, topics(t.id)].filter(Boolean).join(" ")); return want.every((w) => said.includes(w)); }) : [...all];
}
