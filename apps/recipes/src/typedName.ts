// Which recipe the words typed in Mini's bar begin with, and which words are left for it: "log call with Ravi" is "Add to today’s
// log" and "call with Ravi". A recipe is named by its title, whole or by the words that matter, in any order, and by the other words
// people have for its first one (gallery.ts). Pure.
import type { Recipe, RecipeInput } from "./core";
import { SMALL, otherWords, plain } from "./gallery";

export interface Word { text: string; from: number; to: number }
const WORD = /[\p{L}\p{N}\p{M}]+(?:['’ʼ\-‐-][\p{L}\p{N}\p{M}]+)*/gu;
export const fold = (s: string): string => plain(s).replace(/['’ʼ\-‐]/g, "");
/** The words of a text and where each stands. Quotes, signs and emoji are between them. */
export const wordsAt = (s: string): Word[] => [...s.matchAll(WORD)].map((m) => ({ text: fold(m[0]), from: m.index, to: m.index + m[0].length })).filter((w) => w.text);

const small = (w: string): boolean => SMALL.has(w) || w === "up";
/** The same word, or its plural: "todays" is how "today’s" reads without its mark. */
const same = (a: string, b: string): boolean => a === b || `${a}s` === b || `${b}s` === a;

/** Words for the thing a recipe takes: left out of its name when that thing is named instead ("tidy downloads"). */
const THINGS: ReadonlySet<string> = new Set("folder folders file files note notes task tasks event events meeting meetings page pages checklist".split(" "));

/** Short names for ready-made ones that nobody calls by their whole title. */
const SHORT: Readonly<Record<string, readonly string[]>> = { "daily-log": ["add to log", "log"] };
/** "log in" and "log out" are something else. */
const NOT_AFTER_LOG: ReadonlySet<string> = new Set(["in", "out", "off", "on", "into", "onto", "file", "files"]);

/** Scripts that write words without spaces between them. */
const GLUED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}ー]$/u;

/** 3: its whole name. 2: every word of it but the thing it takes. 1: at least two words and half of it. */
export type Rank = 1 | 2 | 3;
export interface Named { recipe: Recipe; rank: Rank; /** What follows its name, as typed. */ rest: string; /** Named by one word only. */ short: boolean }

/** What is known of a recipe's name, worked out once for a list. */
interface Name { words: string[]; matter: string[]; core: string[]; bare: string }
const namesKept = new WeakMap<Recipe, { title: string; name: Name }>();
function nameOf(r: Recipe): Name {
  const kept = namesKept.get(r);
  if (kept?.title === r.title) return kept.name;
  const words = wordsAt(r.title).map((w) => w.text), said = words.filter((w) => !small(w)), matter = said.length ? said : words;
  const takes = r.inputs.some((i) => TAKES.has(i.type)), left = takes ? matter.filter((w) => !THINGS.has(w)) : matter;
  const name = { words, matter, core: left.length ? left : matter, bare: r.title.trim().toLowerCase() };
  namesKept.set(r, { title: r.title, name });
  return name;
}
const TAKES: ReadonlySet<RecipeInput["type"]> = new Set(["folder", "path", "note", "task", "event", "url"]);

/** Its whole name, word for word but for the small ones: where it ends in the typed words, or -1. */
function whole(typed: readonly Word[], names: readonly string[]): number {
  const want = names.filter((w) => !small(w)), list = want.length ? want : names;
  if (!list.length) return -1;
  let at = 0;
  for (const [i, w] of typed.entries()) {
    if (!same(w.text, list[at] as string)) { if (small(w.text)) continue; return -1; }
    if (++at < list.length) continue;
    // "Sweep up": a small word at its end is part of the name too.
    const end = want.length ? names.slice(names.lastIndexOf(want[want.length - 1] as string) + 1) : [];
    return end.length && end.every((x, k) => typed[i + 1 + k]?.text === x) ? i + end.length : i;
  }
  return -1;
}

/** The most of its name that the typed words begin with, in any order. */
function part(typed: readonly Word[], name: Name): { last: number; found: Set<number> } | null {
  const found = new Set<number>();
  let last = -1;
  const first = typed[0], pair = first && typed[1] ? `${first.text} ${typed[1].text}` : "";
  const others = first ? otherWords(first.text) : [], paired = pair ? otherWords(pair) : [];
  for (let i = 0; i < typed.length; i++) {
    const w = (typed[i] as Word).text;
    let n = name.matter.findIndex((x, k) => !found.has(k) && same(w, x)), took = 0;
    // "clean up downloads", "organise downloads": another word for its first one.
    if (n < 0 && i === 0) { n = name.matter.findIndex((x) => paired.includes(x)); if (n >= 0) took = 1; else n = name.matter.findIndex((x) => others.includes(x)); }
    if (n >= 0) { found.add(n); i += took; last = i; } else if (!small(w)) break;
  }
  return last < 0 ? null : { last, found };
}

function after(typed: string, words: readonly Word[], last: number): string {
  const rest = typed.slice((words[last] as Word).to), open = /^\s*["“”„«‘']/u.test(typed);
  return (open ? rest.replace(/^\s*["“”»’']/u, "") : rest).trim();
}

/** What is typed for `recipe`, or null when the words do not begin with its name. */
export function namedBy(typed: string, words: readonly Word[], recipe: Recipe): Named | null {
  const name = nameOf(recipe);
  const got = (rank: Rank, last: number): Named => ({ recipe, rank, rest: after(typed, words, last), short: last === 0 });
  if (!name.words.length) return name.bare && typed.trim().toLowerCase().startsWith(name.bare) ? { recipe, rank: 3, rest: typed.trim().slice(name.bare.length).trim(), short: true } : null;
  const all = whole(words, name.words);
  if (all >= 0) return got(3, all);
  if (GLUED.test(name.bare) && typed.trim().toLowerCase().startsWith(name.bare)) return { recipe, rank: 3, rest: typed.trim().slice(name.bare.length).trim(), short: false };
  if (recipe.builtin) for (const s of SHORT[recipe.id] ?? []) {
    const said = whole(words, s.split(" "));
    if (said > 0) return got(3, said);
    if (words[0] && (said === 0 || otherWords(words[0].text).includes(s)) && !NOT_AFTER_LOG.has(words[1]?.text ?? "")) return got(3, 0);
  }
  const some = part(words, name);
  if (!some) return null;
  const core = name.core.filter((w) => [...some.found].some((n) => name.matter[n] === w)).length;
  if (core === name.core.length) return got(2, some.last);
  // Half a name counts only from its first word on: "what is …" is a question, though a recipe's name has those words.
  return core >= 2 && core * 2 >= name.core.length && some.found.has(0) ? got(1, some.last) : null;
}

// A list is long and this is looked at after every pause in typing, so what cannot be named by the words is left out by a plain
// look at its letters before its name is taken apart.
const PLAIN = /^[\x20-\x7e]*$/;
const hays = new WeakMap<Recipe, { title: string; hay: string }>();
const hayOf = (r: Recipe): string => {
  const kept = hays.get(r);
  if (kept?.title === r.title) return kept.hay;
  const hay = PLAIN.test(r.title) ? r.title.toLowerCase().replaceAll("'", "").replaceAll("-", "") : fold(r.title);
  hays.set(r, { title: r.title, hay });
  return hay;
};
const stem = (w: string): string => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w);
/** The letters one of which a name must have to be named by these words. */
function lettersOf(words: readonly Word[]): string[] {
  const at = words.findIndex((w) => !small(w.text)), first = words[Math.max(0, at)]?.text ?? "", pair = words[1] ? `${words[0]?.text} ${words[1].text}` : "";
  return [...new Set([first, ...otherWords(first), ...(pair ? otherWords(pair) : [])].filter(Boolean).map(stem))];
}
const mayName = (r: Recipe, typed: string, letters: readonly string[]): boolean => {
  const hay = hayOf(r);
  return letters.some((l) => hay.includes(l)) || (!PLAIN.test(r.title) && typed.startsWith(r.title.trim().toLowerCase()));
};

/** The recipes the typed words begin with: those named best, the longest name first. */
export function namedRecipes(recipes: readonly Recipe[], typed: string): Named[] {
  const words = wordsAt(typed);
  if (!typed.trim()) return [];
  const letters = lettersOf(words), low = typed.trim().toLowerCase();
  const all = recipes.flatMap((r) => (mayName(r, low, letters) ? namedBy(typed, words, r) ?? [] : []));
  const best = Math.max(0, ...all.map((n) => n.rank));
  // Named in full and named but for the thing it takes are both a name; half a name is one only where there is no better.
  return all.filter((n) => (best >= 2 ? n.rank >= 2 : true)).sort((a, b) => b.rank - a.rank || a.rest.length - b.rest.length || Number(!!a.recipe.builtin) - Number(!!b.recipe.builtin));
}

/** For "run …": recipes whose name has every typed word, the last one perhaps still being typed. */
export function holdsAll(title: string, words: readonly Word[]): boolean {
  if (PLAIN.test(title)) { const low = title.toLowerCase().replaceAll("'", "").replaceAll("-", ""); if (!words.every((w) => low.includes(stem(w.text)))) return false; }
  const names = wordsAt(title).map((w) => w.text), last = words.length - 1;
  return words.length > 0 && words.every((w, i) => names.some((n) => same(n, w.text) || (i === last && n.startsWith(w.text))));
}

/** The words in their quotes, without them. */
export function unquote(s: string): string {
  const t = s.replace(/^(?:[:,;]|[-–—](?=\s))+\s*/u, "").trim(), m = /^(["“”„«‘'])(.*)(["“”»’'])$/su.exec(t);
  return m && !/["“”«»]/u.test(m[2] ?? "") && (m[2] ?? "").trim() ? (m[2] ?? "").trim() : t;
}
