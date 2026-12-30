// The `{{templates}}` inside a recipe's steps, said in words: `{{url}}` is "[Page address]", `{{steps.0.output.text}}` is
// "[Result of step 1: Collect activity]". The words are only how a field shows its text: what is kept is always the
// template, exactly as it was written. `editShown` carries an edit of the shown text over to the kept one, so a field can be
// typed in like any other. Also here: the refs a step makes to other steps, and rewriting them when steps move.
//
// Pure: no DOM, nothing stored.
import type { RecipeInput } from "./core";
import { keyLabel } from "./readable";

/** The same shape `render` (core.ts) fills in. */
const TEMPLATE = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g;
/** Stands where the number of a step was, once that step is gone. A run finds nothing there, as it would have before. */
export const GONE = "removed";

const DATE_WORDS: Readonly<Record<string, string>> = {
  today: "Today’s date", yesterday: "Yesterday’s date", weekday: "Day of the week", now: "Date and time now", time: "Time now",
  nowMs: "Time now, as a number", weekAgoMs: "A week ago, as a number",
  date: "Today’s date in words", tomorrowDate: "Tomorrow’s date in words",
  tomorrow: "Tomorrow’s date", weekAgo: "The date a week ago", weekAhead: "The date six days from now", monthAgo: "The date a month ago", monthAgoMs: "A month ago, as a number",
  dayStartMs: "Start of today, as a number", dayEndMs: "End of today, as a number", weekEndMs: "End of this week, as a number",
};
/** Dates added later: an input that is called like one of them is what a run fills in (`templateVars`, core.ts). */
const LATER_DATES: ReadonlySet<string> = new Set(["date", "tomorrowDate", "tomorrow", "weekAgo", "weekAhead", "monthAgo", "monthAgoMs", "dayStartMs", "dayEndMs", "weekEndMs", "time"]);
/** What a step that goes through a list has for each thing in it (stepEach.ts). */
const itemWords = (head: string, rest: readonly string[]): string | undefined =>
  head === "itemNumber" ? "Its number in the list" : head !== "item" ? undefined : rest.length ? `${rest.map((k, i) => (i ? valueWords(k).toLowerCase() : valueWords(k))).join(", ")} of each one` : "Each one in the list";
/** The dates a field offers, the most useful first. */
export const DATES = ["today", "yesterday", "weekday", "now"] as const;

export interface WordsFor {
  inputs: readonly Pick<RecipeInput, "name" | "label">[];
  /** What each step is called, in order. */
  steps: readonly string[];
}

const clip = (s: string, n = 48) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const inputWords = (i: Pick<RecipeInput, "name" | "label">) => clip((i.label || keyLabel(i.name)).replace(/[[\]\s]+/g, " ").trim() || i.name);

/** A value's name in words: "tabId" → "Tab ID". A field and the result it can take say the same thing the same way. */
export const valueWords = (key: string): string => (/^(?:url|href)$/i.test(key) ? "Web address" : keyLabel(key));

/** A template's path in words: `url` → "Page address". */
export function pathWords(path: string, w: WordsFor): string {
  const [head = "", ...rest] = path.split(".");
  // The order `render` looks them up in: steps, then dates, then the recipe's own inputs.
  if (head === "steps") {
    const [at = "", what = "", ...inside] = rest;
    const from = at === GONE ? "a step that was removed" : /^\d+$/.test(at) ? `step ${Number(at) + 1}${w.steps[Number(at)] ? `: ${clip(w.steps[Number(at)] ?? "")}` : ""}` : "an earlier step";
    if (what !== "output") return `${what === "error" ? "Problem" : "Result"} of ${from}`;
    if (inside.length === 0) return `Everything from ${from}`;
    // What the person answered (question.ts): "Answer to step 2: Which notebook?", and of a thing they picked, "ID of the answer to step 2: …".
    if (inside[0] === "answer" && inside.length === 1) return `Answer to ${from}`;
    if (inside[0] === "yes" && inside.length === 1) return `Yes or no to ${from}`;
    if (inside[0] === "picked") return inside.length === 1 ? `Everything about the answer to ${from}` : `${inside.slice(1).map((k, i) => (i ? valueWords(k).toLowerCase() : valueWords(k))).join(", ")} of the answer to ${from}`;
    if (inside.join(".") === "text") return `Result of ${from}`;
    return `${inside.map((k, i) => (/^\d+$/.test(k) ? `number ${Number(k) + 1}` : i ? valueWords(k).toLowerCase() : valueWords(k))).join(", ")} from ${from}`;
  }
  const name = head === "inputs" ? rest[0] ?? "" : head;
  const input = w.inputs.find((i) => i.name === name);
  const each = input ? undefined : itemWords(head, rest);
  if (each) return each;
  if (!rest.length && Object.hasOwn(DATE_WORDS, head) && !(input && LATER_DATES.has(head))) return DATE_WORDS[head] ?? head;
  return input ? inputWords(input) : `Not in this recipe: ${name}`;
}

/** A piece of a kept text: words as typed, or a template with what it is called. */
export type Piece = { text: string } | { raw: string; path: string; shown: string };

export function piecesOf(kept: string, w: WordsFor): Piece[] {
  const out: Piece[] = [];
  let at = 0;
  for (const m of kept.matchAll(TEMPLATE)) {
    if (m.index > at) out.push({ text: kept.slice(at, m.index) });
    out.push({ raw: m[0], path: m[1] ?? "", shown: `[${pathWords(m[1] ?? "", w)}]` });
    at = m.index + m[0].length;
  }
  if (at < kept.length) out.push({ text: kept.slice(at) });
  return out;
}

const lengthOf = (p: Piece) => ("text" in p ? p.text : p.shown).length;
export const shownOf = (pieces: readonly Piece[]): string => pieces.map((p) => ("text" in p ? p.text : p.shown)).join("");

/** The template around or beside a place in the shown text, for a caret that steps over it as over one letter. */
export function pieceAt(pieces: readonly Piece[], at: number, side: "in" | "before" | "after"): { start: number; end: number } | null {
  let start = 0;
  for (const p of pieces) {
    const end = start + lengthOf(p);
    if ("raw" in p && (side === "in" ? at > start && at < end : side === "before" ? at === end : at === start)) return { start, end };
    start = end;
  }
  return null;
}

/** The kept text for a stretch of the shown one; a template it cuts into goes along whole. */
export function keptSlice(pieces: readonly Piece[], from: number, to: number): string {
  let out = "", start = 0;
  for (const p of pieces) {
    const end = start + lengthOf(p);
    if (start < to && end > from) out += "text" in p ? p.text.slice(Math.max(0, from - start), to - start) : p.raw;
    start = end;
  }
  return out;
}

/**
 * Which stretch of `old` became which of `next`. `was`: what was selected before the edit, which says it outright. Without
 * it, `caret` (after the edit) tells apart edits that would look the same.
 */
function changed(old: string, next: string, caret: number | null, was?: { start: number; end: number }): { start: number; end: number; tail: number } {
  if (was && was.start < was.end && next.length >= was.start + old.length - was.end && next.startsWith(old.slice(0, was.start)) && next.endsWith(old.slice(was.end))) return { ...was, tail: old.length - was.end };
  const most = Math.min(old.length, next.length);
  let head = 0, tail = 0;
  while (head < most && old[head] === next[head]) head++;
  while (tail < most && old[old.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
  // Both ends can claim the same letters ("aa" from "a"). The caret says which: it is where the edit ended. It is not taken
  // at its word beyond that, because a word put right behind the caret (spelling, dictation) leaves it elsewhere.
  if (head + tail > most) tail = Math.min(tail, Math.max(most - head, caret === null ? tail : next.length - caret));
  const start = Math.min(head, most - tail);
  return { start, end: old.length - tail, tail };
}

/**
 * The person changed the shown text to `next`: what is kept now, and where the caret goes in its shown form. A template that
 * was cut into goes as a whole; typing in the middle of one lands after it. `as`: the inserted words stand for this template.
 */
export function editShown(pieces: readonly Piece[], next: string, w: WordsFor, o: { caret: number | null; was?: { start: number; end: number }; as?: string }): { kept: string; caret: number } {
  const { start, end, tail } = changed(shownOf(pieces), next, o.caret, o.was);
  const added = o.as ?? next.slice(start, next.length - tail);
  let before = "", after = "", at = 0;
  for (const p of pieces) {
    const a = at, b = at + lengthOf(p);
    at = b;
    if ("text" in p) {
      before += p.text.slice(0, Math.max(0, start - a));
      after += p.text.slice(Math.max(0, end - a));
    } else if (start < end && start < b && end > a) continue;
    else if (b <= start || (a < start && start < b)) before += p.raw;
    else after += p.raw;
  }
  const kept = before + added + after;
  return { kept, caret: Math.min(shownOf(piecesOf(before + added, w)).length, shownOf(piecesOf(kept, w)).length) };
}

// ---------------------------------------------------------------- refs between steps

/** Every template path in the strings of a value. */
export function pathsIn(v: unknown): string[] {
  if (typeof v === "string") return [...v.matchAll(TEMPLATE)].map((m) => m[1] ?? "");
  if (Array.isArray(v)) return v.flatMap(pathsIn);
  if (typeof v === "object" && v !== null) return Object.values(v).flatMap(pathsIn);
  return [];
}

/** `text` with every `{{steps.N…}}` in it pointing where that step is now. Everything else stays as it is written. */
export function rewriteSteps(text: string, to: (step: number) => number | undefined): string {
  return text.replace(/(\{\{\s*steps\.)(\d+)(?=[.\s}])([a-zA-Z0-9_.]*\s*\}\})/g, (all, head: string, n: string, tail: string) => {
    const now = to(Number(n));
    return now === Number(n) ? all : `${head}${now ?? GONE}${tail}`;
  });
}

/** What is wrong with a template used in step `at` (0-based; the count of steps for the agent's own text), in words, or null. */
export function pathProblem(path: string, at: number, w: WordsFor): string | null {
  const [head = "", ...rest] = path.split(".");
  if (head === "steps") {
    if (rest[0] === GONE) return "uses the result of a step that was removed";
    if (!/^\d+$/.test(rest[0] ?? "")) return null;
    const n = Number(rest[0]);
    if (n >= w.steps.length) return `uses the result of step ${n + 1}, which is not in this recipe`;
    if (n === at) return "uses its own result, which is not there yet when it runs";
    return n > at ? `uses the result of step ${n + 1}, which runs after it` : null;
  }
  if (head === "inputs" ? !rest[0] : Object.hasOwn(DATE_WORDS, head)) return null;
  const name = head === "inputs" ? rest[0] ?? "" : head;
  return itemWords(head, rest) || w.inputs.some((i) => i.name === name) ? null : `uses “${name}”, which is not one of this recipe’s inputs`;
}
