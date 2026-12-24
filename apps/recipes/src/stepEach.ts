// Two things a recipe's step may say about itself, so that a recipe needs no AI model to work through a list (core.ts keeps
// them with the step, worker.ts runs them):
//
//   each   "{{steps.0.output.files}}": the step runs once for each thing in a list a step before it found, with that thing in
//          its input as {{item}}, {{item.name}} … and {{itemNumber}} (from 1). At most 50 in a run (runEach.ts).
//   when   the step runs only if a value fits: there is some, there is none, more than or fewer than a number, it contains
//          some words, does not contain them, or is them. When it doesn't, the step is left out quietly: there was nothing to
//          do, which is not a failure and not "partly done". With `otherwise: "stop"` the run ends there, as done.
//          Plain data and never an expression, so nothing here runs what somebody wrote.
//
//   is                 fits when the value is                                                    compared with (`than`)
//   some, none         something: not blank, not 0, not no, not an empty list; `none` the rest   nothing
//   above, below       more, less: a number, or how many things a list has                      a number, or a text (*)
//   contains, lacks    in it, not in it (compare.ts)                                             words
//   equals             it and nothing else (compare.ts)                                          words
//
//   (*) As a text it may use a template ("{{limit}}"), and what is looked at may then be written as people write it: "$1,299.50".
//
// Whatever can't be told does not fit: no words or no number to compare with, or a long result that was given only in part and
// has not got the words in the part there is.
//
// Pure: values and words only. Nothing here is imported from core.ts at run time (core.ts imports this).
import type { RecipeInput, RecipeStep, SideEffect } from "./core";
import { type WhenIs, WHEN_WORDS, subjectWords, thanWords, whenInWords, whenSubject } from "@mini/sdk/runs";
import { hasWords, numberIn, plainWords, sameAs } from "./compare";
import { keyLabel } from "./readable";

/** The most things one step goes through in a run. The rest are left out, and the run says how many. */
export const MAX_EACH = 50;

export type { WhenIs };
export { WHEN_WORDS };
export interface StepWhen {
  value: string; is: WhenIs; than?: number | string;
  /** It does not fit: the run ends here, as done. Absent: only this step is left out. */
  otherwise?: "stop";
}
/** Does it compare with a number? With words? */
export const withNumber = (is: WhenIs): is is "above" | "below" => is === "above" || is === "below";
export const withWords = (is: WhenIs): is is "contains" | "lacks" | "equals" => is === "contains" || is === "lacks" || is === "equals";
/** All the texts of a condition that may use what a step before it gave. */
export const whenAsks = (w: StepWhen | undefined): unknown[] => (w ? [w.value, w.than] : []);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

const WHOLE = /^\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}$/;
const ANY = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g;
const ANY_IN = /\{\{\s*[a-zA-Z0-9_.]+\s*\}\}/;
/** The path in a text that is one template and nothing else, or undefined. */
export const wholePath = (text: string): string | undefined => WHOLE.exec(text)?.[1];
/** The step (0-based) a template path reads, or undefined. */
export const stepOfPath = (path: string): number | undefined => { const m = /^steps\.(\d{1,2})(?:\.|$)/.exec(path); return m ? Number(m[1]) : undefined; };

/** The first of `steps` (as a 1-based number) that a value's templates read, or undefined. `{{steps}}` alone reads all of them. */
export function needOf(v: unknown, steps: ReadonlySet<number>): number | undefined {
  if (!steps.size) return undefined;
  if (typeof v === "string") {
    for (const m of v.matchAll(ANY)) {
      const n = m[1] === "steps" ? Math.min(...steps) : stepOfPath(m[1] ?? "");
      if (n !== undefined && steps.has(n)) return n + 1;
    }
    return undefined;
  }
  for (const x of Array.isArray(v) ? v : isRecord(v) ? Object.values(v) : []) { const n = needOf(x, steps); if (n !== undefined) return n; }
  return undefined;
}

// ---------------------------------------------------------------- checking what was saved

const LIST_PATH = /^steps\.\d{1,2}\.output(?:\.[a-zA-Z0-9_]+)*$/;

/** A step's `each`, checked, or a plain reason it can't be used. `at`: the step's index. */
function cleanEach(raw: unknown, at: number): string {
  const n = `Step ${at + 1}`;
  const path = typeof raw === "string" && raw.length <= 200 ? wholePath(raw.trim()) : undefined;
  if (!path || !LIST_PATH.test(path)) throw new Error(`${n} goes through a list, so say which: one list a step before it found, like {{steps.0.output.files}}.`);
  const from = stepOfPath(path) ?? 0;
  if (from >= at) throw new Error(`${n} goes through a list from step ${from + 1}, which runs after it. Pick a step before it.`);
  return `{{${path}}}`;
}

const MAX_THAN = 500;
function cleanWhen(raw: unknown, at: number): StepWhen {
  const n = `Step ${at + 1}`;
  if (!isRecord(raw) || typeof raw.value !== "string" || !raw.value.trim()) throw new Error(`${n} runs only if something fits, so say what to look at, like {{steps.0.output.count}}.`);
  if (raw.value.length > 500) throw new Error(`${n}: what it looks at is longer than 500 characters.`);
  const is = (Object.keys(WHEN_WORDS) as WhenIs[]).find((k) => k === raw.is);
  if (!is) throw new Error(`${n} runs only if something fits: say some, none, above, below, contains, lacks or equals.`);
  const { otherwise } = raw;
  if (otherwise !== undefined && otherwise !== null && otherwise !== "stop" && otherwise !== "skip") throw new Error(`${n}: when it doesn’t fit, the step is left out (otherwise: skip) or the run ends there (otherwise: stop).`);
  const ends = otherwise === "stop" ? { otherwise: "stop" as const } : {};
  const value = raw.value.trim();
  let than: number | string | undefined;
  if (withNumber(is)) {
    than = typeof raw.than === "string" ? raw.than.trim() : (raw.than as number);
    if (typeof than === "string" ? !ANY_IN.test(than) && numberIn(than) === undefined : typeof than !== "number" || !Number.isFinite(than)) throw new Error(`${n} runs only ${is} a number, so say which number.`);
  } else if (withWords(is)) {
    than = typeof raw.than === "number" || typeof raw.than === "boolean" ? String(raw.than) : typeof raw.than === "string" ? raw.than : "";
    if (!than.trim()) throw new Error(`${n} runs only if something ${WHEN_WORDS[is]} some words, so say which.`);
  }
  if (typeof than === "string" && than.length > MAX_THAN) throw new Error(`${n}: what it compares with is longer than ${MAX_THAN} characters.`);
  for (const m of `${value} ${typeof than === "string" ? than : ""}`.matchAll(ANY)) {
    const from = stepOfPath(m[1] ?? "");
    if (from !== undefined && from >= at) throw new Error(`${n} looks at step ${from + 1}, which runs after it. Pick a step before it.`);
  }
  if (typeof than !== "string" && !ends.otherwise) return { value, is, ...(than !== undefined ? { than } : {}) };
  // A sentence is about one thing: a note writes it so, and reads it back.
  const path = wholePath(value);
  if (!path) throw new Error(`${n} looks at one thing, like {{steps.0.output.text}} or {{url}}.`);
  if (/\{\{\s*steps\.removed\b/.test(`${value} ${than ?? ""}`)) throw new Error(`${n} looks at a step that was removed. Pick another.`);
  return { value: `{{${path}}}`, is, ...(than !== undefined ? { than } : {}), ...ends };
}

/** The step's `each` and `when`, checked, to keep with it. Nothing for a step that has neither. */
export function stepExtras(s: Record<string, unknown>, at: number, bot: boolean): Pick<RecipeStep, "each" | "when"> {
  const has = (v: unknown) => v !== undefined && v !== null && v !== "";
  if (bot && has(s.each)) throw new Error(`Step ${at + 1} starts a Bot, which happens once a run, so it can’t go through a list.`);
  return { ...(has(s.each) ? { each: cleanEach(s.each, at) } : {}), ...(has(s.when) ? { when: cleanWhen(s.when, at) } : {}) };
}

/** Why a step that sends something out many times may not run unasked, or null. `side` missing: nothing vouches for it, so it counts as one that sends. */
export const eachAsks = (step: Pick<RecipeStep, "each" | "ask">, side: SideEffect | "unknown" | undefined): boolean =>
  !!step.each && !step.ask && side !== "none" && side !== "local" && side !== "destructive";
export const EACH_ASKS = "it would send something outside Mini once for each thing in a list, so it has to ask you first";

/** Refuses a recipe that would send things out once for each item without asking. Steps the host doesn't list are checked again when they run. */
export function checkEachAsks(steps: readonly RecipeStep[], side: (action: string) => SideEffect | undefined): void {
  steps.forEach((s, i) => {
    if (side(s.action) && eachAsks(s, side(s.action))) throw new Error(`Step ${i + 1} would send something outside Mini once for each thing in a list. Turn on “Ask me first, every run” for it.`);
  });
}

// ---------------------------------------------------------------- does it fit

/** A value as a number: a list counts its things. */
function amount(v: unknown): number | undefined {
  if (Array.isArray(v)) return v.length;
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v !== "string" || !v.trim()) return undefined;
  const n = Number(v.trim());
  return Number.isFinite(n) ? n : undefined;
}

/** Is there something: a list with things in it, text that is not blank, a number other than 0. */
function some(v: unknown): boolean {
  if (v === undefined || v === null || v === false) return false;
  if (typeof v === "string") return v.trim() !== "";
  if (typeof v === "number") return v !== 0 && !Number.isNaN(v);
  if (Array.isArray(v)) return v.length > 0;
  return typeof v !== "object" || Object.keys(v).length > 0;
}

/** What is looked at, as a number. Compared with a text, it may be written as people write one. */
const asNumber = (w: StepWhen, value: unknown): number | undefined => amount(value) ?? (typeof w.than === "string" && typeof value === "string" ? numberIn(value) : undefined);

/**
 * Does it fit? `than`: the words or the number to compare with, with its templates filled in. `part`: only part of the value
 * was given, so what is not in it may still be in the rest.
 */
export function whenFits(w: StepWhen, value: unknown, than: number | string | undefined = w.than, part = false): boolean {
  if (w.is === "some") return some(value);
  if (w.is === "none") return !some(value);
  if (withNumber(w.is)) {
    const n = asNumber(w, value), limit = typeof than === "string" ? numberIn(than) : than;
    return n !== undefined && limit !== undefined && (w.is === "above" ? n > limit : n < limit);
  }
  const words = plainWords(String(than ?? ""));
  if (!words) return false;
  if (w.is === "equals") return sameAs(value, words);
  return hasWords(value, words) ? w.is === "contains" : w.is === "lacks" && !part;
}

// ---------------------------------------------------------------- in words

const ODD: Readonly<Record<string, string>> = { todos: "to-do", people: "person", children: "child" };
/** "files" → "file", "entries" → "entry", "openTabs" → "open tab". */
function oneOf(name: string): string {
  const words = keyLabel(name).toLowerCase();
  const odd = ODD[words.replace(/\s/g, "")];
  if (odd) return odd;
  if (/ies$/.test(words)) return `${words.slice(0, -3)}y`;
  if (/(?:ch|sh|x|ss)es$/.test(words)) return words.slice(0, -2);
  return /[^s]s$/.test(words) ? words.slice(0, -1) : words;
}
/** What the things in a list are called, by the last word of its path: "file". */
export function eachThing(each: string): string {
  const last = (wholePath(each) ?? "").split(".").slice(3).pop();
  return !last || /^\d+$/.test(last) ? "thing" : oneOf(last);
}
/** "for each file", as part of a step's line. */
export const eachWords = (each: string): string => `for each ${eachThing(each)}`;
/** "for each file step 1 finds, up to 50", where there is room to say it whole. */
export const eachLong = (each: string): string => `for each ${eachThing(each)} step ${(stepOfPath(wholePath(each) ?? "") ?? 0) + 1} finds, up to ${MAX_EACH}`;

type Named = readonly Pick<RecipeInput, "name" | "label">[];
/** "only if step 1 found something": one wording for the editor, a recipe's steps, a preview and a note (`@mini/sdk/runs`). */
export const whenWords: (w: StepWhen, inputs?: Named, at?: number) => string = whenInWords;

<<<<<<< HEAD
/** What was there instead, for a step that was left out (or, where it fits, why it runs): "step 1 found nothing". `than`, `part`: as `whenFits`. */
export function whenFound(w: StepWhen, value: unknown, inputs: Named = [], than: number | string | undefined = w.than, part = false): string {
  const l = whenSubject(w.value, inputs), subject = subjectWords(l);
  if (withWords(w.is)) {
    const called = thanWords(w, inputs);
    if (!plainWords(String(than ?? ""))) return `${called.replace(/^what is in /, "")} is empty, so there was nothing to compare ${subject} with`;
    if (w.is === "equals") return `${subject} is ${sameAs(value, plainWords(String(than))) ? "" : "not "}${called}`;
    const has = hasWords(value, plainWords(String(than)));
    return !has && part ? `only part of ${subject} was given, and ${called} is not in that part` : `${subject} ${has ? "contains" : "does not contain"} ${called}`;
  }
  const n = withNumber(w.is) ? asNumber(w, value) : undefined;
  if (typeof than === "string" && withNumber(w.is) && numberIn(than) === undefined) return `${thanWords(w, inputs).replace(/^what is in /, "")} is not a number`;
  if (withNumber(w.is) && n === undefined && some(value)) return `${subject} is not a number`;
  if ("name" in l) return `${subject} is ${n !== undefined ? n : some(value) ? "filled in" : "empty"}`;
  if (l.named && n !== undefined) return `${subject} is ${n}`;
=======
/** The step (0-based) whose yes or no this looks at (a question to the person, question.ts), or undefined. */
const yesOf = (value: string): number | undefined => { const m = /^steps\.(\d{1,2})\.output\.yes$/.exec(wholePath(value) ?? ""); return m ? Number(m[1]) : undefined; };
/** Does a condition look at one thing a step says ("changed", a note), rather than at what it found: a list, a count, a text? */
function saysSo(value: string): boolean {
  const field = (wholePath(value) ?? "").split(".").slice(3).pop();
  return field !== undefined && !/^(?:text|markdown|content|body|count|total|size|\d+)$/i.test(field) && !/s$/.test(field);
}

/** "only if step 1 found something", as part of a step's line. With `at` (the step's index), one about the step just before is "only if there are any". */
export function whenWords(w: StepWhen, inputs: Named = [], at?: number): string {
  const yes = yesOf(w.value);
  if (yes !== undefined && (w.is === "some" || w.is === "none")) return `only if you answered ${w.is === "some" ? "yes" : "no"} to step ${yes + 1}`;
  const l = looksAt(w.value, inputs);
  const than = String(w.than ?? 0);
  if ("name" in l) {
    const n = `“${l.name}”`;
    return `only if ${n} is ${w.is === "some" ? "filled in" : w.is === "none" ? "empty" : `${w.is} ${than}`}`;
  }
  if (w.is === "some" || w.is === "none") { if (saysSo(w.value)) return `only if step ${l.step + 1} ${w.is === "some" ? "says so" : "does not say so"}`; }
  if (at !== undefined && l.step === at - 1) return `only if there are ${w.is === "some" ? "any" : w.is === "none" ? "none" : `${w.is === "above" ? "more" : "fewer"} than ${than}`}`;
  return `only if step ${l.step + 1} found ${w.is === "some" ? "something" : w.is === "none" ? "nothing" : `${w.is === "above" ? "more" : "fewer"} than ${than}`}`;
}

/** What was there instead, for a step that was left out (or, `fits`, why it runs): "step 1 found nothing". */
export function whenFound(w: StepWhen, value: unknown, inputs: Named = []): string {
  const yes = yesOf(w.value);
  if (yes !== undefined && typeof value === "boolean") return `you answered ${value ? "yes" : "no"} to step ${yes + 1}`;
  const l = looksAt(w.value, inputs);
  const n = w.is === "above" || w.is === "below" ? amount(value) : undefined;
  if ("name" in l) return `“${l.name}” is ${n !== undefined ? n : some(value) ? "filled in" : "empty"}`;
  if (n === undefined && saysSo(w.value)) return `step ${l.step + 1} ${some(value) ? "says so" : "had nothing to say"}`;
>>>>>>> origin/main
  return `step ${l.step + 1} found ${n ? n : some(value) ? "something" : "nothing"}`;
}
/** Why a step was left out quietly after one it needs was. */
export const notNeeded = (n: number): string => `step ${n} was not needed`;
/** Why a step did not run: what it goes through or looks at comes from a step that did not run. */
export const needsRun = (n: number): string => `it needs what step ${n} gives, and that step did not run`;
export const NOTHING_TO_DO = "Nothing to do";

const START = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** A step's own line about both, for a preview of a recipe: "For each file, only if there are any". "" for neither. */
export const extrasLine = (s: Pick<RecipeStep, "each" | "when">, inputs: Named, at: number): string =>
  START([...(s.each ? [eachWords(s.each)] : []), ...(s.when ? [whenWords(s.when, inputs, at)] : [])].join(", "));

// ---------------------------------------------------------------- the lists a step can go through (the editor's choices)

/** Lists of Mini's own reading actions whose manifest doesn't say what they answer. */
const KNOWN: Readonly<Record<string, string>> = {
  "files.list.v1": "entries", "files.search.v1": "results", "files.trash.list.v1": "items", "files.checkpoint.list.v1": "checkpoints", "files.bookmark.list.v1": "bookmarks",
};
const props = (schema: unknown): [string, unknown][] => (isRecord(schema) && isRecord(schema.properties) ? Object.entries(schema.properties) : []);

export interface FoundList { value: string; step: number; thing: string; key: string }
/** The lists the steps before `at` find, going by what their actions say they answer. */
export function listsBefore(steps: readonly { action: string; each?: string }[], at: number, output: (action: string) => unknown): FoundList[] {
  return steps.slice(0, at).flatMap((s, i) => {
    const keys = s.each ? ["items"] : KNOWN[s.action] ? [KNOWN[s.action] as string] : props(output(s.action)).flatMap(([k, v]) => (isRecord(v) && v.type === "array" ? [k] : []));
    return keys.map((key) => { const value = `{{steps.${i}.output.${key}}}`; return { value, step: i, key, thing: eachThing(value) }; });
  });
}
/** What tells whether a step found something: its first list, else its count, else its text. */
export function findsBefore(steps: readonly { action: string; each?: string }[], at: number, output: (action: string) => unknown): { value: string; step: number }[] {
  const lists = listsBefore(steps, at, output);
  return steps.slice(0, at).flatMap((s, i) => {
    const list = lists.find((l) => l.step === i);
    if (list) return [{ value: list.value, step: i }];
    const keys = props(output(s.action)).map(([k]) => k);
    const key = ["count", "total", "text", "markdown", "content"].find((k) => keys.includes(k));
    return key ? [{ value: `{{steps.${i}.output.${key}}}`, step: i }] : [];
  });
}
