// "Suggest changes" to a recipe a teammate shares: someone who changed their copy offers the changes, and the author takes or
// declines them. A suggestion is the changed copy as the same file a shared recipe is (recipeFile.ts), so what may not go with a
// shared recipe does not go here either: no routines, runs or typed inputs, no ids of the person's own, nothing that looks like a
// secret. Values filled in stay with whoever filled them in, on both sides. What comes back was written by others: it is read like
// any file, and changes nothing by itself.
//
// Entries of the shared recipes' room (teamRecipes.ts), each written by one person only, who is part of its id:
//   suggest~<shared recipe>~<who suggests>   what they suggest now
//   answer~<shared recipe>~<who suggests>    what the author, who is part of the shared recipe's key, did with it
// Whose an entry is goes by the portal's word (`entry.by`). Pure: nothing here is stored or sent.
import type { CollabEntry } from "@mini/types";
import { type Recipe, type RecipeInput, BOT_TRIGGER, STEP_EVENT } from "./core";
import { type OpenedRecipe, makeRecipeFile, readRecipeFile, secretInput, seen } from "./recipeFile";
import { maskSecrets } from "./readable";

export const NOTE_MOST = 500;

export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const personName = (v: unknown): string => (typeof v === "string" ? [...seen(v).replace(/\s+/g, " ").trim()].slice(0, 60).join("") : "");
/** The same text for the same content, whatever order its fields come back in. */
export const sorted = (v: unknown): unknown => (Array.isArray(v) ? v.map(sorted) : isRecord(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);
const same = (a: unknown, b: unknown): boolean => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

// ---------------------------------------------------------------- content

/** A recipe as a teammate would get it. Throws for one that holds more than can be looked over. */
export const asOpened = (recipe: Recipe, defaults: boolean): OpenedRecipe => readRecipeFile(makeRecipeFile(recipe, { defaults }).text);
/** Do two recipes, as teammates get them, hold the same? Which apps are needed follows from the rest. */
export const sameContent = (a: Recipe, b: Recipe): boolean => same({ ...a, id: "", apps: [] }, { ...b, id: "", apps: [] });

/** A recipe with the values filled in as they are in what is shared: a suggestion never changes those. */
const withValuesOf = (recipe: Recipe, shared: Recipe): Recipe => ({
  ...recipe,
  inputs: recipe.inputs.map(({ default: _own, ...i }) => {
    const value = shared.inputs.find((x) => x.name === i.name && x.type === i.type)?.default;
    return value ? { ...i, default: value } : i;
  }),
});

export interface Offer {
  /** What goes. */
  file: unknown;
  /** The same, as the author reads it. */
  opened: OpenedRecipe;
  /** What does not go, each a sentence. */
  left: string[];
}

/** The changes made to a copy, as they would be suggested. Throws for a copy that holds more than can be looked over. */
export function offerOf(copy: Recipe, shared: Recipe): Offer {
  const out = withValuesOf({ ...copy, mode: copy.mode === "full" ? "ask" : copy.mode }, shared);
  const { text, left } = makeRecipeFile(out, { defaults: true, reader: "takes it" });
  const kept = copy.inputs.filter((i) => i.default && i.default !== out.inputs.find((o) => o.name === i.name)?.default);
  return {
    file: JSON.parse(text), opened: readRecipeFile(text),
    left: [...left, ...kept.map((i) => `The value filled in for “${i.label}”, which stays yours.`), ...(copy.mode === "full" ? ["“Run every step”. Everyone turns that on for themselves."] : [])],
  };
}

/** Does the copy hold anything to suggest that is not shared, and not in `sent` already? */
export function hasChanges(copy: Recipe, shared: Recipe, sent?: Recipe): boolean {
  try {
    const { recipe } = offerOf(copy, shared).opened;
    return !sameContent(recipe, shared) && !(sent && sameContent(recipe, sent));
  } catch { return true; } // too big to look over, which the dialog says
}

/** A suggestion as the team would get it: with the values that are shared now, whatever it says of them. */
export const suggestedFor = (suggested: OpenedRecipe, shared: Recipe): OpenedRecipe => ({ ...suggested, askedFull: false, recipe: withValuesOf(suggested.recipe, shared) });

export type PickedBots = Readonly<Record<number, { id: string; title: string }>>;

/** The Bots the author's own recipe starts, for the same steps of a suggestion (0-based). */
export function botsFor(own: Recipe, opened: OpenedRecipe): PickedBots {
  const mine = own.steps.filter((s) => s.action === BOT_TRIGGER);
  return Object.fromEntries(opened.bots.flatMap((n, i) => {
    const s = own.steps[n]?.action === BOT_TRIGGER ? own.steps[n] : mine[i];
    return typeof s?.input?.botId === "string" ? [[n, { id: s.input.botId, title: typeof s.input.botTitle === "string" ? s.input.botTitle : "" }]] : [];
  }));
}

export interface Taken {
  /** The author's own recipe with the suggestion in it. */
  recipe: Recipe;
  /** The same to look over, where what only the author has is said to stay and not shown. */
  show: Recipe;
  /** Something only the author has, such as a key, was in a part that changes. */
  lost: boolean;
}

/** A step as the team has it, with what only the author has in it named as staying. */
function showKept(clean: unknown, own: unknown): unknown {
  if (same(clean, own)) return clean;
  if (clean === "" || (typeof clean === "object" && clean !== null && Object.keys(clean).length === 0)) return "Stays as you have it";
  if (Array.isArray(clean) && Array.isArray(own)) return clean.map((c, i) => showKept(c, own[i]));
  return isRecord(clean) && isRecord(own) ? Object.fromEntries(Object.entries(clean).map(([k, c]) => [k, showKept(c, own[k])])) : clean;
}

/** What a step uses of the steps before it, which could be other ones now. */
const USES_STEPS = /\{\{\s*(?:steps|item)\b/;

/**
 * A suggestion (`suggestedFor`) put into the author's own recipe. What never went to the team stays as the author has it, but only in a step that
 * does the same as before: a key must not come along to wherever a changed step sends it.
 */
export function takeInto(own: Recipe, next: Recipe, bots: PickedBots): Taken {
  const mine = asOpened(own, true).recipe;
  const sameSteps = same(mine.steps, next.steps);
  const free = own.steps.map((step, i) => ({ step, seen: mine.steps[i] }));
  const shown = [...next.steps];
  const steps = next.steps.map((s, n) => {
    const at = free.findIndex((f) => same(f.seen, s));
    const had = at < 0 ? undefined : free.splice(at, 1)[0]?.step, bot = bots[n];
    const step = had && (sameSteps || !USES_STEPS.test(JSON.stringify(had))) ? had : s;
    shown[n] = { ...s, ...(s.input ? { input: showKept(s.input, step.input) as Record<string, unknown> } : {}) };
    return s.action === BOT_TRIGGER && bot ? { ...step, input: { event: STEP_EVENT, ...step.input, botId: bot.id, ...(bot.title ? { botTitle: bot.title } : {}) } } : step;
  });
  const sameWork = sameSteps && mine.prompt === next.prompt;
  const bare = ({ default: _d, ...i }: RecipeInput) => i;
  const inputs = next.inputs.map((i) => {
    const n = own.inputs.findIndex((o) => o.name === i.name && o.type === i.type), o = own.inputs[n];
    if (!o) return i;
    const keep = !!o.default && (sameWork || !secretInput(o)) && (!i.options || i.options.includes(o.default));
    return { ...bare(same(bare(mine.inputs[n] as RecipeInput), bare(i)) ? o : i), ...(keep ? { default: o.default } : {}) };
  });
  const pick = <K extends keyof Recipe>(k: K): Recipe[K] => (same(mine[k], next[k]) ? own[k] : next[k]);
  const recipe: Recipe = { ...own, title: pick("title"), description: pick("description"), icon: pick("icon"), category: pick("category"), prompt: pick("prompt"), mode: pick("mode"), apps: pick("apps"), actions: pick("actions"), inputs, steps };
  const kept = (r: Recipe) => makeRecipeFile(r, { defaults: true }).left.length;
  const show = { ...next, mode: recipe.mode, steps: shown, inputs: next.inputs.map((i, n) => (!i.default && inputs[n]?.default ? { ...i, default: "what you have now" } : i)) };
  return { recipe, show, lost: kept(recipe) < kept(own) };
}

// ---------------------------------------------------------------- the entries

export interface SuggestionValue { v: 1; kind: "suggestion"; id: string; by: string; /** Digest of the shared version the copy came from. */ on: string; file: unknown; note?: string }
export interface AnswerValue { v: 1; kind: "answer"; /** The suggestion's id. */ to: string; did: "taken" | "declined" }

export interface Suggestion {
  /** The shared recipe and who suggests: one person has one suggestion for a recipe at a time. */
  key: string;
  item: string;
  /** Another one for each time something is sent. */
  id: string;
  by: string;
  mine: boolean;
  at: number;
  on: string;
  note: string;
  opened: OpenedRecipe;
  answer?: { did: "taken" | "declined"; at: number };
  /** Not at the portal yet. */
  waiting?: true;
}

const SUGGEST = "suggest~", ANSWER = "answer~";
/** Who runs a shared recipe (teamRuns.ts). */
export const RUNS = "runs~";
/** What someone asks the team, and the answers (teamAsks.ts). */
export const ASK = "ask~", REPLY = "reply~";
export const suggestId = (key: string): string => SUGGEST + key;
export const answerId = (key: string): string => ANSWER + key;

/** A note as it goes and as it is read: a few lines, with nothing in it that can't be seen. */
export const cleanNote = (v: unknown): string => (typeof v === "string" ? [...seen(v.slice(0, NOTE_MOST * 4)).replace(/[^\S\n]+/g, " ").replace(/\s*\n\s*/g, "\n").trim()].slice(0, NOTE_MOST).join("") : "");
/** What of a note goes: the rest looks like a password or key. */
export const noteToSend = (v: string): string => cleanNote(maskSecrets(cleanNote(v)));

const ID = /^[\w-]{1,40}$/;
type Read = Pick<Suggestion, "id" | "by" | "on" | "note" | "opened"> | null;
/** Reading a recipe is not free, so each value is read once. */
const known = new WeakMap<object, Read>();
/** A suggestion checked and cleaned, or null for what is not one. */
export function readSuggestion(v: unknown): Read {
  if (!isRecord(v) || v.v !== 1 || v.kind !== "suggestion") return null;
  const before = known.get(v);
  if (before !== undefined) return before;
  let out: Read = null;
  if (typeof v.id === "string" && ID.test(v.id) && typeof v.on === "string" && ID.test(v.on)) {
    try { out = { id: v.id, on: v.on, by: personName(v.by) || "A teammate", note: cleanNote(v.note), opened: readRecipeFile(JSON.stringify(v.file)) }; } catch { /* not a recipe that can be looked over */ }
  }
  known.set(v, out);
  return out;
}
export const readAnswer = (v: unknown): AnswerValue | null =>
  isRecord(v) && v.v === 1 && v.kind === "answer" && typeof v.to === "string" && ID.test(v.to) && (v.did === "taken" || v.did === "declined") ? { v: 1, kind: "answer", to: v.to, did: v.did } : null;

/** Whose a shared recipe is, by its key. */
export const authorOf = (item: string): string => item.slice(item.indexOf("~") + 1);

/** The suggestions a room holds, newest first, each with the author's answer. */
export function suggestionList(entries: readonly CollabEntry<unknown>[], me: string, now = Date.now()): Suggestion[] {
  const at = (e: CollabEntry<unknown>) => (e.pending ? now : e.at);
  const byId = new Map(entries.map((e) => [e.id, e]));
  return entries.flatMap((e): Suggestion[] => {
    if (!e.id.startsWith(SUGGEST) || !e.id.endsWith(`~${e.by}`)) return [];
    const key = e.id.slice(SUGGEST.length), item = key.slice(0, -e.by.length - 1);
    const r = /^[a-z0-9-]+~./.test(item) && authorOf(item) !== e.by ? readSuggestion(e.value) : null;
    if (!r) return [];
    const said = byId.get(answerId(key)), a = said?.by === authorOf(item) ? readAnswer(said.value) : null;
    return [{ ...r, key, item, mine: e.by === me, at: at(e), ...(said && a?.to === r.id ? { answer: { did: a.did, at: at(said) } } : {}), ...(e.pending ? { waiting: true as const } : {}) }];
  }).sort((a, b) => b.at - a.at || a.key.localeCompare(b.key));
}

/** This person's own entries that nothing needs any more: suggestions for what is no longer shared, and that they run it; answers to a suggestion or a question that is gone. */
export function spent(entries: readonly CollabEntry<unknown>[], me: string, shared: ReadonlySet<string>): string[] {
  const there = new Set(entries.map((e) => e.id));
  return entries.filter((e) => e.by === me && (
    [SUGGEST, RUNS].some((k) => e.id.startsWith(k) && e.id.endsWith(`~${me}`) && !shared.has(e.id.slice(k.length, -me.length - 1)))
    || (e.id.startsWith(ANSWER) && !there.has(suggestId(e.id.slice(ANSWER.length))))
    || (e.id.startsWith(REPLY) && e.id.endsWith(`~${me}`) && !there.has(ASK + e.id.slice(REPLY.length, -me.length - 1))))).map((e) => e.id);
}
