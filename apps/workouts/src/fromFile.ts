// Workouts out of a table: what Strong, Hevy and FitNotes export, the file this app saves, and any table with a day, an exercise
// and numbers, one row for each set. The column names of the other apps are written from memory of their exports, not checked
// against new ones. Which exercise of the person's own is meant is decided in importPlan.ts. Pure.
import { columnKey, parseCsv, unguard } from "@mini/bring/csv";
import { readDays } from "@mini/bring/days";
import { NAME_MAX, nameKey, oneLine } from "./exercises";
import { type AnyDistance, checkSet, isBlank, readNumber, readTime, readWeight, type SetVals, type Units, type WeightUnit } from "./sets";
import { ITEMS_MAX, NOTE_MAX, SETS_MAX, TITLE_MAX } from "./workout";

export const FILE_MAX = 4_000_000, ROWS_MAX = 60_000;

export interface FileChoices { dayFirst?: boolean; /** What a weight or a distance without a unit is in. */ weightUnit?: WeightUnit; distanceUnit?: Units["distance"] }
export interface FileItem { name: string; sets: SetVals[]; /** The line of each set. */ lines: number[] }
export interface FileWorkout { line: number; date: string; /** Minutes after midnight, or null when the file has no time. */ time: number | null; name: string; note: string; items: FileItem[] }
export type LeftReason = "date" | "future" | "name" | "empty" | "numbers" | "many";
export interface Left { line: number; text: string; reason: LeftReason }
export interface FileRead {
  /** The app it came from, when that is known. */
  from?: string;
  workouts: FileWorkout[];
  left: Left[];
  dayFirst: boolean;
  dayExample?: { text: string; date: string };
  /** Numbers whose unit the file does not say, so the person should. */
  asksWeight: boolean;
  asksDistance: boolean;
  weightUnit: WeightUnit;
  distanceUnit: Units["distance"];
  /** How many of its sets are warm-ups. */
  warmUps: number;
  /** What the file has and this app has no place for. */
  behind: ("effort" | "rest")[];
}

const NAMES = {
  date: ["starttime", "date", "workoutdate", "day"], workout: ["workoutname", "title", "workout", "routine"], number: ["workoutnumber"], exercise: ["exercisename", "exercisetitle", "exercise"],
  set: ["setorder", "setindex", "set"], type: ["settype"], reps: ["reps", "repetitions"], seconds: ["seconds", "durationseconds"], time: ["time"],
  weight: ["weightkg", "weightkgs", "weightlbs", "weightlb", "weight"], weightUnit: ["weightunit"], distance: ["distancekm", "distancemiles", "distancemi", "distancemeters", "distancem", "distance"], distanceUnit: ["distanceunit"],
  note: ["workoutnotes", "description", "note"], setNote: ["exercisenotes", "notes", "comment"], effort: ["rpe"],
} as const;
type Column = keyof typeof NAMES;

const WEIGHTS: Record<string, WeightUnit> = { kg: "kg", kgs: "kg", kilograms: "kg", lb: "lb", lbs: "lb", pounds: "lb" };
const DISTANCES: Record<string, AnyDistance> = { km: "km", kilometers: "km", kilometres: "km", mi: "mi", miles: "mi", m: "m", meters: "m", metres: "m" };
const unitIn = <T>(units: Record<string, T>, word: string): T | undefined => { const key = word.trim().toLowerCase(); return Object.hasOwn(units, key) ? units[key] : undefined; };

/** "60 kg" or "3.1 mi" in one cell, as people type it: the number, and the unit where it is one. */
function withUnit<T>(cell: string, units: Record<string, T>): { text: string; unit?: T } {
  const m = /^(.*\d)\s*([a-z]+)\.?$/i.exec(cell.slice(0, 40)), unit = unitIn(units, m?.[2] ?? "");
  return m && unit ? { text: m[1] ?? "", unit } : { text: cell };
}
/** Nothing was lifted, in the words of a table made by hand. */
const NO_WEIGHT = /^(?:bw|body ?weight|none|n\/a|[-–—])$/i;

/** "2026-12-03 18:05:10", "3 Dec 2026, 6:05 PM" */
function minutesIn(cell: string): number | null {
  const m = /(?:^|[T\s,])(\d{1,2}):(\d\d)(?::\d\d)?\s*([ap]m)?/i.exec(cell.slice(0, 60));
  if (!m) return null;
  const h = Number(m[1]), half = m[3]?.toLowerCase(), hour = half ? (h % 12) + (half === "pm" ? 12 : 0) : h;
  return hour < 24 && Number(m[2]) < 60 ? hour * 60 + Number(m[2]) : null;
}

export function readFile(text: unknown, today: string, units: Units, choices: FileChoices = {}): FileRead | { help: string } {
  if (typeof text !== "string") return { help: "text must be the content of the file." };
  if (text.length > FILE_MAX) return { help: "This file is too large to read at once. Split it, for example by year, and import the parts." };
  if (text.includes("\u0000")) return { help: "This file can’t be read. Export your workouts as CSV, then choose that file." };
  const { rows, lines } = parseCsv(text);
  if (!rows.length) return { help: "This file is empty." };
  const keysOf = (row: readonly string[]): string[] => row.slice(0, 100).map(columnKey);
  const place = (keys: readonly string[], c: Column): number => { for (const n of NAMES[c]) { const at = keys.indexOf(n); if (at >= 0) return at; } return -1; };
  const at = rows.slice(0, 10).findIndex((r) => { const k = keysOf(r); return place(k, "date") >= 0 && place(k, "exercise") >= 0; });
  if (at < 0) return { help: "No columns for a date and an exercise were found. Mini reads what Strong, Hevy and FitNotes export, and any table with a date, an exercise, a weight and reps in each row." };
  const keys = keysOf(rows[at] ?? []), data = rows.slice(at + 1), dataLines = lines.slice(at + 1);
  if (data.length > ROWS_MAX) return { help: `This file has ${data.length} rows. Up to ${ROWS_MAX} can be imported at once, so split it, for example by year.` };
  const col = Object.fromEntries((Object.keys(NAMES) as Column[]).map((c) => [c, place(keys, c)])) as Record<Column, number>;
  const own = col.number >= 0 && keys.includes("weightunit"), hevy = keys.includes("exercisetitle");
  const from = own ? undefined : hevy ? "Hevy" : col.set >= 0 && keys.includes("workoutname") ? "Strong" : keys.includes("category") && (keys.includes("weightkgs") || keys.includes("weightlbs") || keys.includes("comment")) ? "FitNotes" : undefined;
  const cell = (row: readonly string[], c: Column): string => { const t = (row[col[c]] ?? "").trim(); return own ? unguard(t) : t; };

  const days = readDays(data.map((r) => cell(r, "date")), choices.dayFirst, units.weight !== "lb");
  const weightHead = unitIn(WEIGHTS, (keys[col.weight] ?? "").replace(/^weight/, "")), distanceHead = unitIn(DISTANCES, (keys[col.distance] ?? "").replace(/^distance/, ""));
  const weightUnit = choices.weightUnit ?? units.weight, distanceUnit = choices.distanceUnit ?? units.distance;
  const out: FileRead = { ...(from ? { from } : {}), workouts: [], left: [], dayFirst: days.dayFirst, ...(days.unclear ? { dayExample: days.unclear } : {}), asksWeight: false, asksDistance: false, weightUnit, distanceUnit, warmUps: 0, behind: [] };
  const byKey = new Map<string, FileWorkout>(), notes = new Map<FileWorkout, string[]>();
  let effort = false, rest = false;

  for (const [i, row] of data.entries()) {
    const line = dataLines[i] ?? 0, name = oneLine(cell(row, "exercise"), NAME_MAX), mark = cell(row, "set").toLowerCase();
    // Strong writes the rest between sets, and notes, as rows of their own.
    if (/^rest ?timer$/.test(mark)) { rest = true; continue; }
    if (mark === "note") continue;
    const drop = (reason: LeftReason, about = name): void => { out.left.push({ line, reason, text: oneLine(about, 60) }); };
    const date = days.days[i] ?? null;
    if (!date) { drop("date", cell(row, "date") || name); continue; }
    if (date > today) { drop("future", `${cell(row, "date")} ${name}`); continue; }
    if (!name) { drop("name", cell(row, "workout")); continue; }

    const given: Record<string, unknown> = {};
    let odd = false;
    const lifted = withUnit(NO_WEIGHT.test(cell(row, "weight")) ? "" : cell(row, "weight"), WEIGHTS), went = withUnit(cell(row, "distance"), DISTANCES);
    const number = (c: Column): number => { const t = c === "weight" ? lifted.text : c === "distance" ? went.text : cell(row, c); if (!t) return 0; const n = c === "weight" ? readWeight(t) : readNumber(t); if (n === null) odd = true; return n ?? 0; };
    const weight = number("weight"), reps = number("reps"), distance = number("distance");
    const inTable = cell(row, "seconds") ? number("seconds") : cell(row, "time") ? readTime(cell(row, "time"), 1) ?? Number.NaN : 0;
    if (odd || Number.isNaN(inTable)) { drop("numbers"); continue; }
    // Other apps write 0 where nothing was lifted; here it is a 0 that was typed.
    if (weight || (own && cell(row, "weight"))) {
      const unit = lifted.unit ?? weightHead ?? unitIn(WEIGHTS, cell(row, "weightUnit"));
      if (!unit) out.asksWeight = true;
      Object.assign(given, { weight, weightUnit: unit ?? weightUnit });
    }
    if (reps) given.reps = Math.round(reps);
    if (distance) {
      const unit = went.unit ?? distanceHead ?? unitIn(DISTANCES, cell(row, "distanceUnit"));
      if (!unit) out.asksDistance = true;
      Object.assign(given, { distance, distanceUnit: unit ?? distanceUnit });
    }
    if (inTable >= 1) given.seconds = inTable;
    const warmUp = mark === "w" || /^warm/i.test(cell(row, "type"));
    if (warmUp) given.warmUp = true;
    const set = checkSet(given, units);
    if (typeof set === "string") { drop("numbers"); continue; }
    if (isBlank(set)) { drop("empty"); continue; }

    const title = oneLine(cell(row, "workout"), TITLE_MAX), key = JSON.stringify(own ? [date, cell(row, "number")] : col.workout >= 0 ? [cell(row, "date"), title] : [date]);
    let w = byKey.get(key);
    if (!w) {
      w = { line, date, time: minutesIn(cell(row, "date")), name: title, note: "", items: [] };
      byKey.set(key, w);
      out.workouts.push(w);
      notes.set(w, []);
    }
    const last = w.items[w.items.length - 1], same = nameKey(name);
    // This app keeps an exercise done twice as two; the others mean one, also when its sets alternate with another's.
    let item = own ? (last && nameKey(last.name) === same && cell(row, "set") !== "1" ? last : undefined) : w.items.find((x) => nameKey(x.name) === same);
    if (!item) {
      if (w.items.length >= ITEMS_MAX) { drop("many"); continue; }
      item = { name, sets: [], lines: [] };
      w.items.push(item);
    }
    if (item.sets.length >= SETS_MAX) { drop("many"); continue; }
    item.sets.push(set);
    item.lines.push(line);
    if (warmUp) out.warmUps++;
    if (cell(row, "effort")) effort = true;
    const said = notes.get(w) ?? [], about = cell(row, "note"), here = cell(row, "setNote");
    if (about && !said.includes(about)) said.unshift(about);
    if (here && !said.includes(`${name}: ${here}`)) said.push(`${name}: ${here}`);
  }
  // The first of a day was done first. This app and many others write the newest on top.
  const first = out.workouts[0], end = out.workouts[out.workouts.length - 1];
  if (own || (first && end && first.date > end.date)) out.workouts.reverse();
  for (const [w, said] of notes) w.note = said.join("\n").replace(/[^\S\n]+/g, " ").trim().slice(0, NOTE_MAX);
  if (effort) out.behind.push("effort");
  if (rest) out.behind.push("rest");
  if (!out.workouts.length && !out.left.length) return { help: "There are no workouts in this file." };
  return out;
}
