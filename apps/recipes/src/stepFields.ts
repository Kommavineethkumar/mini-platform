// A step's data as plain fields, made from its action's own input schema (the host's list). The fields are only a way to look
// at the step's kept text (JSON) and change one value in it: what they can't show stays in that text and is named, and a
// value nobody touches is never written again.
//
// Pure: no DOM, nothing stored.
import type { RecipeInput } from "./core";
import { keyLabel } from "./readable";
import { isMoment, thingsOf } from "./stepChoices";
import { type FoundList, stepOfPath, wholePath } from "./stepEach";
import { DATES, type WordsFor, pathProblem, pathWords, pathsIn, valueWords } from "./stepWords";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * `date`: a day, as 2026-12-24. `moment`: a time as a number nobody would type, chosen in words ("A week ago"). `found`: a list a
 * step before it finds, chosen by what is in it. `other`: something a plain field can't hold (an object, a list of objects); it is
 * changed in the step's text.
 */
export type FieldKind = "text" | "long" | "number" | "yesno" | "choice" | "date" | "list" | "moment" | "found" | "other";
export interface StepField {
  key: string;
  label: string;
  hint?: string;
  kind: FieldKind;
  required: boolean;
  options?: { value: string | number; label: string }[];
  whole?: boolean;
  min?: number;
  max?: number;
  /** Mini or the agent fills it in by itself: it is not spoken of. */
  inner?: true;
  /** What the action takes when it is left out. */
  usual?: string;
}

const LONG_KEYS = /^(?:.*(?:text|body|content|contents|markdown|html|message|prompt|instructions|description|notes|comment|code|script))$/i;
/** Fields that Mini or the agent fills in by itself. They stay in the step's text and are not offered. */
const OWN_KEYS: ReadonlySet<string> = new Set(["runId", "kinFrom", "kinPage", "expectedWorkspace", "expectedRevision", "trackRecent", "byteBudget"]);
const LEAVE_OUT = /\bleave it out\b(?!,? and)|\bfilled in by mini\b/i;

const plain = (s: string) => s.replace(/\s+/g, " ").trim();
/** An action's id, or a template. A description written for an agent names them; they say nothing to a person. */
const FOR_AGENTS = /\b[a-z][\w-]*(?:\.[\w-]+)+\.v\d+\b|\{\{/;
/** The first sentences of a description that fit under a field. */
function hintOf(description: unknown): string | undefined {
  if (typeof description !== "string") return undefined;
  const whole = plain(description);
  const all = FOR_AGENTS.test(whole) ? (whole.match(/.*?(?:[.!?](?=\s|$)|$)\s*/g) ?? []).filter((s) => !FOR_AGENTS.test(s)).join("").trim() : whole;
  if (all.length <= 140) return all || undefined;
  let out = "";
  for (const s of all.match(/.*?[.!?](?=\s|$)\s*/g) ?? []) { if ((out + s).trim().length > 140) break; out += s; }
  return out.trim() || `${all.slice(0, 130).replace(/\s+\S*$/, "")}…`;
}
/** A choice as the person reads it: "ask_first" → "Ask first"; what isn't a word stays as it is. */
const choiceLabel = (v: string | number) => (typeof v === "string" && /^[a-z][a-zA-Z0-9]*(?:[-_ ][a-zA-Z0-9]+)*$/.test(v) ? keyLabel(v) : String(v));

/** The fields of an action, or null when its schema is not known (it is not installed). Required ones first. */
export function fieldsOf(schema: unknown): StepField[] | null {
  if (!isRecord(schema)) return null;
  const props = isRecord(schema.properties) ? schema.properties : {};
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  const out: StepField[] = [];
  for (const [key, raw] of Object.entries(props)) {
    if (key === "__proto__") continue;
    const p = isRecord(raw) ? raw : {};
    const type = Array.isArray(p.type) ? p.type.filter((t) => t !== "null") : [p.type];
    const only = type.length === 1 ? type[0] : undefined;
    const label = typeof p.title === "string" && plain(p.title) ? plain(p.title) : valueWords(key);
    const hint = hintOf(p.description);
    const f: StepField = { key, label, kind: "other", required: required.has(key), ...(hint && hint !== label ? { hint } : {}) };
    const values = Array.isArray(p.enum) ? p.enum.filter((v) => v !== null) : undefined;
    if (values?.length && values.every((v): v is string | number => typeof v === "string" || typeof v === "number")) {
      f.kind = "choice";
      f.options = values.map((value) => ({ value, label: choiceLabel(value) }));
    } else if (!values && !p.oneOf && !p.anyOf && !p.allOf && p.const === undefined) {
      if (only === "string" && p.format === "date") f.kind = "date";
      else if (only === "string") f.kind = (typeof p.maxLength === "number" && p.maxLength > 200 && !/(?:id|url|path|name|title)$/i.test(key)) || LONG_KEYS.test(key) || p.format === "textarea" ? "long" : "text";
      else if (only === "boolean") f.kind = "yesno";
      else if (only === "number" || only === "integer") {
        f.kind = "number";
        if (only === "integer") f.whole = true;
        if (typeof p.minimum === "number") f.min = p.minimum;
        if (typeof p.maximum === "number") f.max = p.maximum;
        if (isMoment(p)) { f.kind = "moment"; if (f.hint) f.hint = f.hint.replace(/,? in milliseconds(?: since 1 January 1970)?|,? \(?(?:unix )?ms(?: time)?\)?/gi, ""); }
      } else if (only === "array" && isRecord(p.items) && p.items.type === "string" && !p.items.enum) f.kind = "list";
      else if (required.has(key) && (only === "array" || (only === undefined && key === "items"))) { f.kind = "found"; delete f.hint; }
    }
    if (typeof p.default === "string" || typeof p.default === "number") f.usual = f.kind === "choice" ? choiceLabel(p.default) : String(p.default);
    else if (typeof p.default === "boolean") f.usual = p.default ? "Yes" : "No";
    if (!f.required && (OWN_KEYS.has(key) || (typeof p.description === "string" && LEAVE_OUT.test(p.description)))) { f.kind = "other"; f.inner = true; }
    out.push(f);
  }
  return [...out.filter((f) => f.required), ...out.filter((f) => !f.required)];
}

// ---------------------------------------------------------------- the step's text

/** The step's text read as what it sends, or null when it can't be. An empty text sends nothing. */
export function readInput(text: string): Record<string, unknown> | null {
  if (!text.trim()) return {};
  try { const v: unknown = JSON.parse(text); return isRecord(v) ? v : null; } catch { return null; }
}

/** The step's text with one value changed, in its place among the others. `undefined` takes it out. */
export function withValue(input: Record<string, unknown>, key: string, value: unknown): string {
  const next = Object.hasOwn(input, key) || value === undefined
    ? Object.fromEntries(Object.entries(input).flatMap(([k, v]) => (k !== key ? [[k, v]] : value === undefined ? [] : [[k, value]])))
    : { ...input, [key]: value };
  return JSON.stringify(next, null, 2);
}

/** What a number field holds, from what is typed: a number when it reads as one, else the words, so they are not lost. */
export function numberOf(typed: string): number | string | undefined {
  const s = typed.trim();
  if (!s) return undefined;
  return /^[-+]?(?:\d+\.?\d*|\.\d+)$/.test(s) && Number.isFinite(Number(s)) ? Number(s) : typed;
}

/** Can this field show the value as it is, without changing it? */
export function fits(f: StepField, v: unknown): boolean {
  if (v === undefined) return f.kind !== "other";
  switch (f.kind) {
    case "text": case "long": case "date": return typeof v === "string";
    case "found": return typeof v === "string" && wholePath(v) !== undefined;
    case "number": case "moment": return typeof v === "number" || typeof v === "string";
    case "yesno": return typeof v === "boolean" || typeof v === "string";
    case "choice": return typeof v === "string" || typeof v === "number";
    case "list": return typeof v === "string" || (Array.isArray(v) && v.every((x) => typeof x === "string"));
    default: return false;
  }
}

/** What the step sends that its fields don't show, by name. */
export const unshown = (fields: readonly StepField[], input: Record<string, unknown>): string[] =>
  Object.entries(input).filter(([k, v]) => { const f = fields.find((x) => x.key === k); return !f || !fits(f, v); }).map(([k]) => fields.find((x) => x.key === k)?.label ?? valueWords(k));

/** The step's text for another action: what both take stays. When either isn't known, all of it stays. */
export function carryOver(text: string, from: readonly StepField[] | null, to: readonly StepField[] | null): string {
  const input = readInput(text);
  if (!input || !from || !to) return text;
  const kept = Object.entries(input).filter(([k, v]) => to.some((f) => f.key === k && fits(f, v)));
  return kept.length === Object.keys(input).length ? text : JSON.stringify(Object.fromEntries(kept), null, 2);
}

// ---------------------------------------------------------------- what is wrong, in words

export interface FieldProblem { key: string; text: string }

/** What `ideaForm` (ideas.ts) leaves for the person in a value it can't ask for at each run. */
const LEFT_TO_FILL = (v: unknown, key: string) => typeof v === "string" && /^Fill in: /.test(v) && v.slice(9).replace(/\s/g, "") === keyLabel(key).toLowerCase().replace(/\s/g, "");

/** The first thing that would make the action refuse this input, or null. Something with a template is only known at a run. */
export function fieldProblem(fields: readonly StepField[], input: Record<string, unknown>): FieldProblem | null {
  for (const f of fields) {
    const v = input[f.key];
    const say = (text: string): FieldProblem => ({ key: f.key, text });
    if (v === undefined || v === null || LEFT_TO_FILL(v, f.key)) {
      if (f.required || LEFT_TO_FILL(v, f.key)) return say(f.kind === "choice" || f.kind === "yesno" || f.kind === "moment" || f.kind === "found" ? `choose something for “${f.label}”.` : `fill in “${f.label}”.`);
      continue;
    }
    const path = typeof v === "string" ? wholePath(v) : undefined;
    // What the person is asked is words, and no list; what a step before found can be one.
    if (path !== undefined && f.kind !== "choice" && (f.kind !== "list" || stepOfPath(path) !== undefined)) continue;
    // A list written out in the step (the parts "Put texts together" puts under headings) is as good as one that was found.
    if (f.kind === "found") { if (Array.isArray(v) && v.length) continue; return say(`choose something for “${f.label}”.`); }
    if (f.kind === "moment" && typeof v !== "number") return say(`choose something for “${f.label}”.`);
    if (f.kind === "number") {
      if (typeof v !== "number") return say(`“${f.label}” must be a number.`);
      if (f.whole && !Number.isInteger(v)) return say(`“${f.label}” must be a whole number.`);
      if (f.min !== undefined && v < f.min) return say(`“${f.label}” must be ${f.min} or more.`);
      if (f.max !== undefined && v > f.max) return say(`“${f.label}” must be ${f.max} or less.`);
    } else if (f.kind === "yesno" && typeof v !== "boolean") return say(`“${f.label}” must be yes or no.`);
    else if (f.kind === "list" && !Array.isArray(v)) return say(`“${f.label}” needs a list. Change or add one of its texts.`);
    else if ((f.kind === "text" || f.kind === "long") && typeof v !== "string") return say(`“${f.label}” must be text. Change it under Technical details.`);
    else if (f.kind === "date" && !(typeof v === "string" && (pathsIn(v).length || /^\d{4}-\d{2}-\d{2}$/.test(v)))) return say(`“${f.label}” must be a date.`);
    else if (f.kind === "choice" && !f.options?.some((o) => o.value === v) && !pathsIn(v).length) return say(`choose something for “${f.label}”.`);
  }
  return null;
}

/** Templates in a step that will be empty when it runs, one sentence each: "“Text” uses the result of step 3, which runs after it." */
export function refProblems(fields: readonly StepField[] | null, input: Record<string, unknown>, at: number, w: WordsFor): string[] {
  const out = new Set<string>();
  for (const [key, v] of Object.entries(input)) {
    for (const path of pathsIn(v)) {
      const why = pathProblem(path, at, w);
      if (why) out.add(`“${fields?.find((f) => f.key === key)?.label ?? valueWords(key)}” ${why}.`);
    }
  }
  return [...out];
}

// ---------------------------------------------------------------- what can be put in a text

/** Results that say the most in a text, best first. */
const READS_WELL = ["text", "markdown", "summary", "title", "answer"];

/** `list`: it is a list, which is written as text by a step of its own, put in before this one. */
export interface Offer { path: string; label: string; list?: string }
export interface Offers { /** One thing of the list the step goes through, and its details. */ item: Offer[]; inputs: Offer[]; date: Offer; results: Offer[]; more: Offer[] }

/** Results that say how a call went, or are for an agent, and are no use in a text. */
const NO_USE = new Set(["ok", "undo", "untrusted", "injection", "prompts", "dialogOpened", "settled", "trusted", "screen", "dryRun", "truncated", "remapped", "nextCursor"]);

/** The fields of an answer that hold words or a number. */
const plainNames = (props: unknown): string[] => (isRecord(props) ? Object.entries(props).filter(([k, p]) => /^\w+$/.test(k) && !NO_USE.has(k) && isRecord(p) && ["string", "number", "integer"].includes(String(p.type))).map(([k]) => k) : []);

/**
 * What "Insert" offers in a field: the recipe's inputs, today's date and one result for each earlier step, then the rest.
 * The result is the one with the field's own name when there is one (a tab for a tab), else what reads best, else all of it.
 */
export function offersFor(key: string, at: number, w: WordsFor & { inputs: readonly RecipeInput[] }, outputs: readonly unknown[], lists: readonly FoundList[] = [], each: { fields: readonly string[] } | undefined = undefined): Offers {
  const offer = (path: string): Offer => ({ path, label: pathWords(path, w) });
  const results: Offer[] = [], more: Offer[] = DATES.slice(1).map(offer);
  for (let n = 0; n < at; n++) {
    const schema = outputs[n];
    const props = isRecord(schema) && isRecord(schema.properties) ? schema.properties : {};
    const base = `steps.${n}.output`;
    const names = plainNames(props);
    // What a thing picked from a list holds (question.ts): its ID where an ID goes, else its name, which is the answer.
    const picked = plainNames((props.picked as { properties?: unknown } | undefined)?.properties);
    const inner = picked.find((k) => k === key) ?? (/id$/i.test(key) ? picked.find((k) => k === "id") : undefined);
    const found = [key, ...READS_WELL].find((k) => names.includes(k)), list = lists.find((l) => l.step === n);
    const main = inner ? `${base}.picked.${inner}` : found ? `${base}.${found}` : base;
    // Only a list: as it is, it would read as code, so it is offered as the text a step in between makes of it.
    if (!inner && !found && list) { results.push({ path: base, list: list.value, label: `The ${thingsOf(list.key)} from step ${n + 1}, as a list` }); more.push(...names.map((k) => offer(`${base}.${k}`)), offer(base)); continue; }
    results.push(offer(main));
    more.push(...[...names.map((k) => `${base}.${k}`), ...picked.map((k) => `${base}.picked.${k}`), base].filter((p) => p !== main).map(offer));
  }
  return { item: each ? ["item", ...each.fields.map((f) => `item.${f}`)].map(offer) : [], inputs: w.inputs.map((i) => offer(i.name)), date: offer(DATES[0]), results, more };
}
