// One exercise over time: the best ever, and the numbers its chart is drawn from. It says what was, never what should be. Warm-ups are left out. Pure.
import { counting, distanceOf, inDistance, inWeight, type Kind, metresOf, round, type SetVals, setText, shownIn, timeWords, clock, type Units, weightOf } from "./sets";

export interface Entry { workout: string; date: string; sets: SetVals[] }
/** `detail`: the set it was, where `text` alone does not say. */
export interface Best { label: string; text: string; detail?: string; date: string; workout: string }

type Measure = "weight" | "reps" | "time" | "pace" | "distance";
/** `value` is drawn; `text` says it. */
export interface Point { date: string; workout: string; value: number; text: string }
export interface Chart { id: Measure; label: string; /** Less is faster: drawn higher. */ lowOnTop?: boolean; points: Point[]; /** Writes a value on the axis. */ say: (value: number) => string }

/** Sets in the order they were done, so of two that are equal the first one is the best. */
const each = (entries: readonly Entry[]): { e: Entry; s: SetVals }[] => [...entries].reverse().flatMap((e) => counting(e.sets).map((s) => ({ e, s })));
function top<T>(list: readonly T[], worth: (x: T) => number | null, tie: (x: T) => number = () => 0): T | null {
  let best: T | null = null, at = 0;
  for (const x of list) {
    const w = worth(x);
    if (w === null) continue;
    if (best === null || w > at || (w === at && tie(x) > tie(best))) { best = x; at = w; }
  }
  return best;
}
const above = (n: number | undefined): number | null => (n ? n : null);
/** As heavy or as far as it reads in these units: 220.5 lb and 100 kg are both 100 kg, and then the reps or the time decide. */
const heavy = (s: SetVals, u: Units): number | null => above(inWeight(weightOf(s), u.weight));
const far = (s: SetVals, u: Units): number | null => above(inDistance(distanceOf(s), u.distance));
const metresASecond = (s: SetVals): number | null => (s.distance && s.seconds ? metresOf(s) / s.seconds : null);

// ------------------------------------------------------------------ pace

type PaceForm = "each" | "hour" | "pool";
/** 20 km/h: faster than that is hardly on foot, and people then speak of kilometres an hour. */
const ON_WHEELS = 20 / 3.6;
/** How the speed of this exercise is usually said: time per kilometre, kilometres an hour on a bicycle, or time per 100 m where metres are written down. */
function paceForm(exercise: string, sets: readonly SetVals[]): PaceForm {
  const speeds = sets.map(metresASecond).filter((v) => v !== null).sort((a, b) => a - b);
  if (exercise === "cycle" || (speeds[Math.floor(speeds.length / 2)] ?? 0) > ON_WHEELS) return "hour";
  return sets.every((s) => s.distance === undefined || s.distanceUnit === "m") ? "pool" : "each";
}
const METRES = { km: 1000, mi: 1609.344 };
function paceValue(speed: number, form: PaceForm, units: Units): number {
  return form === "hour" ? round((speed * 3600) / METRES[units.distance], 1) : (form === "pool" ? 100 : METRES[units.distance]) / speed;
}
const pacePart = (form: PaceForm, units: Units): string => (form === "hour" ? (units.distance === "km" ? "km/h" : "mph") : form === "pool" ? "per 100 m" : `per ${units.distance}`);
const paceText = (value: number, form: PaceForm, units: Units): string => `${form === "hour" ? value : clock(Math.round(value))} ${pacePart(form, units)}`;

// ------------------------------------------------------------------ best ever

/** `entries` newest first. */
export function bests(exercise: string, kind: Kind, entries: readonly Entry[], units: Units): Best[] {
  const all = each(entries), out: Best[] = [];
  const add = (label: string, hit: { e: Entry; s: SetVals } | null, text: (s: SetVals) => string, detail?: (s: SetVals) => string): void => { if (hit) out.push({ label, text: text(hit.s), ...(detail ? { detail: detail(hit.s) } : {}), date: hit.e.date, workout: hit.e.workout }); };
  const whole = (s: SetVals): string => setText(kind, shownIn(s, units));
  if (kind === "weight") {
    const most = top(all, ({ s }) => heavy(s, units), ({ s }) => s.reps ?? 0);
    add(most ? "Heaviest" : "Most reps", most ?? top(all, ({ s }) => above(s.reps)), whole);
  }
  if (kind === "reps") add("Most reps", top(all, ({ s }) => above(s.reps)), whole);
  if (kind === "time") add("Longest", top(all, ({ s }) => above(s.seconds)), whole);
  if (kind === "distance") {
    const longest = top(all, ({ s }) => far(s, units), ({ s }) => -(s.seconds ?? Number.MAX_SAFE_INTEGER)), form = paceForm(exercise, all.map((x) => x.s));
    add("Longest", longest ?? top(all, ({ s }) => above(s.seconds)), whole);
    add("Fastest", top(all, ({ s }) => metresASecond(s)), (s) => paceText(paceValue(metresASecond(s) ?? 1, form, units), form, units), whole);
  }
  return out;
}

// ------------------------------------------------------------------ the chart

/** Fewer than this is no line. */
export const CHART_FROM = 2;
/** More points than the chart has room for: the best of each stretch of days stands for it. */
const POINTS_MAX = 90;

/** What can be drawn: the best set of every workout. Only charts with a line in them. */
export function charts(exercise: string, kind: Kind, entries: readonly Entry[], units: Units): Chart[] {
  const old = [...entries].reverse(), form = paceForm(exercise, entries.flatMap((e) => counting(e.sets)));
  const chart = (id: Measure, label: string, worth: (s: SetVals) => number | null, value: (s: SetVals) => number, text: (s: SetVals) => string, say: (v: number) => string, lowOnTop?: boolean): Chart => {
    const points = old.flatMap((e): Point[] => { const s = top(counting(e.sets), worth); return s ? [{ date: e.date, workout: e.workout, value: value(s), text: text(s) }] : []; });
    return { id, label, points: thin(points, !!lowOnTop), say, ...(lowOnTop ? { lowOnTop } : {}) };
  };
  const whole = (s: SetVals): string => setText(kind, shownIn(s, units));
  const list = kind === "weight" ? [chart("weight", "Heaviest set", (s) => heavy(s, units), (s) => inWeight(weightOf(s), units.weight), whole, (v) => `${round(v, 1)} ${units.weight}`), chart("reps", "Most reps in a set", (s) => above(s.reps), (s) => s.reps ?? 0, whole, String)]
    : kind === "reps" ? [chart("reps", "Most reps in a set", (s) => above(s.reps), (s) => s.reps ?? 0, whole, (v) => String(Math.round(v)))]
    : kind === "time" ? [chart("time", "Longest", (s) => above(s.seconds), (s) => s.seconds ?? 0, whole, timeWords)]
    : [
      chart("pace", form === "hour" ? "Speed" : "Pace", metresASecond, (s) => paceValue(metresASecond(s) ?? 1, form, units), (s) => `${paceText(paceValue(metresASecond(s) ?? 1, form, units), form, units)}, ${whole(s)}`, (v) => paceText(form === "hour" ? round(v, 1) : v, form, units), form !== "hour"),
      chart("distance", "Distance", (s) => far(s, units), (s) => inDistance(distanceOf(s), units.distance), whole, (v) => `${round(v, 1)} ${units.distance}`),
      chart("time", "Time", (s) => above(s.seconds), (s) => s.seconds ?? 0, whole, (v) => timeWords(Math.round(v / 60) * 60 || Math.round(v))),
    ];
  const drawn = list.filter((c) => c.points.length >= CHART_FROM);
  // For weights the reps are only drawn where no weight is ever written down.
  return kind === "weight" ? drawn.slice(0, 1) : kind === "distance" ? drawn.slice(0, 2) : drawn;
}

function thin(points: Point[], low: boolean): Point[] {
  if (points.length <= POINTS_MAX) return points;
  const out: Point[] = [], size = points.length / POINTS_MAX;
  for (let i = 0; i < POINTS_MAX; i++) {
    const part = points.slice(Math.floor(i * size), Math.floor((i + 1) * size)), best = top(part, (p) => (low ? -p.value : p.value));
    if (best) out.push(best);
  }
  return out;
}
