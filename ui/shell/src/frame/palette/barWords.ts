// "The bar knows the pane", plain words for the pane's verbs (Labs: `labs.bar`; design hub command.html#bar: "Type plain
// words ... the result is previewed in the pane before you commit"). Pure.
//
// Over a pane, the bar already lists that app's own actions first, draws their dry run in the pane and fills ids from what
// the pane shows. But typing "search ring" only ranked "Search notes" by its first word and opened an empty form, so the
// words after the verb were lost. Here, when the first word typed is the verb an action of the pane's own app starts with
// ("search", or "find" for it), the rest of the words go into that action's one free-text field, as a row of its own:
// "Search notes: “ring”". The row is the action's own row with its form filled from the words, so the dry run, the pane's
// fill, the confirm step for anything that sends data out and the person's press all work as they already do. Nothing
// runs, is stored or is sent for it; only what the person presses runs.
//
// Numbers and times (barNumbers.ts): when the words after the verb are a number or a length of time ("start 25", "go to
// page 12", "open line 40", "start 1 hour"), they go into the action's number field that fits them instead, as "Session
// Start: 25 minutes", by the same row, form, dry run and press.
//
// A number and words at once (splitNumberWords in barNumbers.ts): "start 25 on the pricing page" over Focus fills both
// Minutes and Title, "open src/app.ts line 40" over the Editor both Path and Line, as one row: "Session Start: 25 minutes,
// “pricing page”". Never for a field whose text is taken as typed (a command, a prompt, data for a terminal): a number in
// it stays part of it.
import { headOf } from "../../state/headOf";
import { actionPreviewOf, type ActionInfo } from "@mini/types";
import type { PaletteItem } from "../../state/rank";
import { hasCardNumberIn, isSensitiveField } from "../../state/recdo";
import { numberFill, splitNumberWords } from "./barNumbers";

export const WORDS_GROUP_KEY = "bar:words";
export const WORDS_ROW_PREFIX = "words:";
/** At most this many rows come from the words. */
export const WORDS_CAP = 3;
/** The longest run of words taken into a field (the same limit the selection has). */
export const WORDS_MAX = 4000;

/** A typed first word and the verbs it stands for at the start of an action's title. Its own word always counts too. */
const SAME_VERB: Readonly<Record<string, readonly string[]>> = {
  find: ["search"],
  look: ["search"],
  new: ["create", "start", "add"],
  make: ["create"],
  add: ["create"],
  jot: ["create"],
  tell: ["steer"],
  goto: ["go"],
  jump: ["go"],
  begin: ["start"],
};
/**
 * Verbs a two-word title may name last ("Session Start", "Presets Save"): for a number, the typed verb may stand for that
 * word too, so "start 25" reaches Session Start. Free words keep to the title's first word, as before.
 */
const LAST_VERB = new Set(["start", "pause", "resume", "complete", "cancel", "save", "open", "set"]);
/** Small words between the verb and what it acts on ("search notes for ring"): skipped, like the title's own words. */
const FILLER = new Set(["a", "an", "the", "for", "about", "to", "into", "in", "on", "called", "named", "saying", "that", "with", ":", "-"]);
/** The free-text keys the words go to first when an action has more than one. */
const PREFERRED = ["query", "q", "text", "data", "command", "prompt", "title", "intention", "url", "path"];
/** With a number, an optional field the other words may fill when the action has no required free text ("Session Start"). */
const NAME_KEYS = ["title", "intention", "name", "label"];
/** Fields whose text is taken as typed: a number in it stays part of it, so the words are never split for them. */
const VERBATIM = new Set(["command", "data", "prompt", "url", "script", "code", "input", "keys", "text"]);
/** Keys that name a thing by id, never free words. */
const ID_KEY = /(^ids?$|Ids?$|Hash$|^hash$|^ref$|selector|keptAt$|^expected)/;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const norm = (w: string): string => w.toLowerCase().replace(/^["'“‘]+|["'”’:,.]+$/g, "");

/** The words a row puts in its form: the field and the text. */
export interface WordsSeed {
  key: string;
  label: string;
  text: string;
  /** For a number or a time: how the row says it ("25 minutes", "page 12"). Absent for free words. */
  shown?: string;
  /** For a number or a time typed another way than the value ("1 hour" for 60 minutes): the words as typed. */
  said?: string | null;
  /** For a number or a time: the verb of the title the typed word stood for ("start" for "Session Start"). */
  verb?: string;
  /** Words that also held a number or a time: the number field they fill, beside the words' own field. */
  also?: WordsNumber;
  /** With `also`: whether the number came before the words, so the row and the line say them in that order. */
  numberFirst?: boolean;
}

/** The number half of a row whose words fill a number and a text field at once. */
export interface WordsNumber {
  key: string;
  label: string;
  /** The value as the form holds it ("25"). */
  text: string;
  /** How the row says it ("25 minutes", "line 40"). */
  shown: string;
  /** The words as typed, when they say it another way than the value ("1 hour" for 60 minutes); null otherwise. */
  said: string | null;
  /** The number or time as typed ("25", "line 40"). */
  words: string;
}

type Prop = { type?: unknown; enum?: unknown; const?: unknown; pattern?: unknown; format?: unknown; maxLength?: unknown; minLength?: unknown; title?: unknown };

/** A plain free-text string field: no enum, constant, pattern or format (a long-text format is still free text). */
function freeText(p: unknown): p is Prop {
  if (!isObj(p)) return false;
  const q = p as Prop;
  if (q.type !== "string" || q.enum !== undefined || q.const !== undefined || q.pattern !== undefined) return false;
  return q.format === undefined || q.format === "textarea";
}

/**
 * The field the words fill for `a`, or null. One required free-text field, or, among several, the one named like free
 * text first (`PREFERRED`); with none required, an optional `query`, `q` or `text`. Never an id-like field, and never for
 * an action with a secret-like field anywhere in its input (a password, token or code).
 */
export function wordsKey(a: Pick<ActionInfo, "input">): string | null {
  const s = a.input as { properties?: unknown; required?: unknown } | undefined;
  if (!isObj(s) || !isObj(s.properties)) return null;
  const props = s.properties;
  if (hasSecretField(props)) return null;
  const text = requiredText({ properties: props, required: s.required });
  if (text.length === 1) return text[0] ?? null;
  if (text.length > 1) {
    const named = PREFERRED.filter((k) => text.includes(k));
    return named.length === 1 ? (named[0] ?? null) : null;
  }
  return ["query", "q", "text"].find((k) => freeText(props[k])) ?? null;
}

const hasSecretField = (props: Record<string, unknown>): boolean => Object.entries(props).some(([k, p]) => isSensitiveField(k, p, undefined));
/** The required free-text keys of schema `s`, never id-like ones. */
function requiredText(s: { properties: Record<string, unknown>; required?: unknown }): string[] {
  const req = Array.isArray(s.required) ? s.required.filter((k): k is string => typeof k === "string") : [];
  return req.filter((k) => !ID_KEY.test(k) && freeText(s.properties[k]));
}

/**
 * The text field the other words fill when they come with a number, or null: the field `wordsKey` names, or, when the
 * action has no required free text, an optional title, intention, name or label ("Session Start" has only an optional
 * title). Never a field taken as typed (`VERBATIM`), never for an action with a secret-like field.
 */
export function bothKey(a: Pick<ActionInfo, "input">): string | null {
  const s = a.input as { properties?: unknown; required?: unknown } | undefined;
  if (!isObj(s) || !isObj(s.properties)) return null;
  const props = s.properties;
  if (hasSecretField(props)) return null;
  const key = wordsKey(a) ?? (requiredText({ properties: props, required: s.required }).length ? null : (NAME_KEYS.find((k) => freeText(props[k])) ?? null));
  return key && !VERBATIM.has(key) ? key : null;
}

/** The free words as the field takes them: quotes around the whole taken off; null past the field's limits or with a card. */
function fieldText(p: Prop, words: string): string | null {
  let text = words.trim();
  const quoted = /^(["“'‘])([\s\S]*)(["”'’])$/.exec(text);
  const inner = quoted?.[2]?.trim();
  if (inner) text = inner;
  if (!text || text.length > WORDS_MAX || hasCardNumberIn(text)) return null;
  if (typeof p.maxLength === "number" && text.length > p.maxLength) return null;
  if (typeof p.minLength === "number" && text.length < p.minLength) return null;
  return text;
}

const labelOf = (p: Prop | undefined, key: string): string => (p && typeof p.title === "string" && p.title.trim() ? p.title.trim() : humanKey(key));
const propsOf = (a: Pick<ActionInfo, "input">): Record<string, unknown> => {
  const s = a.input as { properties?: unknown } | undefined;
  return isObj(s) && isObj(s.properties) ? s.properties : {};
};

/** A field for a web address, by its name: many apps say no more of its form than that. */
const WEB_FIELD = /^(?:url|href)$/i;
/** Words that can be a web address: "https://example.com/a", "example.com", "localhost:3000". */
const WEB_WORDS = /^(?:https?:\/\/\S+|(?:localhost|[^\s/:]+\.[^\s/:.]{2,}|\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?(?:[/?#]\S*)?)$/i;

/** The seed for words that hold a number and words at once, or null (`rest` is what follows the verb and its skipped words). */
function bothSeed(a: Pick<ActionInfo, "title" | "input">, rest: string, verb: string): WordsSeed | null {
  if (hasCardNumberIn(rest)) return null;
  const split = splitNumberWords(rest);
  if (!split) return null;
  const key = bothKey(a);
  const num = key ? numberFill(a.input, split.number) : null;
  if (!key || !num || num.key === key) return null;
  const props = propsOf(a);
  const p = props[key] as Prop;
  const text = fieldText(p, split.words);
  if (!text) return null;
  const also: WordsNumber = { key: num.key, label: labelOf(props[num.key] as Prop | undefined, num.key), text: num.text, shown: num.shown, said: num.said, words: split.number };
  return { key, label: labelOf(p, key), text, verb, also, numberFirst: split.numberFirst };
}

/** Whether action `a` may be offered from the words: nothing that deletes, and a read-only one only when it draws a dry run. */
function offered(a: ActionInfo): boolean {
  if (a.sideEffect === "destructive") return false;
  if (a.sideEffect === "none") return !!actionPreviewOf(a);
  return a.sideEffect === "local" || a.sideEffect === "external";
}

/** The first word of an action's title, as a verb ("Search notes" → "search"). */
const titleVerb = (title: string): string => norm(title.trim().split(/\s+/)[0] ?? "");
/** The verb a two-word title names last ("Session Start" → "start"), or "". */
function lastVerb(title: string): string {
  const w = title.trim().split(/\s+/);
  const last = w.length === 2 ? norm(w[1] ?? "") : "";
  return LAST_VERB.has(last) ? last : "";
}

/** Whether the typed first word stands for the title's verb. */
export function sameVerb(typed: string, verb: string): boolean {
  const t = norm(typed);
  if (!t || !verb) return false;
  return t === verb || (SAME_VERB[t] ?? []).includes(verb);
}

/**
 * What `query` puts in `a`'s form, or null: its first word must stand for the verb `a`'s title starts with, and some words
 * must be left once the title's own words and small joining words after it are skipped ("search notes for ring" → "ring").
 * The words are kept as typed (spacing inside them too), without quotes around the whole. Never a card number, never
 * past the field's length limits.
 */
export function wordsSeed(a: Pick<ActionInfo, "title" | "input">, query: string): WordsSeed | null {
  const q = query.trim();
  const tokens = [...q.matchAll(/\S+/g)];
  const first = tokens[0];
  if (!first || tokens.length < 2) return null;
  const firstVerb = titleVerb(a.title);
  const byFirst = sameVerb(first[0], firstVerb);
  const last = byFirst ? "" : lastVerb(a.title);
  if (!byFirst && !(last && sameVerb(first[0], last))) return null;
  const key = byFirst ? wordsKey(a) : null;
  const own = new Set(a.title.toLowerCase().split(/\s+/).map(norm).filter(Boolean));
  let i = 1;
  // The first word may carry a colon ("steer: fewer tabs"); the skipped words may too. Words that only spell the title
  // ("search notes") are the command's name being typed, not something to search for: no row then.
  while (i < tokens.length) {
    const w = norm(tokens[i]?.[0] ?? "");
    if (!(own.has(w) || FILLER.has(w) || FILLER.has(tokens[i]?.[0] ?? ""))) break;
    i++;
  }
  const at = tokens[i]?.index;
  if (at === undefined) return null;
  // A number or a time goes into the number field that fits it: always when the words name a unit or field ("page 12",
  // "25 minutes"), and a bare number only when the action has no free-text field for it ("search 12" still searches).
  const num = numberFill(a.input, q.slice(at));
  if (num && (num.named || !key)) {
    const p = propsOf(a)[num.key] as Prop | undefined;
    return { key: num.key, label: labelOf(p, num.key), text: num.text, shown: num.shown, said: num.said, verb: byFirst ? firstVerb : last };
  }
  // A number and words at once ("start 25 on the pricing page"): before the words alone, so a path never swallows "line 40".
  const both = bothSeed(a, q.slice(at), byFirst ? firstVerb : last);
  if (both) return both;
  if (!key) return null;
  const p = propsOf(a)[key] as Prop;
  const text = fieldText(p, q.slice(at));
  // "open chores" over the Browser is the app Chores: a page called that is refused by the action, whatever is pressed.
  if (!text || (WEB_FIELD.test(key) && !WEB_WORDS.test(text))) return null;
  return { key, label: labelOf(p, key), text };
}

/** The field's name as the form shows it ("sessionId" → "Session id"), for the line under the form. */
function humanKey(key: string): string {
  const s = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_\-.]+/g, " ").trim().toLowerCase();
  return s ? `${s.charAt(0).toUpperCase()}${s.slice(1)}` : key;
}

/** The words, shortened for a row's title. */
export function shortWords(text: string, max = 40): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${headOf(one, max)}…` : one;
}

/** A row's id for action `a`: one per action, so moving the words keeps the same row (and its form). */
export const wordsRowId = (a: Pick<ActionInfo, "id">): string => `${WORDS_ROW_PREFIX}${a.id}`;
export const isWordsRow = (id: string | undefined): boolean => !!id && id.startsWith(WORDS_ROW_PREFIX);

/** Actions that already have a row of their own for typed text (the ask). */
const HAS_ROW = new Set(["agent.ask.v1"]);

/**
 * The rows the words make over the pane of app `paneAppId`: its own actions whose verb the first word stands for, with
 * the rest of the words in their free-text field, as "Search notes: “ring”". Up to `WORDS_CAP`, in catalog order, with
 * those that change something only in Mini (or nothing) before those that send data out, which keep their confirm step.
 * Each is an action row (its data the action), so its form, dry run and run go the palette's usual way.
 */
export function wordsItems(query: string, actions: readonly ActionInfo[], paneAppId: string | null): PaletteItem[] {
  if (!paneAppId || !query.trim()) return [];
  const near: PaletteItem[] = [];
  const out: PaletteItem[] = [];
  for (const a of actions) {
    if (a.appId !== paneAppId || HAS_ROW.has(a.id) || !offered(a)) continue;
    const seed = wordsSeed(a, query);
    if (!seed) continue;
    const item: PaletteItem = { id: wordsRowId(a), kind: "action", icon: "zap", title: `${a.title}: ${rowWords(seed)}`, sub: `Your words fill ${filledLabels(seed)}${a.appName ? ` · ${a.appName}` : ""}`, data: a };
    (a.sideEffect === "external" ? out : near).push(item);
  }
  return [...near, ...out].slice(0, WORDS_CAP);
}

/** What a row's title says after the action's name: "“ring”", "25 minutes", or both in the order typed. */
function rowWords(seed: WordsSeed): string {
  const words = `“${shortWords(seed.text)}”`;
  if (seed.also) return seed.numberFirst ? `${seed.also.shown}, ${words}` : `${words}, ${seed.also.shown}`;
  return seed.shown ?? words;
}

/** The fields a row fills, in the order typed: "Query", or "Minutes and Title". */
function filledLabels(seed: WordsSeed): string {
  if (!seed.also) return seed.label;
  return seed.numberFirst ? `${seed.also.label} and ${seed.label}` : `${seed.label} and ${seed.also.label}`;
}

/** The form's values with the words in their field, and the number in its own (a new object; `values` is left as it is). */
export function seededValues<V extends Record<string, string | boolean>>(values: V, seed: Pick<WordsSeed, "key" | "text" | "also"> | null): V {
  if (!seed) return values;
  return seed.also ? { ...values, [seed.key]: seed.text, [seed.also.key]: seed.also.text } : { ...values, [seed.key]: seed.text };
}

/** One field as the line says it: "Minutes: 60, from “1 hour”" or "Title: “pricing page”". */
const numberSaid = (label: string, text: string, said: string | null | undefined): string => `${label}: ${text}${said ? `, from “${shortWords(said, 30)}”` : ""}`;
const wordsSaidOf = (label: string, text: string): string => `${label}: “${shortWords(text, 60)}”`;

/**
 * The line under the form while the fields still hold the words: "Your words fill Query: “ring”. Change it if you mean
 * something else." For words that also held a number, `alsoCurrent` is what the number's field holds now; the line names
 * each field that still holds what the words put there, in the order typed, and none once the person changed both.
 */
export function wordsLine(seed: WordsSeed | null, current: unknown, alsoCurrent?: unknown): string | null {
  if (!seed) return null;
  if (seed.also) {
    const parts: string[] = [];
    const num = alsoCurrent === seed.also.text ? numberSaid(seed.also.label, seed.also.text, seed.also.said) : null;
    const words = current === seed.text ? wordsSaidOf(seed.label, seed.text) : null;
    for (const part of seed.numberFirst ? [num, words] : [words, num]) if (part) parts.push(part);
    if (!parts.length) return null;
    if (parts.length === 1) return `Your words fill ${parts[0]}. Change it here if you mean something else.`;
    const joint = num?.includes(", from ") && seed.numberFirst ? ", and " : " and ";
    return `Your words fill ${parts.join(joint)}. Change them here if you mean something else.`;
  }
  if (current !== seed.text) return null;
  if (seed.shown) return `Your words fill ${numberSaid(seed.label, seed.text, seed.said)}. Change it here if you mean something else.`;
  return `Your words fill ${wordsSaidOf(seed.label, seed.text)}. Change it here if you mean something else.`;
}

/** Why a words row is where it is (barWhy), from the typed verb and the field it fills. */
export function wordsReasons(item: Pick<PaletteItem, "data">, query: string, paneApp: string | null): string[] {
  const a = item.data as ActionInfo | undefined;
  if (!a) return [];
  const seed = wordsSeed(a, query);
  const typed = norm(query.trim().split(/\s+/)[0] ?? "");
  const verb = seed?.verb ?? titleVerb(a.title);
  const how = verb === titleVerb(a.title) ? `how ${a.title} starts` : `the verb ${a.title} names`;
  const what = seed?.also
    ? `“${shortWords(seed.also.words, 30)}” fills ${seed.also.label} and the other words fill`
    : seed?.shown
      ? `${seed.said ? `“${shortWords(seed.said, 30)}”` : "the number after it"} fills`
      : "the words after it fill";
  const out: string[] = [];
  out.push(typed === verb ? `"${typed}" is ${how}, so ${what} ${seed?.label ?? "its field"}.` : `"${typed}" stands for "${verb}", ${how}, so ${what} ${seed?.label ?? "its field"}.`);
  if (paneApp) out.push(`${paneApp} offers it, and ${paneApp} is the pane you are in.`);
  out.push(a.sideEffect === "external" ? "It sends data out of Mini, so it asks before it runs." : "Nothing runs until you press it.");
  return out;
}
