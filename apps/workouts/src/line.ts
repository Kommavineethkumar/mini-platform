// The line for something already done: "ran 5 km in 28 min yesterday", "bench press 60 kg 3x8", "squat 100x5, 100x5, 90x8",
// "pull-ups 10, 8, 8", "squat w 40x5, 100x5" with a warm-up, several exercises after another. What it understood is shown before it is saved, so a likely reading
// is made; where two are as likely, the person is told what to type. Pure.
import { sayDate } from "@mini/sdk/days";
import { noSuchDay, takeDay } from "./days";
import { type Exercise, meantBy, NAME_MAX, nameKey, oneLine } from "./exercises";
import { type AnyDistance, checkSet, isWhole, type Kind, metresOf, misfit, type SetVals, type Units } from "./sets";

export const LINE_MAX = 600;
/** Sets one "20 x 10" may stand for. */
export const SETS_MAX = 60;

/** `isNew`: the person has none by this name yet; `exercise.id` is then "" unless it is a common one. */
export interface LineItem { exercise: Exercise; isNew: boolean; sets: SetVals[] }
export type Line = { ok: true; date: string; items: LineItem[]; note: string } | { ok: false; help: string };

/** An example in the person's own units: what it names is what they are shown back. */
export const exampleIn = (u: Units): string => (u.distance === "mi" ? "ran 3 miles in 28 min" : "ran 5 km in 28 min");
const howMuch = (u: Units): string => `Add how much, like bench press ${u.weight === "lb" ? "135 lb" : "60 kg"} 3x8 or ${exampleIn(u)}.`;

class Unclear extends Error {}

// ------------------------------------------------------------------ words and numbers

type Unit = "h" | "min" | "s" | "clock" | WeightWord | AnyDistance | "m?";
type WeightWord = "kg" | "lb";
type Token = { is: "number"; n: number; unit?: Unit } | { is: "x" | "in" | "at" | "sets" | "reps" } | { is: "word"; text: string };
type Num = Extract<Token, { is: "number" }>;

const UNITS: readonly [RegExp, Unit][] = [
  [/^(?:kgs?|kilos?|kilograms?)$/, "kg"], [/^(?:lbs?|pounds?|#)$/, "lb"], [/^(?:kms?|k|kilomet(?:er|re)s?)$/, "km"], [/^(?:mi|miles?)$/, "mi"], [/^met(?:er|re)s?$/, "m"], [/^m$/, "m?"],
  [/^(?:h|hrs?|hours?)$/, "h"], [/^(?:mins?|minutes?|['’′])$/, "min"], [/^(?:s|secs?|seconds?)$/, "s"],
];
/** A clock time takes the unit after it: "28:30 min", "1:30 h". */
const TOKEN = /(\d+):(\d\d)(?::(\d\d))?(?:\s*(h(?:(?:ou)?rs?)?|m(?:in(?:ute)?s?)?)(?![\p{L}\d]))?|(\d+(?:\.\d+)?|\.\d+)\s*(?:([a-z]+|['’′#])(?![\p{L}]))?|([x×*])(?=\s*\d)|(@)|([\p{L}\p{N}\-'’&()+/.]+)/giu;
const FILLER = new Set("did do went i a an the my some of for with and at in on by each per was is it about around ca total then x".split(" "));

/** Times people write in words, as minutes. The longer ones first: "an hour and a half" holds "an hour". */
const SPOKEN: readonly [RegExp, string][] = [
  [/\b(?:(?:an|one|1) )?hour and a half\b|\b(?:one|1) and a half hours?\b/gi, "1 h 30 min"], [/\bhalf (?:an )?hour\b/gi, "30 min"],
  [/\bthree quarters of an hour\b/gi, "45 min"], [/\b(?:(?:a|one) )?quarter of an hour\b/gi, "15 min"], [/\b(?:an|one) hour\b/gi, "1 h"],
];

function tokens(text: string): Token[] {
  const out: Token[] = [];
  for (const m of text.matchAll(TOKEN)) {
    if (m[1] !== undefined) {
      const hours = m[3] !== undefined || m[4]?.toLowerCase().startsWith("h");
      out.push({ is: "number", unit: "clock", n: hours ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0) : Number(m[1]) * 60 + Number(m[2]) });
      continue;
    }
    if (m[5] !== undefined) {
      const word = m[6]?.toLowerCase(), unit = word && UNITS.find(([re]) => re.test(word))?.[1];
      out.push({ is: "number", n: Number(m[5]), ...(unit ? { unit } : {}) });
      if (word && !unit) out.push(...named(m[6] ?? ""));
      continue;
    }
    if (m[7]) out.push({ is: "x" });
    else if (m[8]) out.push({ is: "at" });
    else out.push(...named(m[9] ?? ""));
  }
  return joinTimes(out);
}

function named(word: string): Token[] {
  const w = word.toLowerCase();
  if (w === "x") return [{ is: "x" }];
  if (w === "in" || w === "for") return [{ is: "in" }, { is: "word", text: word }];
  if (/^sets?$/.test(w)) return [{ is: "sets" }];
  if (/^(?:reps?|repetitions?|times)$/.test(w)) return [{ is: "reps" }];
  return [{ is: "word", text: word }];
}

const TIME: Partial<Record<Unit, number>> = { h: 3600, min: 60, s: 1, clock: 1 };
/** "1 h 5 min", "1h05", "28 min and 30 s" become one time, in seconds. */
function joinTimes(list: Token[]): Token[] {
  const out: Token[] = [];
  for (let i = 0; i < list.length; i++) {
    const t = list[i];
    if (!t) continue;
    // "1m30s": minutes, while "50m 10s" is a sprint.
    const after = list[i + 1];
    if (t.is === "number" && t.unit === "m?" && t.n < 100 && t.n % 25 !== 0 && after?.is === "number" && after.unit === "s" && after.n < 60) t.unit = "min";
    if (t.is !== "number" || !(t.unit === "h" || t.unit === "min")) { out.push(t); continue; }
    let seconds = t.n * (TIME[t.unit] ?? 1), under: "h" | "min" = t.unit;
    for (;;) {
      const gap = list[i + 1], and = gap?.is === "word" && gap.text.toLowerCase() === "and" ? 1 : 0, next = list[i + 1 + and];
      if (next?.is !== "number" || next.n >= 60) break;
      const unit: Unit | undefined = next.unit === "m?" ? "min" : next.unit ?? (and ? undefined : under === "h" ? "min" : "s");
      if (!(under === "h" && (unit === "min" || unit === "s")) && !(under === "min" && unit === "s")) break;
      if (next.unit === undefined && list[i + 2 + and]?.is === "x") break;
      seconds += next.n * (TIME[unit] ?? 1);
      i += 1 + and;
      if (unit !== "min") break;
      under = unit;
    }
    out.push({ is: "number", n: Math.round(seconds), unit: "clock" });
  }
  return out.map((t) => (t.is === "number" && t.unit === "s" ? { ...t, unit: "clock" } : t));
}

// ------------------------------------------------------------------ one part of the line

/** What is known when a part without a name goes on with the exercise before it. */
interface Going { sets: SetVals[]; weight?: Pick<SetVals, "weight" | "weightUnit">; /** Said, but no reps yet. */ waiting: boolean; weightFirst: boolean }

/** A weight without a unit that is above this is a weight: nobody does 13 sets. */
const MANY_SETS = 12;
const SETS_OF = "Say how many reps each set had, like 3 sets of 8.";
const isWeight = (t: Num): boolean => t.unit === "kg" || t.unit === "lb";
const isDistance = (t: Num): boolean => t.unit === "km" || t.unit === "mi" || t.unit === "m";
const plain = (t: Num): boolean => t.unit === undefined;

function setsIn(list: readonly Token[], going: Going, units: Units, kind: Kind | null, warm: boolean): void {
  const asWeight = (t: Num): Going["weight"] => ({ weight: t.n, weightUnit: isWeight(t) ? (t.unit as WeightWord) : units.weight });
  /** `sets`: which of its numbers says how many sets there were ("5 x 3 sets"), or -1. */
  const chains: { of: Num[]; reps: boolean; sets: number; after: boolean }[] = [];
  const hasDistance = list.some((t) => t.is === "number" && isDistance(t));
  let after = false;
  list.forEach((t, i) => {
    if (t.is === "in") after = true;
    if (t.is !== "number") return;
    let num = t;
    if (num.unit === "m?") num = isMinutes(num.n, after || hasDistance, kind) ? { ...num, n: num.n * 60, unit: "clock" } : { ...num, unit: "m" };
    const before = list[i - 1], joined = before?.is === "x" || (before?.is === "sets" && chains.length > 0) || (before?.is === "word" && before.text.toLowerCase() === "of" && list[i - 2]?.is === "sets");
    const last = chains[chains.length - 1], next = list[i + 1];
    if (joined && last) { last.of.push(num); last.reps ||= next?.is === "reps"; if (next?.is === "sets") last.sets = last.of.length - 1; }
    else chains.push({ of: [num], reps: next?.is === "reps", sets: next?.is === "sets" ? 0 : -1, after });
    after = false;
  });

  let distance: Num | undefined, time: Num | undefined;
  const reps: { n: number; of: number; at?: Going["weight"] }[] = [], loose: Num[] = [], timed: { t: Num; of: number }[] = [];
  let weight = going.weight, own = false, repsFirst = false, count = 0;
  /** With several weights each set keeps its own: "60 kg x10 80 kg x5", "10 reps 60 kg 5 reps 80 kg". */
  const setWeight = (t: Num): void => {
    if (!own) repsFirst = reps.length > 0;
    const before = weight;
    weight = asWeight(t);
    if (own || repsFirst) for (const r of reps) r.at ??= repsFirst ? weight : before;
    own = true;
  };
  for (const c of chains) {
    const [a, b, d] = c.of;
    if (!a) continue;
    if (a && b && d) {
      if (isWeight(a) || (plain(a) && !isWeight(b) && !isWeight(d) && (a.n > 20 || (a.n > MANY_SETS && d.n <= MANY_SETS)) && a.n > b.n)) { setWeight(a); reps.push(c.sets === 1 ? { n: d.n, of: b.n } : { n: b.n, of: d.n }); }
      else if (isWeight(b)) { setWeight(b); reps.push({ n: d.n, of: a.n }); }
      else { setWeight(d); reps.push({ n: b.n, of: a.n }); }
    } else if (a && b) {
      if (isWeight(a)) { setWeight(a); reps.push({ n: b.n, of: 1 }); }
      // "3 sets 60 kg 8 reps": the reps are still to come.
      else if (isWeight(b)) { setWeight(b); if (c.sets === 0) count = a.n; else reps.push({ n: a.n, of: 1 }); }
      else if (!plain(b)) timed.push({ t: b, of: a.n });
      // "Plank 60 s x 3", "run 400 m x 4": what each one was, and how many.
      else if (!plain(a)) timed.push({ t: a, of: b.n });
      else if (c.sets === 1) reps.push({ n: a.n, of: b.n });
      // "100x5, 3x8": three sets with the weight before, which nobody leaves for a small part of it in one step.
      else if (going.weightFirst && c.sets < 0 && Number.isInteger(a.n) && a.n <= MANY_SETS && a.n * 4 < (weight?.weight ?? 0)) reps.push({ n: b.n, of: a.n });
      else if ((!own || (going.weightFirst && a.n > MANY_SETS)) && !loose.length && !chains.some((x) => x.of.some(isWeight)) && !going.waiting && kind !== "reps" && c.sets < 0 && (going.weightFirst || a.n > MANY_SETS || !Number.isInteger(a.n))) { setWeight(a); going.weightFirst = true; reps.push({ n: b.n, of: 1 }); }
      else if (kind === "reps" && a.n > MANY_SETS) reps.push({ n: a.n, of: b.n });
      else reps.push({ n: b.n, of: a.n });
    } else if (isWeight(a)) setWeight(a);
    else if (isDistance(a)) { if (distance) timed.push({ t: a, of: 1 }); else distance = a; }
    else if (!plain(a)) { if (time) timed.push({ t: a, of: 1 }); else time = a; }
    else if (c.reps) { reps.push({ n: a.n, of: count || 1 }); count = 0; }
    // "8 reps 3 sets", "3 sets at 60 kg for 8"
    else if (c.sets === 0) { const [one, ...more] = reps; if (!one && !loose.length) count = a.n; else if (!one || more.length || one.of > 1) throw new Unclear(SETS_OF); else one.of = a.n; }
    else if (c.after && distance) time = { ...a, n: a.n * 60, unit: "clock" };
    else loose.push(a);
  }

  if (count) { const [t] = loose; if (loose.length !== 1 || !t || reps.length) throw new Unclear(SETS_OF); loose.pop(); reps.push({ n: t.n, of: count }); }
  // Numbers that stand alone: the weight of "60 3x8", or the reps of "10, 8, 8".
  for (const [i, t] of loose.entries()) {
    const alone = loose.length === 1;
    if (kind === "time" || kind === "distance" || distance || time || timed.length) throw new Unclear(`Say what ${t.n} is, like ${kind === "time" ? `${t.n} min or ${t.n} s` : `${t.n} ${units.distance} or ${t.n} min`}.`);
    if (!own && !going.waiting && i === 0 && kind !== "reps" && (reps.length > 0 || (loose.length === 2 && t.n > MANY_SETS && t.n > (loose[1]?.n ?? 0)))) setWeight(t);
    else if (alone && !own && !going.weight && !going.sets.length && kind === "weight" && !reps.length) throw new Unclear(`Say how many reps, like ${t.n} ${units.weight} 3x8.`);
    else reps.push({ n: t.n, of: 1 });
  }

  const put = (s: SetVals, of = 1, asWarmUp = warm): void => {
    if (!Number.isInteger(of) || of < 1 || of > SETS_MAX) throw new Unclear(`Up to ${SETS_MAX} sets of an exercise fit in one line.`);
    const ok = checkSet({ ...s, ...(asWarmUp ? { warmUp: true } : {}) }, units);
    if (typeof ok === "string") throw new Unclear(s.reps !== undefined && !Number.isInteger(s.reps) ? "Reps are whole numbers, like 60 kg 3x8." : "One of the numbers is too small or too large to keep.");
    for (let i = 0; i < of; i++) going.sets.push({ ...ok });
  };
  if (own) { going.weight = weight; going.waiting = reps.length === 0; }
  // "3x8, 60 kg": the weight of the sets before the comma.
  if (going.waiting && going.sets.length && going.sets.every((s) => s.reps !== undefined && s.weight === undefined)) { const bare = going.sets.splice(0); going.waiting = false; for (const s of bare) put({ ...weight, ...s }, 1, !!s.warmUp); }
  if (reps.length) { for (const r of reps) put({ ...(r.at ?? weight), reps: r.n }, r.of); going.waiting = false; }
  const last = going.sets[going.sets.length - 1];
  if (distance || time) {
    const s: SetVals = { ...(distance ? { distance: distance.n, distanceUnit: distance.unit as AnyDistance } : {}), ...(time ? { seconds: time.n } : {}) };
    // "ran 5 km, 28 min": the time belongs to the distance before the comma.
    if (!distance && last?.distance !== undefined && last.seconds === undefined && !!last.warmUp === warm) { going.sets.pop(); put({ ...last, ...s }); } else put(s);
  }
  for (const { t, of } of timed) put(isDistance(t) ? { distance: t.n, distanceUnit: t.unit as AnyDistance } : { seconds: t.n }, of);
}

/** "28m" is minutes after a distance or for something that is timed; "400m" and "50m" are metres. */
function isMinutes(n: number, afterDistance: boolean, kind: Kind | null): boolean {
  if (afterDistance || kind === "time") return true;
  if (n >= 100 || n % 25 === 0) return false;
  throw new Unclear(`Write ${n} min for minutes, or ${n} metres.`);
}

/** A colon between two numbers is minutes and seconds, unless nobody goes that far that fast: "ran 15 km in 1:30". */
const FASTEST = 25;
function readClock(s: SetVals, text: string): SetVals {
  return s.distance !== undefined && s.seconds !== undefined && s.seconds < 24 * 60 && metresOf(s) / s.seconds > FASTEST && /\d:\d\d(?!:?\d|\s*m(?:in|\b))/i.test(text) ? { ...s, seconds: s.seconds * 60 } : s;
}

// ------------------------------------------------------------------ the parts of the line, and their names

/** `warm`: the word that makes its sets warm-ups, which is in neither the list nor the names. */
interface Part { text: string; list: Token[]; names: string[]; warm?: string }

/** "w 40x5", "warm-up 40x5", "40x5 warm-up". A w alone stands right before its numbers. */
const WARM = /(?<![\p{L}\p{N}\-/])(?:w(?=\s*\d)|(?:wu|warm(?:ing|ed)?[\s-]?ups?)(?![\p{L}\p{N}\-/]))/iu;

function namesIn(list: readonly Token[]): string[] {
  const runs: string[][] = [[]];
  for (const t of list) { if (t.is === "word") runs[runs.length - 1]?.push(t.text); else if (t.is !== "in" && t.is !== "x") runs.push([]); }
  return runs.map((run) => {
    let a = 0, b = run.length;
    while (a < b && FILLER.has((run[a] ?? "").toLowerCase())) a++;
    while (b > a && FILLER.has((run[b - 1] ?? "").toLowerCase())) b--;
    return run.slice(a, b).join(" ").replace(/^[-.\s]+|[-.\s]+$/g, "");
  }).filter((n) => /\p{L}/u.test(n));
}

const asIs = (text: string): Part => { const list = tokens(text); return { text, list, names: namesIn(list) }; };
function partOf(text: string): Part {
  const warm = WARM.exec(text);
  return warm ? { ...asIs(text.replace(WARM, " ")), text, warm: warm[0] } : asIs(text);
}
/** Minutes or a distance, and no reps: what goes with a run is not what goes with a squat. */
const isTimed = (p: Part | undefined): boolean => !!p?.list.some((t) => t.is === "number" && t.unit !== undefined && t.unit !== "kg" && t.unit !== "lb");
/** Sets that count and then a warm-up without a comma between them are two parts. "2 warm-up sets" is one. */
function chunksOf(chunk: string): string[] {
  const warm = WARM.exec(chunk), at = warm?.index ?? 0;
  return warm && /\d/.test(chunk.slice(0, at)) && /^\s*(?!sets?\b)\D{0,6}\d/i.test(chunk.slice(at + warm[0].length)) ? [chunk.slice(0, at), chunk.slice(at)] : [chunk];
}
const hasNumber = (p: Part | undefined): boolean => !!p?.list.some((t) => t.is === "number");

/** Cuts the line at commas, and at "and" where another exercise begins ("clean and jerk" stays whole). */
function partsOf(text: string): Part[] {
  const out: Part[] = [];
  for (const chunk of text.split(/\s*[,;\n]\s*|\s+then\s+/i).flatMap(chunksOf)) {
    const bits = chunk.split(/(\s+(?:and|plus|&|\+)\s+)/i);
    let held = bits[0] ?? "";
    for (let i = 1; i < bits.length; i += 2) {
      const next = partOf(bits[i + 1] ?? "");
      if (hasNumber(partOf(held)) && hasNumber(next) && next.names.length) { out.push(partOf(held)); held = next.text; } else held += `${bits[i]}${bits[i + 1] ?? ""}`;
    }
    if (held.trim()) out.push(partOf(held.trim()));
  }
  return out;
}

const NEED: Record<Kind, string> = { weight: "weight and reps", reps: "reps", time: "a time", distance: "distance and time" };
const kindOf = (sets: readonly SetVals[]): Kind => (sets.some((s) => s.weight !== undefined) ? "weight" : sets.some((s) => s.distance !== undefined) ? "distance" : sets.some((s) => s.reps !== undefined) ? "reps" : "time");
const capital = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);

function readItem(names: readonly string[], parts: readonly Part[], own: readonly Exercise[], units: Units): { item: LineItem; rest: string } {
  // The kind the name usually has helps with the numbers; the numbers then decide between two of the same name ("row").
  const whole = names.join(" "), guess = meantBy(own, whole, () => true) ?? (names[0] ? meantBy(own, names[0], () => true) : null);
  const going: Going = { sets: [], waiting: false, weightFirst: false };
  for (const p of parts) setsIn(p.list, going, units, guess?.kind ?? null, p.warm !== undefined);
  if (going.waiting) throw new Unclear(`Say how many reps, like ${going.weight?.weight} ${going.weight?.weightUnit} 3x8.`);
  if (!going.sets.length) throw new Unclear(howMuch(units));
  const text = parts.map((p) => p.text).join(", "), sets = going.sets.map((s) => readClock(s, text));
  if (sets.length > SETS_MAX) throw new Unclear(`Up to ${SETS_MAX} sets of an exercise fit in one line.`);
  const fits = (k: Kind): boolean => sets.every((s) => misfit(k, s) === null && isWhole(k, s));
  let found = meantBy(own, whole, fits), rest = "";
  if (!found && names.length > 1 && names[0]) { found = meantBy(own, names[0], fits); if (found) rest = names.slice(1).join(" "); }
  if (found && !fits(found.kind)) {
    const wrong = sets.map((s) => misfit(found.kind, s)).find((w) => w);
    throw new Unclear(!wrong ? `Add ${NEED[found.kind]} for ${found.name}.` : `For ${found.name} you write down ${NEED[found.kind]}, not ${wrong}. ${wrong === "a weight" ? `Write weighted ${found.name.toLowerCase()} for that.` : "Use another name for that."}`);
  }
  const exercise = found ?? { id: "", name: capital(oneLine(whole, NAME_MAX)), kind: kindOf(sets) };
  return { item: { exercise, isNew: !own.some((e) => e.id === exercise.id), sets }, rest };
}

/** How hard it was is no set of its own: it goes into the note. */
const EFFORT = /@?\s*\b(rpe|rir)\s*[@:=]?\s*(\d{1,2}(?:[.,]5)?)(?![\d.,]*\d)|@\s*(\d{1,2}(?:[.,]5)?)\s*(rpe|rir)\b/gi;
/** "3 x 8,8,6" is three sets with their own reps, "5-5-5" too, and in "60kgx8" the x is not a part of the kg. */
const spread = (text: string): string => text.replace(/(\d\s*(?:kgs?|kilos?|lbs?|kms?|k|mi|m|s|secs?|mins?|reps?))[x×*](?=\s*\d)/gi, "$1 x ")
  .replace(/(?<![\d.,/-])(\d{1,2})\s*[x×*]\s*(\d{1,4}\s*([,/-])\s*\d{1,4}(?:\s*\3\s*\d{1,4})+)(?![\d.:]|\s*(?:[,/-]?\s*\d|[x×*:]|kg|kilo|lb|pound|km|mi|m\b|s\b|sec|h\b))/gi, (all, n, list) => { const each = String(list).split(/[,/-]/); return each.length === Number(n) ? each.map((x) => x.trim()).join(", ") : all; })
  .replace(/(?<![\d.,/-])\d{1,3}(?:-\d{1,3}){2,}(?![\d-])/g, (all) => all.replaceAll("-", ", "));

/** The whole line. `today` is the day it counts from, and the day the workout gets when the text names none. */
export function readLine(raw: string, own: readonly Exercise[], units: Units, today: string): Line {
  const text = raw.slice(0, LINE_MAX).replace(/[^\S\n]+/g, " ").replace(/[\p{Cc}]+/gu, "\n").trim();
  const day = takeDay(text, today);
  if ((day && day.date > today) || /\btomorrow\b/i.test(text)) return { ok: false, help: "That day is still to come. This line is for what you have done." };
  if (!day && noSuchDay(text, today)) return { ok: false, help: `There is no such day. Write one like ${sayDate(3, "December")}.` };
  const effort: string[] = [], done = (day?.rest ?? text).replace(EFFORT, (_all, word, n, n2, word2) => { effort.push(`${String(word ?? word2).toUpperCase()} ${n ?? n2}`); return " "; }).trim();
  // A weight is kept to two decimals, and nobody measures metres in thousandths, so three digits after a comma are thousands: "1,000 lb", "1,500 m".
  const line = spread(SPOKEN.reduce((t, [re, min]) => t.replace(re, min), done)).replace(/(?<![\d.,])([12])[.,](\d{3})(?=\s*(?:kgs?|kilos?|lbs?)\b)|(?<![\d.,])(\d{1,3})[.,](\d{3})(?=\s*m(?:et(?:er|re)s?)?\b)/gi, (_all, a, b, c, d) => `${a ?? c}${b ?? d}`)
    .replace(/(\d),(\d{1,3})(?=\s*(?:kgs?|kilos?|lbs?|kms?|k|mi|miles?|h|hours?|min)\b)/gi, "$1.$2").replace(/(\d),(5|25|75)(?=\s*[x×*]\s*\d)/g, "$1.$2").replace(/((?:@|\bat )\s*\d+),(5|25|75)\b/gi, "$1.$2")
    .replace(/(\d)\/(?=\d)/g, "$1, ")
    // "Weighted dips +10 kg 3x5": weight that was added is written down as it is.
    .replace(/(^|\s)\+(?=[\d.]*\d\s*(?:kgs?|kilos?|lbs?)\b)/gi, "$1");
  if (!/\d/.test(line)) return { ok: false, help: text ? howMuch(units) : `Type what you did, like ${exampleIn(units)}.` };
  if (/\d\s*(?:\/|per )\s*(?:km|mi|k\b)/i.test(line)) return { ok: false, help: `Write the whole time and not the pace, like ${exampleIn(units)}.` };
  const groups: { names: string[]; parts: Part[] }[] = [];
  let before: string[] = [];
  for (const part of partsOf(line)) {
    if (!hasNumber(part)) { before.push(...(part.warm === undefined ? part : asIs(part.text)).names); continue; }
    const last = groups[groups.length - 1];
    let p = part;
    // "Warm-up 10 min" with nothing it could be the warm-up of, or after something else entirely, is an exercise by that name.
    if (p.warm !== undefined && !p.names.length && !before.length && (!last || own.some((e) => nameKey(e.name) === nameKey(p.warm ?? "")) || isTimed(p) !== isTimed(last.parts[0]))) {
      if (/^wu?$/i.test(p.warm) && !own.some((e) => nameKey(e.name) === nameKey(p.warm ?? ""))) return { ok: false, help: `Say what the warm-up was for, like squat w ${units.weight === "lb" ? "95" : "40"}x5.` };
      p = asIs(p.text);
    }
    const names = [...before, ...p.names];
    before = [];
    if (names.length || !last) groups.push({ names, parts: [p] }); else last.parts.push(p);
  }
  // "P90X": a number in a name, and none of how much. Without an exercise the workout would not be kept.
  if (!groups.length) return { ok: false, help: howMuch(units) };
  if (groups.some((g) => !g.names.length)) return { ok: false, help: `Say what it was, like ${exampleIn(units)}.` };
  try {
    const items: LineItem[] = [], notes = [...before];
    for (const g of groups) { const { item, rest } = readItem(g.names, g.parts, own, units); items.push(item); if (rest) notes.push(rest); }
    return { ok: true, date: day?.date ?? today, items, note: capital([...notes, ...effort].join(", ")) };
  } catch (e) {
    if (e instanceof Unclear) return { ok: false, help: e.message };
    throw e;
  }
}
