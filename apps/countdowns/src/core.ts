// What a countdown is, and what it says today. Pure: the worker and the view both use it.
import { sayDate } from "@mini/sdk/days";
import { addDays, addMonths, dateText, daysBetween, isDay, isTime, localDay, momentOf, nextYearly, parts, plural, spanText, timeText, workingDays } from "./days";
import { readLine } from "./read";

export const TONES = [{ id: "pink", hue: 7 }, { id: "violet", hue: 6 }, { id: "blue", hue: 1 }, { id: "green", hue: 2 }, { id: "orange", hue: 0 }] as const;
export type Tone = (typeof TONES)[number]["id"];
export interface Countdown {
  v: 1; id: string; name: string; /** YYYY-MM-DD */ date: string; /** HH:MM */ time?: string;
  yearly?: true; /** Count Monday to Friday only. */ weekdays?: true; /** Once the day has come, count up from it. */ up?: true; note?: string; tone?: Tone;
}
export type Fields = { name?: string; date?: string; time?: string; yearly?: boolean; weekdays?: boolean; up?: boolean; note?: string; tone?: Tone | "" };
export type Group = "coming" | "since" | "passed";
/** A countdown and what it says now. */
export interface Row extends Omit<Countdown, "v"> { group: Group; /** The day counted to: the next one of a yearly date. */ day: string; days: number; /** "80", or "Today" with no unit. */ count: string; unit: string; /** The date in words, after it how long by the calendar. */ when: string; /** All of it in a line. */ text: string }

export const NAME_MAX = 120, NOTE_MAX = 500, MAX = 500;
export const problem = (message: string, code: "invalid_input" | "not_found" | "conflict" = "invalid_input"): Error => Object.assign(new Error(message), { code });

const cut = (s: string, max: number): string => { const t = s.slice(0, max); return /[\uD800-\uDBFF]$/.test(t) ? t.slice(0, -1) : t; };
const oneLine = (v: unknown, max: number): string => (typeof v === "string" ? cut(v.replace(/\s+/g, " ").trim(), max).trim() : "");
export const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** `c` with what was given: a field left out stays, an empty one goes. */
export function withFields(c: Countdown, f: Fields): Countdown {
  const all = { ...c, ...f }, name = oneLine(all.name, NAME_MAX), note = typeof all.note === "string" ? cut(all.note.trim(), NOTE_MAX).trim() : "";
  if (!name) throw problem("Give it a name, like “Exam”.");
  if (!all.date) throw problem(`Say the day too, like “Exam ${sayDate(14, "March")}”.`);
  if (!isDay(all.date)) throw problem("That day does not exist. Write it as 2027-03-14, from 1800 to 2199.");
  if (all.time && !isTime(all.time)) throw problem("Write the time on a 24-hour clock, like 17:00.");
  if (all.tone && !TONES.some((t) => t.id === all.tone)) throw problem(`The colour is one of ${TONES.map((t) => t.id).join(", ")}, or empty for none.`);
  return {
    v: 1, id: c.id, name, date: all.date, ...(all.time ? { time: all.time } : {}), ...(all.yearly === true ? { yearly: true } : {}), ...(all.weekdays === true ? { weekdays: true } : {}),
    ...(all.up === true && all.yearly !== true ? { up: true } : {}), ...(note ? { note } : {}), ...(all.tone ? { tone: all.tone } : {}),
  };
}
/** A new one from fields, or from a line in plain words where a field given counts more. */
export function newCountdown(id: string, input: Fields & { text?: string }, today: string): Countdown {
  const { text, ...given } = input, read = typeof text === "string" && text.trim() ? readLine(text, today) : null;
  const { other: _o, ...said } = read ?? { name: "", date: "" };
  const fields: Fields = { ...said, ...Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined)) };
  // A day that is behind already is there to count up from, unless it was said otherwise.
  if (fields.up === undefined && !fields.yearly && isDay(fields.date) && fields.date < today) fields.up = true;
  return withFields({ v: 1, id, name: "", date: "" }, fields);
}
/** What was stored, or null when it is not a countdown. */
export function fromStore(v: unknown): Countdown | null {
  const c = v as Countdown | null;
  if (typeof c !== "object" || c === null || typeof c.id !== "string") return null;
  try { return withFields(c, {}); } catch { return null; }
}
/** Every field, so that writing it brings `c` back exactly. */
export const allFields = (c: Countdown): Required<Fields> => ({ name: c.name, date: c.date, time: c.time ?? "", yearly: !!c.yearly, weekdays: !!c.weekdays, up: !!c.up, note: c.note ?? "", tone: c.tone ?? "" });

/** The day it was added, which its id begins with (`newId` in worker.ts); today for one that is not kept yet. */
function madeOn(c: Countdown, today: string): string {
  const at = Number.parseInt(c.id.slice(0, 8), 36), day = c.id.length > 8 && at > 0 && at < 8.64e15 ? localDay(at) : "";
  return isDay(day) && day <= today ? day : today;
}
/** How many years a yearly date has by `day`: "67 years old", "20 years". Only when it was given with a year that had been: one written
 *  without a year is kept as the next one there was, and 29 February as the last one. */
function yearsText(c: Countdown, day: string, today: string): string {
  const made = madeOn(c, today), n = parts(day)[0] - parts(c.date)[0];
  if (!c.yearly || n < 1 || c.date >= (c.date.endsWith("02-29") ? addMonths(made, -48) : made)) return "";
  return `${plural(n, "year")}${/birthday|\bb-?day\b|\bborn\b/i.test(c.name) ? " old" : ""}`;
}

const HOUR = 3_600_000, MIN = 60_000;

export function rowOf(c: Countdown, now: number): Row {
  const today = localDay(now), day = c.yearly ? nextYearly(c.date, today) : c.date, days = daysBetween(today, day);
  const left = c.time ? momentOf(day, c.time) - now : 0;
  const group: Group = days > 0 || (days === 0 && (!c.up || left > 0)) ? "coming" : c.up ? "since" : "passed";
  let n = Math.abs(days), unit = "day", count = "";
  // The last day is told in hours, and so is the evening before when it is closer than a day.
  if (left > 0 && left < 24 * HOUR && (days === 0 || !c.weekdays)) { if (left >= HOUR) { n = Math.floor(left / HOUR); unit = "hour"; } else { n = Math.ceil(left / MIN); unit = "minute"; } }
  else if (days === 0) count = "Today";
  else if (c.weekdays) { n = days > 0 ? workingDays(today, day) : workingDays(day, today); unit = "working day"; }
  const units = count ? "" : `${unit}${n === 1 ? "" : "s"}`;
  count ||= String(n);
  const near = days === 1 ? "Tomorrow" : days === 0 && units ? "Today" : "";
  const date = (near || dateText(day, today)) + (c.time ? `, ${timeText(c.time)}` : ""), long = days < 0 ? spanText(day, today) : "";
  const years = yearsText(c, day, today);
  const when = group === "since" && days < 0 ? `Since ${date}` : c.yearly ? `${date} · ${years.endsWith("old") ? years : `every year${years && ` · ${years}`}`}` : date;
  const said = count === "Today" ? "today" : group === "coming" ? `in ${count} ${units}` : group === "since" ? `${count} ${units} so far` : `${count} ${units} ago`;
  const { v: _v, ...rest } = c;
  return { ...rest, group, day, days, count, unit: group === "passed" && units ? `${units} ago` : units, when: group === "since" && long && (c.weekdays || long !== plural(-days, "day")) ? `${long} · ${when.charAt(0).toLowerCase()}${when.slice(1)}` : when, text: `${c.name}: ${said}, ${near ? date.charAt(0).toLowerCase() + date.slice(1) : date}${years && `, ${years}`}` };
}
/** For a day more than a month away, how long that is by the calendar: "2 months, 18 days". */
export function farText(r: Row, today: string): string {
  return r.group === "coming" && addMonths(today, 1) <= r.day ? spanText(today, r.day) : "";
}

/** Coming ones by when they come; those counting up and those that passed, the latest first. */
export function rowsOf(all: readonly Countdown[], now: number): Row[] {
  const order: Record<Group, number> = { coming: 0, since: 1, passed: 2 }, key = (r: Row) => `${r.day} ${r.time ?? ""}`;
  return all.map((c) => rowOf(c, now)).sort((a, b) => order[a.group] - order[b.group] || (a.group === "coming" ? 1 : -1) * key(a).localeCompare(key(b)) || a.name.localeCompare(b.name));
}

/** "3 coming up, 2 counting up". */
export function summary(rows: readonly Row[]): string {
  const n = (g: Group) => rows.filter((r) => r.group === g).length, coming = n("coming"), since = n("since");
  return [coming && `${coming} coming up`, since && `${since} counting up`].filter(Boolean).join(", ") || "Nothing coming up";
}

/** The one that is meant by words of its name. */
export function findByName<T extends { name: string }>(all: readonly T[], name: string): T {
  const want = fold(oneLine(name, 200));
  if (!want) throw problem("Say which countdown, by its name.");
  const exact = all.filter((c) => fold(c.name) === want), words = want.split(" "), hits = exact.length ? exact : all.filter((c) => { const f = fold(c.name); return words.every((w) => f.includes(w)); });
  if (hits.length > 1) throw problem(`Several fit: ${hits.slice(0, 5).map((c) => c.name).join(", ")}. Say which one, or give its id.`, "conflict");
  if (!hits[0]) throw problem(`There is no countdown called “${oneLine(name, 60)}”.`, "not_found");
  return hits[0];
}

/** Deleted ones are kept this long. */
export const KEEP_DAYS = 30;
export const tooOld = (deleted: string, today: string): boolean => addDays(deleted, KEEP_DAYS) < today;
