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
import { actionPreviewOf, type ActionInfo } from "@mini/types";
import type { PaletteItem } from "../../state/rank";
import { isSensitiveField, looksLikeCardNumber } from "../../state/recdo";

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
};
/** Small words between the verb and what it acts on ("search notes for ring"): skipped, like the title's own words. */
const FILLER = new Set(["a", "an", "the", "for", "about", "to", "into", "in", "on", "called", "named", "saying", "that", "with", ":", "-"]);
/** The free-text keys the words go to first when an action has more than one. */
const PREFERRED = ["query", "q", "text", "data", "command", "prompt", "title", "intention", "url", "path"];
/** Keys that name a thing by id, never free words. */
const ID_KEY = /(^ids?$|Ids?$|Hash$|^hash$|^ref$|selector|keptAt$|^expected)/;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const hasCard = (s: string): boolean => (s.match(/\d[\d -]{11,22}\d/g) ?? []).some(looksLikeCardNumber);
const norm = (w: string): string => w.toLowerCase().replace(/^["'“‘]+|["'”’:,.]+$/g, "");

/** The words a row puts in its form: the field and the text. */
export interface WordsSeed { key: string; label: string; text: string }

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
  for (const [k, p] of Object.entries(props)) if (isSensitiveField(k, p, undefined)) return null;
  const req = Array.isArray(s.required) ? s.required.filter((k): k is string => typeof k === "string") : [];
  const text = req.filter((k) => !ID_KEY.test(k) && freeText(props[k]));
  if (text.length === 1) return text[0] ?? null;
  if (text.length > 1) {
    const named = PREFERRED.filter((k) => text.includes(k));
    return named.length === 1 ? (named[0] ?? null) : null;
  }
  return ["query", "q", "text"].find((k) => freeText(props[k])) ?? null;
}

/** Whether action `a` may be offered from the words: nothing that deletes, and a read-only one only when it draws a dry run. */
function offered(a: ActionInfo): boolean {
  if (a.sideEffect === "destructive") return false;
  if (a.sideEffect === "none") return !!actionPreviewOf(a);
  return a.sideEffect === "local" || a.sideEffect === "external";
}

/** The first word of an action's title, as a verb ("Search notes" → "search"). */
const titleVerb = (title: string): string => norm(title.trim().split(/\s+/)[0] ?? "");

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
  if (!first || tokens.length < 2 || !sameVerb(first[0], titleVerb(a.title))) return null;
  const key = wordsKey(a);
  if (!key) return null;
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
  let text = q.slice(at).trim();
  const quoted = /^(["“'‘])([\s\S]*)(["”'’])$/.exec(text);
  const inner = quoted?.[2]?.trim();
  if (inner) text = inner;
  if (!text || text.length > WORDS_MAX || hasCard(text)) return null;
  const props = (a.input as { properties: Record<string, unknown> }).properties;
  const p = props[key] as Prop;
  if (typeof p.maxLength === "number" && text.length > p.maxLength) return null;
  if (typeof p.minLength === "number" && text.length < p.minLength) return null;
  const label = typeof p.title === "string" && p.title.trim() ? p.title.trim() : humanKey(key);
  return { key, label, text };
}

/** The field's name as the form shows it ("sessionId" → "Session id"), for the line under the form. */
function humanKey(key: string): string {
  const s = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_\-.]+/g, " ").trim().toLowerCase();
  return s ? `${s.charAt(0).toUpperCase()}${s.slice(1)}` : key;
}

/** The words, shortened for a row's title. */
export function shortWords(text: string, max = 40): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max)}…` : one;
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
    const item: PaletteItem = { id: wordsRowId(a), kind: "action", icon: "zap", title: `${a.title}: “${shortWords(seed.text)}”`, sub: `Your words fill ${seed.label} · ${a.id}`, data: a };
    (a.sideEffect === "external" ? out : near).push(item);
  }
  return [...near, ...out].slice(0, WORDS_CAP);
}

/** The form's values with the words in their field (a new object; `values` is left as it is). */
export function seededValues<V extends Record<string, string | boolean>>(values: V, seed: Pick<WordsSeed, "key" | "text"> | null): V {
  return seed ? { ...values, [seed.key]: seed.text } : values;
}

/** The line under the form while the field still holds the words: "Your words fill Query: “ring”. Change it if you mean something else." */
export function wordsLine(seed: WordsSeed | null, current: unknown): string | null {
  if (!seed || current !== seed.text) return null;
  return `Your words fill ${seed.label}: “${shortWords(seed.text, 60)}”. Change it here if you mean something else.`;
}

/** Why a words row is where it is (barWhy), from the typed verb and the field it fills. */
export function wordsReasons(item: Pick<PaletteItem, "data">, query: string, paneApp: string | null): string[] {
  const a = item.data as ActionInfo | undefined;
  if (!a) return [];
  const seed = wordsSeed(a, query);
  const typed = norm(query.trim().split(/\s+/)[0] ?? "");
  const verb = titleVerb(a.title);
  const out: string[] = [];
  out.push(typed === verb ? `"${typed}" is how ${a.title} starts, so the words after it fill ${seed?.label ?? "its field"}.` : `"${typed}" stands for "${verb}", how ${a.title} starts, so the words after it fill ${seed?.label ?? "its field"}.`);
  if (paneApp) out.push(`${paneApp} offers it, and ${paneApp} is the pane you are in.`);
  out.push(a.sideEffect === "external" ? "It sends data out of Mini, so it asks before it runs." : "Nothing runs until you press it.");
  return out;
}
