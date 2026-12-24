// Is it here already? (Labs, Board's own `labsHereAlready` setting, off by default): which tasks on the board have a title that
// means nearly the same as the one being typed. Pure, and worked out on this device from the words alone.
//
// It would rather miss one than cry wolf: the same words in any order, one word more in a longer title, or one slip of the
// pen. Numbers must be the same ("Week 12" is not "Week 13"), and so must the words that turn a title round ("off", "not").
import type { Task } from "./core";

/** How many are shown. */
export const HERE_MAX = 3;
/** A finished task still counts for this long after it last changed (a board keeps no finish time). */
export const HERE_DONE_MS = 14 * 86_400_000;
/** On a bigger board the longest unchanged tasks are left out, so a keystroke never waits. */
export const HERE_TASKS = 4000;

/** A title, ready to compare. */
export interface Words {
  /** All of it without spaces: "log in" and "login" are the same. */
  joined: string;
  words: ReadonlySet<string>;
  /** Numbers, versions, single letters and the words that turn a title round. */
  exact: ReadonlySet<string>;
  /** Pairs of characters, from scripts that put no spaces between words. */
  pairs: ReadonlySet<string>;
}
export interface Here { task: Task; done: boolean }
export interface HereIndex { rows: readonly { task: Task; done: boolean; words: Words }[]; /** Titles already worked out, for the next time the board is read. */ known: ReadonlyMap<string, Words> }

/** Words that say little by themselves, in the languages that write them apart. */
const SMALL = new Set(("a an the to for of on in at and or with from by into our my your we i its is be are this that these please some "
  + "de la el los las un una y para le les des du et une der die das und ein eine zu il lo gli e di o as do da").split(" "));
const TURNS = new Set("off out down not no non without undo dont cant cannot never wont isnt doesnt didnt".split(" "));
/** Different words for the same doing. */
const SAME: Readonly<Record<string, string>> = { create: "make", write: "make", draft: "make", prepare: "make", repair: "fix", resolve: "fix", solve: "fix", phone: "call", ring: "call", purchase: "buy" };
const LETTERS: Readonly<Record<string, string>> = { ß: "ss", æ: "ae", œ: "oe", ø: "o", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i" };
/** Han, kana, Thai, Lao, Khmer, Burmese: no spaces between words. */
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}ー]+/gu;
/** 三月, 第二, 十号: a number written in characters, by what stands beside it. */
const HAN_NUMBER = /第[〇零一二三四五六七八九十百千]+|[〇零一二三四五六七八九十百千]+(?=[月日号號周週年季期章回])/gu;

/** Case, accents (not the vowel signs that make other scripts readable), wide letters and quotes no longer matter. */
function fold(title: string): string {
  return title.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").normalize("NFKC").replace(/[ßæœøłđðþı]/g, (c) => LETTERS[c] ?? c).replace(/['’ʼ`]/g, "").replace(/\be-(?=mail)/g, "e")
    .replace(/(\p{L})(\+\+|#)/gu, (_, letter: string, sign: string) => letter + (sign === "#" ? "sharp" : "plusplus"));
}

/** "Reports", "reporting" and "reported" are "report". Only plain Latin words, and never down to nothing. */
export function stem(word: string): string {
  if (!/^[a-z]{4,}$/.test(word) || word === "news") return word;
  let w = word;
  if (/ies$/.test(w) && w.length > 4) w = `${w.slice(0, -3)}y`;
  else if (/(?:s|x|z|ch|sh)es$/.test(w)) w = w.slice(0, -2);
  else if (/[^siu]s$/.test(w)) w = w.slice(0, -1);
  const cut = w.endsWith("eed") ? undefined : /^(.*[aeiouy].*?)(?:ing|ed)$/.exec(w)?.[1];
  if (cut && cut.length > 2) w = /([^aeiouylsz])\1$/.test(cut) ? cut.slice(0, -1) : cut;
  return w.length > 3 && w.endsWith("e") ? w.slice(0, -1) : w;
}
/** Words that turn a title round in any of their forms: "stopped", "disabling". */
const TURN_STEMS = new Set(["stop", "disable"].map(stem));
const SAME_STEM = new Map(Object.entries(SAME).map(([from, to]) => [stem(from), stem(to)]));

export function wordsOf(title: string): Words {
  const text = fold(title), exact = new Set<string>(), pairs = new Set<string>(), all: string[] = [];
  for (const m of text.match(HAN_NUMBER) ?? []) exact.add(m);
  for (const run of text.match(UNSPACED) ?? []) {
    const c = [...run];
    if (c.length === 1) pairs.add(run);
    for (let i = 1; i < c.length; i++) pairs.add(`${c[i - 1]}${c[i]}`);
  }
  for (const w of text.replace(UNSPACED, " ").match(/\p{N}+(?:[.,:/-]\p{N}+)+|[\p{L}\p{M}\p{N}]+/gu) ?? []) all.push(w);
  const words = new Set<string>();
  for (const w of all) {
    if (/\p{N}/u.test(w) || TURNS.has(w)) exact.add(w);
    else if (!SMALL.has(w)) {
      const s = stem(w);
      // One letter by itself says which one, as a number does: "Plan B", "Vitamin D".
      if (/^[a-z]$/.test(w) || TURN_STEMS.has(s)) exact.add(s);
      else words.add(SAME_STEM.get(s) ?? s);
    }
  }
  // Nothing but small words: they are all there is to go by.
  if (!words.size && !pairs.size && !exact.size) for (const w of all) words.add(w);
  return { joined: text.replace(/[^\p{L}\p{M}\p{N}]+/gu, ""), words, exact, pairs };
}

const same = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => a.size === b.size && [...a].every((x) => b.has(x));
const shared = (a: ReadonlySet<string>, b: ReadonlySet<string>): number => { let n = 0; for (const x of a) if (b.has(x)) n++; return n; };
/** Two letters swapped ("recieve") or a double one written once ("adress"), in a word of six letters or more. Any other letter can make another word. */
function slip(a: string, b: string): boolean {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length < 5 || long.length < 6 || long.length - short.length > 1) return false;
  let i = 0;
  while (i < short.length && short[i] === long[i]) i++;
  if (short.length !== long.length) return long[i] === long[i - 1] && short.slice(i) === long.slice(i + 1);
  return short[i] === long[i + 1] && short[i + 1] === long[i] && short.slice(i + 2) === long.slice(i + 2);
}

/** How alike two titles are, from 0 (not the same thing) to 1 (the same words). */
export function alike(a: Words, b: Words): number {
  if (a.joined.length > 2 && a.joined === b.joined) return 1;
  if (!same(a.exact, b.exact)) return 0;
  if (a.pairs.size || b.pairs.size) {
    if (!a.pairs.size || !b.pairs.size || !same(a.words, b.words)) return 0;
    const n = (2 * shared(a.pairs, b.pairs)) / (a.pairs.size + b.pairs.size);
    return n >= 0.75 ? n : 0;
  }
  const n = shared(a.words, b.words), least = Math.min(a.words.size, b.words.size), most = Math.max(a.words.size, b.words.size);
  if (!n) return 0;
  if (n === most) return 1;
  // All of the shorter title is in the longer one, which says a third more at most.
  if (n === least) return n > 1 && n / most >= 2 / 3 ? n / most : 0;
  if (n > 1 && a.words.size === b.words.size && n === most - 1) {
    const [x] = [...a.words].filter((w) => !b.words.has(w)), [y] = [...b.words].filter((w) => !a.words.has(w));
    return x !== undefined && y !== undefined && slip(x, y) ? 0.9 : 0;
  }
  return 0;
}

/** The tasks to look among: every open one, and what was finished lately. */
export function hereIndex(tasks: readonly Task[], doneColumn: string | undefined, now: number, before?: HereIndex): HereIndex {
  const rows: HereIndex["rows"][number][] = [], known = new Map<string, Words>();
  let from = tasks.filter((t) => t.column !== doneColumn || t.updatedAt >= now - HERE_DONE_MS);
  if (from.length > HERE_TASKS) from = [...from].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, HERE_TASKS);
  for (const task of from) {
    const words = known.get(task.title) ?? before?.known.get(task.title) ?? wordsOf(task.title);
    known.set(task.title, words);
    rows.push({ task, done: task.column === doneColumn, words });
  }
  return { rows, known };
}

/** Up to three of them, open ones first, then the nearest, then the last changed. */
export function hereAlready(index: HereIndex, typed: string): Here[] {
  const words = wordsOf(typed);
  if (!words.joined) return [];
  const found = index.rows.flatMap(({ task, done, words: w }) => { const n = alike(words, w); return n ? [{ task, done, n }] : []; });
  return found.sort((a, b) => Number(a.done) - Number(b.done) || b.n - a.n || b.task.updatedAt - a.task.updatedAt).slice(0, HERE_MAX).map(({ task, done }) => ({ task, done }));
}

/** What a screen reader hears when the finding changes. `where` is said of the first of them. */
export function hereWords(found: readonly Here[], where: string): string {
  const [first] = found;
  if (!first) return "";
  return found.length === 1 ? `A task here may be the same: ${first.task.title}. ${where}.` : `${found.length} tasks here may be the same. The nearest is ${first.task.title}. ${where}.`;
}
