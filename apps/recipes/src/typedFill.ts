// What the words after a recipe's name go into: its one obvious text, a day in its day, one of its choices, an address, or the
// file, folder or note that is called exactly that. More than one place for them is more than one meaning, and is never chosen
// here: the row then opens the form (typedRows.ts). Pure, but for the names it asks for.
import { type Recipe, type RecipeInput, resolveInputs } from "./core";
import type { Clock } from "./skip";
import { dayWithin, sayDay } from "./sayDay";
import { fold, unquote } from "./typedName";

export type NameKind = "folder" | "path" | "note";
export interface NamedThing { value: string; title: string }
/** What of the person's is called exactly `name`, whatever its letters' case. */
export type NamesOf = (kind: NameKind, name: string) => Promise<NamedThing[]>;

export interface Meaning {
  inputs: Record<string, string>;
  /** The input the row's title is about, and the words in it. */
  into: RecipeInput;
  said: string;
  /** Several things have that name. */
  others?: number;
}
export interface Filled { meanings: Meaning[]; /** Nothing is called so. */ missing?: { kind: NameKind; name: string } }

const NAMED: ReadonlySet<string> = new Set<NameKind>(["folder", "path", "note"]);
/** Before a name, words that are no part of it. */
const ARTICLE = /^(?:(?:my|the|a|an|in|from|for|of|to|on|with|called|named)\s+)+/i;
const KIND_WORD: Record<NameKind, RegExp> = { folder: /\s+folder$/i, path: /\s+file$/i, note: /\s+note$/i };

/** The one obvious text of a recipe: its only text that must be filled in, or its only text. */
export function obviousText(inputs: readonly RecipeInput[]): RecipeInput | undefined {
  const texts = inputs.filter((i) => i.type === "text"), must = texts.filter((i) => i.required);
  return must.length === 1 ? must[0] : texts.length === 1 ? texts[0] : undefined;
}

const fits = (recipe: Recipe, i: RecipeInput, value: string): boolean => {
  try { return !!resolveInputs({ ...recipe, inputs: [i] }, { [i.name]: value })[i.name]; } catch { return false; }
};

export async function fillWith(recipe: Recipe, rest: string, o: { names: NamesOf; clock: Clock; now: number }): Promise<Filled> {
  const words = unquote(rest), quoted = words !== rest.trim(), meanings: Meaning[] = [];
  let missing: Filled["missing"];
  if (!words) return { meanings };
  const add = (i: RecipeInput, value: string, said: string, more: Partial<Meaning> = {}) => { if (fits(recipe, i, value)) meanings.push({ inputs: { [i.name]: value }, into: i, said, ...more }); };
  const text = obviousText(recipe.inputs), url = /^https?:\/\/\S+$/i.test(words);
  for (const i of recipe.inputs) {
    if (i.type === "url" && url) add(i, words, words);
    if (i.type === "choice") { const is = i.options?.find((x) => fold(x) === fold(words)); if (is) add(i, is, is); }
    if (i.type === "day" && !quoted) { const day = sayDay(words, o.clock, o.now); if (day) add(i, day, words); }
  }
  // An input for a thing: one of each kind is asked for, the one that must be filled in before another.
  for (const kind of new Set(recipe.inputs.map((i) => i.type).filter((t): t is NameKind => NAMED.has(t)))) {
    const of = recipe.inputs.filter((i) => i.type === kind), into = of.find((i) => i.required && !i.default) ?? of[0];
    if (!into) continue;
    const plainName = quoted ? words : words.replace(ARTICLE, "").trim() || words, tries = [words, plainName, plainName.replace(KIND_WORD[kind], "")];
    let found: NamedThing[] = [];
    for (const name of new Set(tries)) if (name) { found = await o.names(kind, name).catch(() => []); if (found.length) break; }
    const first = found[0];
    if (first) add(into, first.value, first.title, found.length > 1 ? { others: found.length } : {});
    else missing ??= { kind, name: plainName };
  }
  if (text) {
    const day = quoted ? undefined : recipe.inputs.find((i) => i.type === "day"), split = day && dayWithin(words, o.clock, o.now);
    // "call Ravi tomorrow" with a day to fill in: the day goes there, and the whole of it could still be the text.
    if (day && split) { meanings.push({ inputs: { [text.name]: split.rest, [day.name]: split.day }, into: text, said: split.rest }); }
    add(text, words, words);
  }
  return { meanings, ...(missing && !meanings.length ? { missing } : {}) };
}

/** What still has to be filled in before it can run. */
export const stillEmpty = (recipe: Recipe, inputs: Readonly<Record<string, string>>): RecipeInput[] => recipe.inputs.filter((i) => i.required && !i.default && !inputs[i.name]);

const cut = (s: string, max: number): string => { const chars = [...s.replace(/\s+/g, " ").trim()]; return chars.length > max ? `${chars.slice(0, max - 1).join("").trimEnd()}…` : chars.join(""); };
const SAID_MAX = 80;
/** The words as the bar shows them, in marks of their own: the ones they came with would close them early. */
export const inMarks = (s: string): string => `“${cut(s, SAID_MAX).replace(/[“”]/g, '"')}”`;

const WORD_FOR: Partial<Record<RecipeInput["type"], string>> = { folder: "folder", path: "file", note: "note", url: "(?:web )?page" };
const safe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The recipe's name with the words in their place: “Add “call Ravi” to today’s log”, “Tidy “Downloads””, else “Name: “words””. */
export function sayTitle(recipe: Pick<Recipe, "title">, m: Pick<Meaning, "into" | "said">): string {
  const said = inMarks(m.said), title = recipe.title.trim();
  if (m.into.type === "text") {
    const put = /^(add|save|write|put)\s+((?:to|in|into|on)\s+\S.*)$/iu.exec(title);
    if (put) return `${put[1]} ${said} ${put[2]}`;
  }
  const word = WORD_FOR[m.into.type];
  if (word) {
    const at = new RegExp(`(^|\\s)(?:a|an|the|my|this)\\s+(?:${word}|${safe(m.into.label.toLowerCase())})(?=$|[\\s,.])`, "iu");
    if (at.test(title)) return title.replace(at, (_all, before: string) => `${before}${said}`);
  }
  return `${title}: ${said}`;
}
