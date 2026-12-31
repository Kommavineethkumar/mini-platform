// What a countdown is, and what it says today. Pure: the worker and the view both use it.
import { sayDate } from "@mini/sdk/days";
import { addDays, addMonths, dateText, daysBetween, isDay, isTime, localDay, momentOf, nextEvery, nextYearly, parts, plural, spanText, timeText, workingDays } from "./days";
import { readLine } from "./read";
import { type Run, runsOf } from "./runs";

export const TONES = [{ id: "pink", hue: 7 }, { id: "violet", hue: 6 }, { id: "blue", hue: 1 }, { id: "green", hue: 2 }, { id: "orange", hue: 0 }] as const;
export type Tone = (typeof TONES)[number]["id"];
/** The drawn pictures a countdown can have on top (Cover.tsx). */
export const COVERS = ["hills", "sea", "stars", "party", "city", "waves"] as const;
export type Cover = (typeof COVERS)[number];
/** Something to do on the way to the day, or a moment of it. */
export interface Step { id: string; text: string; /** YYYY-MM-DD */ date?: string; done?: true }
export type Every = "week" | "month";
export interface Countdown {
  v: 1; id: string; name: string; /** YYYY-MM-DD */ date: string; /** HH:MM */ time?: string;
  yearly?: true; /** Count Monday to Friday only. */ weekdays?: true; /** Once the day has come, count up from it. */ up?: true; note?: string; tone?: Tone;
  /** It comes round every week or month. Every year is `yearly`. */ every?: Every;
  /** The day that how far along it is counts from. Left out: the day it was added. */ start?: string;
  steps?: Step[]; cover?: Cover; /** The person's own picture instead, by the end of its key in the store (photo.ts). */ photo?: string;
  /** The times it ran before it was started again (runs.ts). */ runs?: Run[];
}
export type Fields = { name?: string; date?: string; time?: string; yearly?: boolean; weekdays?: boolean; up?: boolean; note?: string; tone?: Tone | ""; every?: Every | ""; start?: string; steps?: { id?: string; text?: string; date?: string; done?: boolean }[]; cover?: Cover | ""; photo?: string; runs?: { from?: string; to?: string; note?: string }[] };
export type Group = "coming" | "since" | "passed";
/** A countdown and what it says now. */
export interface Row extends Omit<Countdown, "v"> { group: Group; /** The day counted to: the next one of a yearly date. */ day: string; days: number; /** "80", or "Today" with no unit. */ count: string; unit: string; /** The date in words, after it how long by the calendar. */ when: string; /** All of it in a line. */ text: string }

export const NAME_MAX = 120, NOTE_MAX = 500, MAX = 500, STEPS_MAX = 30, STEP_MAX = 120;
export const problem = (message: string, code: "invalid_input" | "not_found" | "conflict" = "invalid_input"): Error => Object.assign(new Error(message), { code });

const cut = (s: string, max: number): string => { const t = s.slice(0, max); return /[\uD800-\uDBFF]$/.test(t) ? t.slice(0, -1) : t; };
const oneLine = (v: unknown, max: number): string => (typeof v === "string" ? cut(v.replace(/\s+/g, " ").trim(), max).trim() : "");
/** Those that hold every word, in the name, the note or a step. */
export function search<T extends Pick<Row, "name" | "note" | "steps">>(rows: readonly T[], query: string): T[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return words.length ? rows.filter((r) => { const f = fold([r.name, r.note, ...(r.steps ?? []).map((s) => s.text)].filter(Boolean).join("\n")); return words.every((w) => f.includes(w)); }) : [...rows];
}
export const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The steps as they are kept: those with a day in its order, then the others as they were written. */
function stepsOf(v: unknown): Step[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw problem("Give the steps as a list, each with its text.");
  if (v.length > STEPS_MAX) throw problem(`There is room for ${STEPS_MAX} steps. Delete one first.`);
  const ids = new Set<string>(), all = v.map((x, n): Step => {
    const { id, text, date, done } = (x ?? {}) as Record<string, unknown>, words = oneLine(text, STEP_MAX);
    if (!words) throw problem("Say what the step is, like “Send the invitations”.");
    if (date && !isDay(date)) throw problem("The day of a step does not exist. Write it as 2027-03-14.");
    let own = typeof id === "string" && /^[\w-]{1,40}$/.test(id) ? id : `s${n}`;
    while (ids.has(own)) own = `${own}x`;
    ids.add(own);
    return { id: own, text: words, ...(date ? { date: date as string } : {}), ...(done === true ? { done: true as const } : {}) };
  });
  return all.map((s, n) => [s, n] as const).sort(([a, i], [b, j]) => (a.date ?? "9").localeCompare(b.date ?? "9") || i - j).map(([s]) => s);
}

/** `c` with what was given: a field left out stays, an empty one goes. */
export function withFields(c: Countdown, f: Fields): Countdown {
  // It comes round in one way: the one given last counts.
  const all = { ...c, ...f, ...(f.every ? { yearly: false } : f.yearly ? { every: "" as const } : {}) }, steps = stepsOf(all.steps), round = all.yearly === true || !!all.every, name = oneLine(all.name, NAME_MAX), note = typeof all.note === "string" ? cut(all.note.trim(), NOTE_MAX).trim() : "";
  if (!name) throw problem("Give it a name, like “Exam”.");
  if (!all.date) throw problem(`Say the day too, like “Exam ${sayDate(14, "March")}”.`);
  if (!isDay(all.date)) throw problem("That day does not exist. Write it as 2027-03-14, from 1800 to 2199.");
  if (all.time && !isTime(all.time)) throw problem("Write the time on a 24-hour clock, like 17:00.");
  if (all.tone && !TONES.some((t) => t.id === all.tone)) throw problem(`The colour is one of ${TONES.map((t) => t.id).join(", ")}, or empty for none.`);
  if (all.every && all.every !== "week" && all.every !== "month") throw problem("It can come every week or every month. For every year, use yearly.");
  if (all.start && !isDay(all.start)) throw problem("The day to count from does not exist. Write it as 2027-03-14.");
  if (f.start && !round && !all.up && all.start && all.start >= all.date) throw problem("The day to count from has to be before the day itself.");
  if (all.cover && !COVERS.includes(all.cover)) throw problem(`The cover is one of ${COVERS.join(", ")}, or empty for the usual one.`);
  const runs = runsOf(all.runs);
  return {
    v: 1, id: c.id, name, date: all.date, ...(all.time ? { time: all.time } : {}), ...(all.yearly === true ? { yearly: true } : {}), ...(all.weekdays === true ? { weekdays: true } : {}),
    ...(all.up === true && !round ? { up: true } : {}), ...(note ? { note } : {}), ...(all.tone ? { tone: all.tone } : {}),
    ...(all.every ? { every: all.every } : {}), ...(all.start && !round && all.start < all.date ? { start: all.start } : {}), ...(steps.length ? { steps } : {}), ...(all.cover ? { cover: all.cover } : {}),
    ...(typeof all.photo === "string" && /^[a-z0-9]{8,30}$/.test(all.photo) ? { photo: all.photo } : {}), ...(runs.length ? { runs } : {}),
  };
}
/** A new one from fields, or from a line in plain words where a field given counts more. */
export function newCountdown(id: string, input: Fields & { text?: string }, today: string): Countdown {
  const { text, ...given } = input, read = typeof text === "string" && text.trim() ? readLine(text, today) : null;
  const { other: _o, ...said } = read ?? { name: "", date: "" };
  const fields: Fields = { ...said, ...Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined)) };
  // A day that is behind already is there to count up from, unless it was said otherwise.
  if (fields.up === undefined && !fields.yearly && !fields.every && isDay(fields.date) && fields.date < today) fields.up = true;
  return withFields({ v: 1, id, name: "", date: "" }, fields);
}
const isRow = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** What must be there for it to be a countdown at all. */
const NEEDED: readonly string[] = ["v", "id", "name", "date"];
/** The steps of a stored list that cannot be read, each by itself. */
const oddSteps = (all: readonly unknown[]): unknown[] => all.filter((s) => { try { return !stepsOf([s]).length; } catch { return true; } });
/** What was stored, or null when it is not a countdown. A part that cannot be read, as a newer version may write one, is left out of it here, and stays in storage (`toStore`). */
export function fromStore(v: unknown): Countdown | null {
  const c = v as Countdown | null;
  if (!isRow(c) || typeof c.id !== "string") return null;
  try { return withFields(c, {}); } catch { /* one part of it, or all */ }
  const kept: Record<string, unknown> = { v: 1, id: c.id, name: c.name, date: c.date };
  try {
    withFields(kept as unknown as Countdown, {});
    for (const [k, x] of Object.entries(c)) {
      if (NEEDED.includes(k)) continue;
      const odd = k === "steps" && Array.isArray(x) ? oddSteps(x) : [], value = odd.length ? (x as unknown[]).filter((s) => !odd.includes(s)) : x;
      try { withFields({ ...kept, [k]: value } as unknown as Countdown, {}); kept[k] = value; } catch { /* left out */ }
    }
    return withFields(kept as unknown as Countdown, {});
  } catch { return null; }
}
/** A changed countdown as it is written over `kept`. What the change left alone stays as it stands there, whether or not it can be read here. */
export function toStore(kept: unknown, before: Countdown, after: Countdown): Countdown {
  const out: Record<string, unknown> = { ...after }, was = before as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(isRow(kept) ? kept : {})) {
    if (v === undefined || v === null) continue;
    if (JSON.stringify(was[k]) === JSON.stringify(out[k])) out[k] = v;
    else if (k === "steps") {
      if (!Array.isArray(v)) throw problem(`The steps of “${before.name}” could not be read. Nothing was changed, and what was kept is still there. An update of Countdowns, or a backup, may bring them back.`, "conflict");
      out[k] = [...(after.steps ?? []).map((s) => ({ ...moreOf(v.find((x) => isRow(x) && x.id === s.id)), ...s })), ...oddSteps(v)];
    }
  }
  return out as unknown as Countdown;
}
/** What a stored step says beside what is known of one. */
const moreOf = (step: unknown): Record<string, unknown> => (isRow(step) ? Object.fromEntries(Object.entries(step).filter(([k]) => !["id", "text", "date", "done"].includes(k))) : {});
/** Starts it again on `on`: the time until then is kept beside the ones before. */
export function restarted(c: Countdown, on: string | undefined, note: string | undefined, now: number): Countdown {
  const today = localDay(now), day = on || today;
  if (!isDay(day)) throw problem("That day does not exist. Write it as 2027-03-14.");
  if (rowOf(c, now).group !== "since") throw problem(`“${c.name}” does not count up, so there is nothing to start again.`, "conflict");
  if (day > today) throw problem("That day has not come yet. Give today or a day before it.");
  if (day <= c.date) throw problem(day === c.date ? "It counts from that day already." : `It counts from ${dateText(c.date, today)}. Give a day after that.`, "conflict");
  return withFields(c, { date: day, time: "", up: true, runs: [...(c.runs ?? []), { from: c.date, to: day, ...(note ? { note } : {}) }] });
}
/** With one of its steps ticked or open again. The step is meant by its id, or by words of it. */
export function stepTicked(c: Countdown, step: unknown, done: boolean): Countdown {
  const all = c.steps ?? [], words = typeof step === "string" ? fold(step.trim()) : "";
  if (!words) throw problem("Say which step, by its words.");
  const exact = all.filter((s) => s.id === step || fold(s.text) === words), hits = exact.length ? exact : all.filter((s) => words.split(/\s+/).every((w) => fold(s.text).includes(w)));
  // Of two that fit, the one that this changes is meant.
  const open = hits.filter((s) => !!s.done !== done), fits = open.length ? open : hits, [hit] = fits;
  if (!hit) throw problem(all.length ? `“${c.name}” has no step like “${oneLine(step, 60)}”. It has: ${all.slice(0, 5).map((s) => s.text).join(", ")}.` : `“${c.name}” has no steps yet.`, "not_found");
  if (fits.length > 1) throw problem(`Several steps fit: ${fits.slice(0, 5).map((s) => s.text).join(", ")}. Say which one.`, "conflict");
  return withFields(c, { steps: all.map((s) => (s.id === hit.id ? { ...s, done } : s)) });
}
/** Every field, so that writing it brings `c` back exactly. */
export const allFields = (c: Countdown): Required<Fields> => ({ name: c.name, date: c.date, time: c.time ?? "", yearly: !!c.yearly, weekdays: !!c.weekdays, up: !!c.up, note: c.note ?? "", tone: c.tone ?? "", every: c.every ?? "", start: c.start ?? "", steps: c.steps ?? [], cover: c.cover ?? "", photo: c.photo ?? "", runs: c.runs ?? [] });

/** What tells two countdowns apart when a list is brought in: the name, the day it comes next and how it comes round. */
export const sameKey = (c: Countdown, today: string): string => JSON.stringify([fold(c.name), dayFrom(c, today), c.time ?? "", c.yearly ? "year" : c.every ?? ""]);
/** The most that go in, and back out, in one step. */
export const MANY = 100;

/** The day it was added, which its id begins with (`newId` in worker.ts); today for one that is not kept yet. */
export function madeOn(c: Pick<Countdown, "id">, today: string): string {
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
/** The day it counts to: the next one, when it comes round. */
export const dayFrom = (c: Pick<Countdown, "date" | "yearly" | "every">, today: string): string => (c.yearly ? nextYearly(c.date, today) : c.every ? nextEvery(c.date, c.every, today) : c.date);

export function rowOf(c: Countdown, now: number): Row {
  const today = localDay(now), day = dayFrom(c, today), days = daysBetween(today, day);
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
  const when = group === "since" && days < 0 ? `Since ${date}` : c.yearly ? `${date} · ${years.endsWith("old") ? years : `every year${years && ` · ${years}`}`}` : c.every ? `${date} · every ${c.every}` : date;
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
