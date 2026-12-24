// What people of a workspace write about themselves (docs/design/project-starters.md, "Meet your team"): what they do, how to reach
// them, when they are usually here and what is good to know. Pure, and shared: the shell shows it (ui/shell/src/state/aboutPeople.ts)
// and agents read it (apps/platform/src/teamAbout.ts).
//
// Each person writes only their own entry: one that somebody else wrote in their name is not read.
import type { CoreEntry } from "./coreRoom";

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

/** How far the clock of a zone is ahead of UTC at `now`, in minutes. Null for a zone this computer does not know. */
export function offsetIn(zone: string, now: number): number | null {
  try {
    const p = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(now);
    const n = (t: string) => Number(p.find((x) => x.type === t)?.value);
    return Math.round((Date.UTC(n("year"), n("month") - 1, n("day"), n("hour") % 24, n("minute")) - Math.floor(now / MIN) * MIN) / MIN);
  } catch { return null; }
}
export const wrapDay = (m: number): number => ((m % DAY) + DAY) % DAY;
/** "09:30", as a time field holds it, and back. */
export const fieldOf = (m: number): string => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
export function minuteOf(v: string): number | null { const m = /^(\d\d):(\d\d)/.exec(v), n = m ? Number(m[1]) * 60 + Number(m[2]) : -1; return minute(n) ? n : null; }
/** What time it is there now, and whether that is within their usual hours. Null for a zone this computer does not know. */
export function thereNow(h: Hours, now: number): { at: number; inside: boolean } | null {
  const off = offsetIn(h.zone, now);
  if (off === null) return null;
  const at = wrapDay(Math.floor(now / MIN) + off);
  return { at, inside: h.from < h.to ? at >= h.from && at < h.to : at >= h.from || at < h.to };
}
