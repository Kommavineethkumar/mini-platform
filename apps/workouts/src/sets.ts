// One set of an exercise: what is written down, in the unit it was typed in, and how it reads. A weight or a distance is kept
// as a whole number of a unit so small that kilograms and pounds, kilometres and miles are all exact in it, together with the
// unit it was typed in. So 60 kg is always 60 kg, and 135 lb never comes back as 134.9. Pure.

/** weight: weight and reps · reps · time · distance: distance and time */
export type Kind = "weight" | "reps" | "time" | "distance";
export const KINDS: readonly Kind[] = ["weight", "reps", "time", "distance"];
export const isKind = (v: unknown): v is Kind => KINDS.includes(v as Kind);
export const KIND_WORDS: Record<Kind, string> = { weight: "Weight and reps", reps: "Reps", time: "Time", distance: "Distance and time" };

export type WeightUnit = "kg" | "lb";
export type DistanceUnit = "km" | "mi";
/** Metres are for a track, a pool or a rowing machine: they stay metres whatever the setting is. */
export type AnyDistance = DistanceUnit | "m";
export interface Units { weight: WeightUnit; distance: DistanceUnit }

export interface SetVals {
  weight?: number; weightUnit?: WeightUnit;
  reps?: number;
  distance?: number; distanceUnit?: AnyDistance;
  seconds?: number;
  /** Done to get warm: no best ever, no chart, and never compared with a set that counts. */
  warmUp?: true;
}
/** The sets that count, or those done to get warm. */
export const counting = <T extends Pick<SetVals, "warmUp">>(sets: readonly T[], warm = false): T[] => sets.filter((s) => !!s.warmUp === warm);

/** A kilogram and a pound in ten-millionths of a gram, a metre and a mile in millionths of a metre. */
const WEIGHT: Record<WeightUnit, number> = { kg: 10_000_000_000, lb: 4_535_923_700 };
const DISTANCE: Record<AnyDistance, number> = { m: 1_000_000, km: 1_000_000_000, mi: 1_609_344_000 };
const WEIGHT_DECIMALS = 2, DISTANCE_DECIMALS = 3;
export const WEIGHT_MAX = 2000, REPS_MAX = 10_000, SECONDS_MAX = 99 * 3600;
export const DISTANCE_MAX: Record<AnyDistance, number> = { km: 5000, mi: 3000, m: 200_000 };

export const round = (n: number, decimals: number): number => { const by = 10 ** decimals; return Math.round((n + Number.EPSILON) * by) / by; };
/** `n` of a unit, exactly. Worked out in whole hundredths or thousandths, so no fraction gets in. */
const exact = (n: number, unit: number, decimals: number): number => (Math.round(n * 10 ** decimals) * unit) / 10 ** decimals;

export const weightOf = (s: SetVals): number => (s.weight === undefined ? 0 : exact(s.weight, WEIGHT[s.weightUnit ?? "kg"], WEIGHT_DECIMALS));
export const distanceOf = (s: SetVals): number => (s.distance === undefined ? 0 : exact(s.distance, DISTANCE[s.distanceUnit ?? "km"], DISTANCE_DECIMALS));
export const metresOf = (s: SetVals): number => distanceOf(s) / DISTANCE.m;

/** An exact weight in a unit, to show: as typed when it was typed in it, else to one decimal. */
export const inWeight = (at: number, unit: WeightUnit): number => { const n = at / WEIGHT[unit], own = round(n, WEIGHT_DECIMALS); return Math.abs(n - own) < 1e-9 ? own : round(n, 1); };
export const inDistance = (at: number, unit: AnyDistance): number => { const n = at / DISTANCE[unit], own = round(n, DISTANCE_DECIMALS); return Math.abs(n - own) < 1e-9 ? own : round(n, 2); };

/** The set as it shows with these units. What was typed in one of them is left alone. */
export function shownIn(s: SetVals, u: Units): SetVals {
  const out = { ...s };
  if (s.weight !== undefined && s.weightUnit !== u.weight) { out.weight = inWeight(weightOf(s), u.weight); out.weightUnit = u.weight; }
  if (s.distance !== undefined && s.distanceUnit !== "m" && s.distanceUnit !== u.distance) { out.distance = inDistance(distanceOf(s), u.distance); out.distanceUnit = u.distance; }
  return out;
}

// ------------------------------------------------------------------ keeping

/** A set in storage. The names are short, since a person has thousands. */
export interface KeptSet { w?: number; wu?: WeightUnit; r?: number; d?: number; du?: AnyDistance; t?: number; /** A warm-up. */ u?: 1 }

export function keepSet(s: SetVals): KeptSet {
  return {
    ...(s.weight === undefined ? {} : { w: weightOf(s), wu: s.weightUnit ?? "kg" }), ...(s.reps === undefined ? {} : { r: s.reps }),
    ...(s.distance === undefined ? {} : { d: distanceOf(s), du: s.distanceUnit ?? "km" }), ...(s.seconds === undefined ? {} : { t: s.seconds }),
    ...(s.warmUp ? { u: 1 as const } : {}),
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const whole = (v: unknown, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v > 0 && v <= max;
const amount = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

/** A stored set, or null when it is junk. */
export function readKept(v: unknown): SetVals | null {
  if (!isObj(v)) return null;
  const s: SetVals = {};
  if (amount(v.w) && (v.wu === "kg" || v.wu === "lb")) { s.weight = round(v.w / WEIGHT[v.wu], WEIGHT_DECIMALS); s.weightUnit = v.wu; }
  if (whole(v.r, REPS_MAX)) s.reps = v.r;
  if (amount(v.d) && (v.du === "km" || v.du === "mi" || v.du === "m")) { s.distance = round(v.d / DISTANCE[v.du], DISTANCE_DECIMALS); s.distanceUnit = v.du; }
  if (whole(v.t, SECONDS_MAX)) s.seconds = v.t;
  if (v.u === 1) s.warmUp = true;
  return Object.keys(s).length ? s : null;
}

// ------------------------------------------------------------------ checking

/** Whether the set says enough to be written down. A weight is optional (a machine without numbers), and so is one of distance and time. */
export function isWhole(kind: Kind, s: SetVals): boolean {
  if (kind === "weight" || kind === "reps") return s.reps !== undefined;
  return kind === "time" ? s.seconds !== undefined : s.distance !== undefined || s.seconds !== undefined;
}
export const isBlank = (s: SetVals): boolean => s.weight === undefined && s.reps === undefined && s.distance === undefined && s.seconds === undefined;

const PARTS: Record<Kind, readonly (keyof SetVals)[]> = { weight: ["weight", "reps"], reps: ["reps"], time: ["seconds"], distance: ["distance", "seconds"] };
export const partsOf = (kind: Kind): readonly (keyof SetVals)[] => PARTS[kind];

/** What an exercise of this kind has no place for, in words, or null. */
export function misfit(kind: Kind, s: SetVals): string | null {
  const extra = (["weight", "distance", "reps", "seconds"] as const).find((k) => s[k] !== undefined && !PARTS[kind].includes(k));
  return extra ? ({ weight: "a weight", distance: "a distance", reps: "reps", seconds: "a time" } as const)[extra as "weight" | "distance" | "reps" | "seconds"] : null;
}

/** A set given from outside, checked. A sentence says what is wrong. `units`: what a number without a unit is in. */
export function checkSet(v: unknown, units: Units): SetVals | string {
  if (!isObj(v)) return "Each set needs numbers, like {\"weight\": 60, \"reps\": 8}.";
  const s: SetVals = {};
  if (v.weight !== undefined) {
    const unit = v.weightUnit ?? units.weight;
    if (unit !== "kg" && unit !== "lb") return "weightUnit must be kg or lb.";
    if (!amount(v.weight) || v.weight > WEIGHT_MAX) return `weight must be a number from 0 to ${WEIGHT_MAX}.`;
    s.weight = round(v.weight, WEIGHT_DECIMALS); s.weightUnit = unit;
  }
  if (v.reps !== undefined) {
    if (!whole(v.reps, REPS_MAX)) return "reps must be a whole number above 0.";
    s.reps = v.reps;
  }
  if (v.distance !== undefined) {
    const unit = v.distanceUnit ?? units.distance;
    if (unit !== "km" && unit !== "mi" && unit !== "m") return "distanceUnit must be km, mi or m.";
    if (!amount(v.distance) || v.distance <= 0 || v.distance > DISTANCE_MAX[unit]) return `distance must be a number above 0 and up to ${DISTANCE_MAX[unit]} ${unit}.`;
    s.distance = round(v.distance, DISTANCE_DECIMALS); s.distanceUnit = unit;
    if (s.distance <= 0) return "That distance is too short to keep.";
  }
  if (v.seconds !== undefined) {
    const t = typeof v.seconds === "number" ? Math.round(v.seconds) : v.seconds;
    if (!whole(t, SECONDS_MAX)) return "seconds must be above 0 and under 100 hours.";
    s.seconds = t;
  }
  if (v.warmUp !== undefined && typeof v.warmUp !== "boolean") return "warmUp must be true or false.";
  if (v.warmUp) s.warmUp = true;
  return s;
}

// ------------------------------------------------------------------ numbers and times as text

/** "1:02:30", "28:00" or "0:45": a time in a field or a column. */
export function clock(seconds: number): string {
  const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), s = String(Math.floor(seconds % 60)).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}
/** "45 s", "28 min", "1 min 30 s", "1 h 2 min": a time in a sentence. */
export function timeWords(seconds: number): string {
  const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), s = seconds % 60;
  return [h ? `${h} h` : "", m ? `${m} min` : "", s ? `${s} s` : ""].filter(Boolean).join(" ") || "0 s";
}

/** A number typed in a field: "62.5", "62,5". Null for anything else. */
export function readNumber(text: string): number | null {
  const t = text.trim().replace(",", ".");
  return /^(\d+\.?\d*|\.\d+)$/.test(t) ? Number(t) : null;
}
/** A weight in a field or a file. It is kept to two decimals, so three digits after a comma are thousands, as in the line (line.ts): "1,000" lb. */
export const readWeight = (text: string): number | null => readNumber(text.replace(/^(\s*[12]),(?=\d{3}(?:\D|$))/, "$1"));
/** A time typed in a field: "1:30", "28:00", "1:02:30", "28 min", "90 s"; a bare number is in `bare` (60 for minutes, 1 for seconds). */
export function readTime(text: string, bare: 1 | 60): number | null {
  const t = text.trim().toLowerCase().replace(",", ".");
  const parts = /^(\d+):([0-5]?\d)(?::([0-5]?\d))?$/.exec(t);
  if (parts) return parts[3] === undefined ? Number(parts[1]) * 60 + Number(parts[2]) : Number(parts[1]) * 3600 + Number(parts[2]) * 60 + Number(parts[3]);
  const plain = readNumber(t);
  if (plain !== null) return Math.round(plain * bare);
  const m = /^(?:(\d+(?:\.\d+)?) ?h(?:ours?|rs?)?)? ?(?:(\d+(?:\.\d+)?) ?m(?:in(?:ute)?s?)?)? ?(?:(\d+) ?s(?:ec(?:ond)?s?)?)?$/.exec(t);
  return m && (m[1] || m[2] || m[3]) ? Math.round(Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)) : null;
}
/** What a bare number means in the time field of this kind: a plank is held for seconds, a run takes minutes. */
export const bareTime = (kind: Kind): 1 | 60 => (kind === "distance" ? 60 : 1);

// ------------------------------------------------------------------ sets as text

const weightText = (s: SetVals): string => `${s.weight} ${s.weightUnit}`;
const repsText = (n: number | undefined): string => `${n} ${n === 1 ? "rep" : "reps"}`;

/** "60 kg × 8", "8 reps", "1 min 30 s", "5 km in 28 min". Give it a set as it shows (`shownIn`). */
export function setText(kind: Kind, s: SetVals): string {
  if (kind === "weight") return s.weight === undefined ? repsText(s.reps) : `${weightText(s)} × ${s.reps}`;
  if (kind === "reps") return repsText(s.reps);
  if (kind === "time") return timeWords(s.seconds ?? 0);
  return [s.distance === undefined ? "" : `${s.distance} ${s.distanceUnit}`, s.seconds === undefined ? "" : timeWords(s.seconds)].filter(Boolean).join(" in ");
}

/** All sets of an exercise on one line: "60 kg × 8, 8, 7 · 50 kg × 10", "10, 8, 8 reps", "45 s, 40 s", "warm-up 40 kg × 5 · 60 kg × 8". Without `units`: as typed. */
export function setsText(kind: Kind, sets: readonly SetVals[], units?: Units): string {
  const runs: SetVals[][] = [];
  for (const s of sets) { const run = runs[runs.length - 1]; if (run && !!run[0]?.warmUp === !!s.warmUp) run.push(s); else runs.push([s]); }
  // Each weight says so by itself: after the first of two it would read as a set that counts.
  return runs.map((run) => { const text = alikeText(kind, run, units); return run[0]?.warmUp ? text.split(" · ").map((t) => `warm-up ${t}`).join(" · ") : text; }).join(" · ");
}
function alikeText(kind: Kind, sets: readonly SetVals[], units?: Units): string {
  const shown = units ? sets.map((s) => shownIn(s, units)) : sets;
  if (kind === "reps" && shown.length) return `${shown.map((s) => s.reps).join(", ")} ${shown.length === 1 && shown[0]?.reps === 1 ? "rep" : "reps"}`;
  if (kind !== "weight") return shown.map((s) => setText(kind, s)).join(", ");
  const groups: SetVals[][] = [];
  for (const s of shown) { const last = groups[groups.length - 1]; if (last && last[0]?.weight === s.weight) last.push(s); else groups.push([s]); }
  return groups.map((g) => (g[0]?.weight === undefined ? (g.length === 1 ? repsText(g[0]?.reps) : `${g.map((s) => s.reps).join(", ")} reps`) : `${weightText(g[0])} × ${g.map((s) => s.reps).join(", ")}`)).join(" · ");
}

export const counted = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

// ------------------------------------------------------------------ units to begin with

const US_ZONE = /^(?:America\/(?:New_York|Detroit|Chicago|Denver|Boise|Phoenix|Los_Angeles|Anchorage|Juneau|Sitka|Metlakatla|Yakutat|Nome|Adak|Menominee|Indiana\/.*|Kentucky\/.*|North_Dakota\/.*)|Pacific\/Honolulu|US\/.*)$/;
const UK_ZONE = /^Europe\/(?:London|Belfast|Jersey|Guernsey|Isle_of_Man)$/;

/** Pounds and miles in the United States, kilograms and miles in the United Kingdom, else kilograms and kilometres. The computer's
 *  time zone says where it is; the language only where that is missing, since many people use American English elsewhere. */
export function guessUnits(languages: readonly string[], timeZone: string | undefined): Units {
  const region = timeZone && !/^(?:UTC|GMT|Etc\/.*)$/.test(timeZone) ? (US_ZONE.test(timeZone) ? "US" : UK_ZONE.test(timeZone) ? "GB" : "") : /[-_]([A-Z]{2})\b/.exec(languages[0] ?? "")?.[1];
  return { weight: region === "US" ? "lb" : "kg", distance: region === "US" || region === "GB" ? "mi" : "km" };
}
