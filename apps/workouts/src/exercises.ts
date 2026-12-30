// The names an exercise can have: the person's own list, and a small built-in one to pick from. An exercise joins the
// person's list the first time they use it. Pure.
import { counted, isKind, type Kind } from "./sets";

/** `restSeconds`: the rest after a set of it, 0 for none, where it is not the usual one (Setup.rest). */
export interface Exercise { id: string; name: string; kind: Kind; restSeconds?: number }
/** The longest rest that is timed, in seconds. */
export const REST_MAX = 900;
export const isRest = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= REST_MAX;
export const NAME_MAX = 60;
export const EXERCISES_MAX = 400;

/** `also`: other words people type for it. The first of a kind that fits what was typed wins. */
interface Common extends Exercise { also?: readonly string[] }
const common = (kind: Kind, names: readonly (string | readonly [string, ...string[]])[]): Common[] =>
  names.map((n) => { const [name = "", ...also] = typeof n === "string" ? [n] : n; return { id: name.toLowerCase().replace(/[^a-z]+/g, "-"), name, kind, also }; });

export const COMMON: readonly Common[] = [
  ...common("weight", [
    ["Bench press", "bench"], "Incline bench press", ["Overhead press", "ohp", "shoulder press", "military press"], "Dumbbell press", ["Squat", "back squat"], "Front squat", "Goblet squat",
    ["Deadlift", "dl"], ["Romanian deadlift", "rdl"], "Hip thrust", "Leg press", "Leg curl", "Leg extension", ["Lunge"], ["Calf raise"], ["Row", "barbell row", "bent over row", "dumbbell row"],
    ["Lat pulldown", "pulldown", "lat pull down"], ["Seated row", "cable row"], ["Biceps curl", "curl", "bicep curl", "dumbbell curl"], ["Triceps extension", "tricep extension", "triceps pushdown", "tricep pushdown"], ["Lateral raise", "side raise"], "Face pull", ["Chest fly", "fly", "flye", "flies"],
    ["Kettlebell swing", "swing", "kb swing"], ["Weighted pull-ups"], ["Weighted dips"],
  ]),
  ...common("reps", [["Pull-ups"], ["Chin-ups"], ["Push-ups", "press-ups"], ["Dips"], ["Sit-ups"], "Crunches", "Leg raises", "Burpees", "Jumping jacks"]),
  ...common("time", [["Plank", "planked"], "Side plank", ["Wall sit"], ["Yoga"], ["Stretching", "stretched", "stretch"], ["Skipping rope", "rope skipping", "jump rope", "skipped rope"]]),
  ...common("distance", [
    ["Run", "ran", "running", "jog", "jogged", "jogging", "treadmill"], ["Walk", "walked", "walking"], ["Cycle", "cycled", "cycling", "bike", "biked", "biking", "bike ride", "ride", "rode", "rode bike", "rode my bike"],
    ["Swim", "swam", "swimming", "swum"], ["Rowing machine", "rowed", "rowing", "row", "erg"], ["Hike", "hiked", "hiking"], ["Elliptical", "cross trainer"],
  ]),
];

/** How a name is compared: without case, hyphens, or the s of more than one ("Push ups", "pushup" and "Push-ups" are the same). */
export const nameKey = (name: string): string => name.normalize("NFKC").toLowerCase().replace(/[\s\-‐-―_.'’]+/g, "").replace(/(?<=ch|sh|ss)es$|(?<=.[^s])s$/, "");
const wordsKey = (name: string): string => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export const oneLine = (text: string, max: number): string => text.replace(/[\s\p{Cc}]+/gu, " ").trim().slice(0, max).trim();

/** The person's own exercise of that name, or else the common one. */
export function findExact(own: readonly Exercise[], name: string): Exercise | undefined {
  const key = nameKey(name);
  return key ? own.find((e) => nameKey(e.name) === key) ?? plain(COMMON.find((c) => nameKey(c.name) === key)) : undefined;
}
const plain = (c: Common | undefined): Exercise | undefined => c && { id: c.id, name: c.name, kind: c.kind };

/** A common exercise under the name the person gave it, if they have it already. */
const orOwn = (own: readonly Exercise[], c: Common): Exercise => own.find((e) => e.id === c.id) ?? { id: c.id, name: c.name, kind: c.kind };

/**
 * What a typed name means among the exercises that can take what was typed (`fits`): the name itself, another usual word for
 * it ("ran"), or, among the person's own, the only one that begins with it ("incline"). Null: a new one.
 */
export function meantBy(own: readonly Exercise[], typed: string, fits: (kind: Kind) => boolean): Exercise | null {
  const exact = findExact(own, typed);
  if (exact && fits(exact.kind)) return exact;
  const key = nameKey(typed), alias = key ? COMMON.find((c) => fits(c.kind) && c.also?.some((a) => nameKey(a) === key)) : undefined;
  if (alias) return orOwn(own, alias);
  if (exact) return exact;
  const other = key ? COMMON.find((c) => c.also?.some((a) => nameKey(a) === key)) : undefined;
  if (other) return orOwn(own, other);
  const words = wordsKey(typed), starts = words.length >= 3 ? own.filter((e) => wordsKey(e.name).startsWith(`${words} `)) : [];
  return starts.length === 1 ? starts[0] ?? null : null;
}

/** The exercises to pick from: the person's own first (in the order given), then the common ones they do not have; those with the words typed. */
export function pickFrom(own: readonly Exercise[], query: string): { own: Exercise[]; common: Exercise[]; exact: boolean } {
  const words = wordsKey(query).split(" ").filter(Boolean), key = nameKey(query);
  const hit = (name: string, also: readonly string[] = []): boolean => { const all = wordsKey([name, ...also].join(" ")); return words.every((w) => ` ${all}`.includes(` ${w}`)) || (key.length > 1 && [name, ...also].some((n) => nameKey(n).includes(key))); };
  const other = (e: Exercise): boolean => !!COMMON.find((c) => c.id === e.id)?.also?.some((a) => nameKey(a) === key);
  const rank = (e: Exercise): number => (nameKey(e.name) === key ? 0 : other(e) ? 0.5 : wordsKey(e.name).startsWith(words.join(" ")) ? 1 : 2);
  const sort = <T extends Exercise>(list: T[]): T[] => (words.length ? list.map((e, i) => ({ e, i })).sort((a, b) => rank(a.e) - rank(b.e) || a.i - b.i).map((x) => x.e) : list);
  const has = new Set(own.flatMap((e) => [e.id, nameKey(e.name)]));
  const mine = sort(own.filter((e) => hit(e.name, COMMON.find((c) => c.id === e.id)?.also))), rest = sort(COMMON.filter((c) => !has.has(c.id) && !has.has(nameKey(c.name)) && hit(c.name, c.also))).map((c) => ({ id: c.id, name: c.name, kind: c.kind }));
  return { own: mine, common: rest, exact: !!key && !!findExact(own, query) };
}

/** Which one is meant when only a name is given: the one, or the sentence that says why not. */
export function byName(own: readonly Exercise[], name: string): Exercise | string {
  const words = wordsKey(name), exact = findExact(own, name);
  if (exact && own.some((e) => e.id === exact.id)) return exact;
  const alias = COMMON.find((c) => c.also?.some((a) => nameKey(a) === nameKey(name))), known = alias && own.find((e) => e.id === alias.id);
  if (known) return known;
  const near = words ? own.filter((e) => wordsKey(e.name).includes(words)) : [];
  if (near.length === 1 && near[0]) return near[0];
  if (near.length > 1) return `“${name}” fits ${counted(near.length, "exercise")}: ${near.slice(0, 5).map((e) => e.name).join(", ")}. Say which one.`;
  return `There is no exercise called “${name}” yet.`;
}

export function readExercises(v: unknown): Exercise[] {
  const items = typeof v === "object" && v !== null && Array.isArray((v as { items?: unknown }).items) ? (v as { items: unknown[] }).items : [], seen = new Set<string>();
  return items.filter((e): e is Exercise => {
    const x = e as Partial<Exercise> | null;
    if (!x || typeof x.id !== "string" || !x.id || typeof x.name !== "string" || !x.name || !isKind(x.kind) || seen.has(x.id)) return false;
    seen.add(x.id);
    return true;
  }).map((e) => ({ id: e.id, name: e.name, kind: e.kind, ...(isRest(e.restSeconds) ? { restSeconds: e.restSeconds } : {}) }));
}

/** A few plain plans to begin with: names only. */
export interface Starter { id: string; name: string; exercises: readonly string[] }
export const STARTERS: readonly Starter[] = [
  { id: "full-body", name: "Full body", exercises: ["squat", "bench-press", "row", "overhead-press", "plank"] },
  { id: "upper-body", name: "Upper body", exercises: ["bench-press", "row", "overhead-press", "lat-pulldown", "biceps-curl"] },
  { id: "lower-body", name: "Lower body", exercises: ["squat", "romanian-deadlift", "leg-press", "leg-curl", "calf-raise"] },
  { id: "no-equipment", name: "Without equipment", exercises: ["push-ups", "lunge", "sit-ups", "burpees", "plank"] },
];
