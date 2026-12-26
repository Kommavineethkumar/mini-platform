// What the words of a question can point at in one table: its columns by any part of their names, and the values in its cells.
import type { Sheet } from "../types";
import { once, wordsOf } from "./cells";
import { ALIKE, COMMON, MEMBERS, PEOPLE, REAL } from "./lexicon";
import { type Hit, plain, type Ref } from "./line";
import { isId, isWho, single, splitName } from "./names";

/** A column of more different things than this (notes, references) is not learned by heart. */
const MOST_LEARNED = 20_000, MOST_WORDS = 7;

interface Vocabulary {
  /** Each column's name: its words in the singular, and those run together ("e-mail" is "email"). */
  names: { col: number; words: string[]; joined: string }[];
  values: Map<string, Hit[]>;
  /** For one word, the values it is a word of. */
  inside: Map<string, Map<number, string[]>>;
}

const vocabulary = (sheet: Sheet): Vocabulary => once(sheet, "vocabulary", () => {
  const names = sheet.columns.map((c, col) => { const words = splitName(c.name).map(single); return { col, words, joined: words.join("") }; });
  const values = new Map<string, Hit[]>(), inside = new Map<string, Map<number, string[]>>();
  sheet.columns.forEach((c, col) => {
    if (c.kind !== "text") return;
    const { labels } = wordsOf(sheet, col);
    if (labels.length > MOST_LEARNED) return;
    for (let i = 1; i < labels.length; i++) {
      const value = labels[i];
      if (value.length > 80) continue;
      const words = plain(value);
      if (!words.length) continue;
      const key = words.join(" "), hits = values.get(key);
      if (words.length <= MOST_WORDS) { if (!hits) values.set(key, [{ col, value }]); else hits.push({ col, value }); }
      for (const w of new Set(words)) {
        let by = inside.get(w);
        if (!by) { by = new Map(); inside.set(w, by); }
        const list = by.get(col);
        if (list) list.push(value); else by.set(col, [value]);
      }
    }
  });
  return { names, values, inside };
});

/** The columns whose whole name these words are. */
export const namedInFull = (sheet: Sheet, words: string[]): number[] => {
  const joined = words.map(single).join("");
  return vocabulary(sheet).names.filter((n) => n.joined === joined && joined).map((n) => n.col);
};
/** The columns with these words somewhere in their name: "date" for "Order date". */
export const namedInPart = (sheet: Sheet, words: string[]): number[] => {
  const some = words.map(single);
  return vocabulary(sheet).names.filter((n) => some.every((w) => n.words.includes(w))).map((n) => n.col);
};

/** Cells that say exactly this. */
export function valueNamed(sheet: Sheet, words: string[]): Extract<Ref, { is: "value" }> | null {
  const { values, inside } = vocabulary(sheet), hits = values.get(words.join(" ")) ?? values.get(words.map(single).join(" "));
  if (!hits) return null;
  // In a column of a few kinds of thing "Food" is Food. Among hundreds of descriptions, "lunch" may well mean "Lunch with Sam" too.
  const loose = words.length === 1 && hits.some((h) => wordsOf(sheet, h.col).folds.length > 60 && (inside.get(words[0])?.get(h.col)?.length ?? 0) > 1);
  return { is: "value", hits, ...(loose ? { doubt: true } : {}) };
}

/** A word that is part of what cells say: "Lin" for "Lin Chen", "coffee" for "Coffee beans" and "Iced coffee". */
export function valueWith(sheet: Sheet, word: string): Extract<Ref, { is: "value" }> | null {
  const { inside } = vocabulary(sheet), by = inside.get(word) ?? inside.get(single(word));
  if (!by || word.length < 2) return null;
  const text = inside.has(word) ? word : single(word), cols = [...by].sort((a, b) => b[1].length - a[1].length), [col, list] = cols[0];
  const doubt = cols.length > 1;
  if (list.length === 1) return { is: "value", hits: cols.map(([c, l]) => ({ col: c, value: l[0] })), ...(doubt ? { doubt } : {}) };
  // "Contains tea" would also find the steak. And two people called Lin are two people.
  const more = wordsOf(sheet, col).folds.filter((f) => f.includes(text)).length !== list.length;
  return { is: "value", hits: [{ col, value: list[0] }], has: text, ...(doubt || more || isWho(sheet, col) ? { doubt: true } : {}) };
}

/** Another word people use for a column, when exactly the columns it could mean say so. */
export function namedAlike(sheet: Sheet, word: string): number[] {
  const w = single(word);
  if (PEOPLE.has(w)) return sheet.columns.flatMap((_, i) => isWho(sheet, i) ? [i] : []);
  const line = ALIKE.find((l) => l.includes(w));
  const alike = line ? vocabulary(sheet).names.filter((n) => n.words.some((x) => line.includes(x)) && !(isId(sheet, n.col) && !/^(email|mail|phone|telephone|mobile)$/.test(w))).map((n) => n.col) : [];
  if (alike.length || !MEMBERS.has(w)) return alike;
  return vocabulary(sheet).names.filter((n) => isWho(sheet, n.col) && n.words.some((x) => /^(name|person|surname)$/.test(x))).map((n) => n.col);
}

/** How many slips (a letter wrong, left out, put in, or two swapped) lie between two words; more than 2 is not counted out. */
export function slips(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let two: number[] = [], one = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const now = [i];
    for (let j = 1; j <= b.length; j++) {
      now[j] = Math.min(one[j] + 1, now[j - 1] + 1, one[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) now[j] = Math.min(now[j], two[j - 2] + 1);
    }
    two = one; one = now;
  }
  return one[b.length];
}
/** Whether `typed` is likely a slip for `meant`. `sure` when it can hardly be another word of its own. */
export function slipped(typed: string, meant: string): "sure" | "maybe" | null {
  if (typed.length < 5 || meant.length < 5 || typed[0] !== meant[0]) return null;
  const n = slips(typed, meant);
  if (n === 0 || n > (typed.length >= 9 ? 2 : 1)) return null;
  return REAL.has(typed) || COMMON.has(typed) || (typed.length < 6 && typed.length === meant.length && [...typed].sort().join("") !== [...meant].sort().join("")) ? "maybe" : "sure";
}

/** A misspelt column or value. */
export function misspelt(sheet: Sheet, word: string): Ref | null {
  const { names, inside } = vocabulary(sheet), w = single(word);
  const near = names.flatMap((n) => { const how = n.words.map((x) => slipped(w, x)).find((s) => s); return how ? [{ col: n.col, how }] : []; });
  if (near.length) return { is: "col", cols: near.map((n) => n.col), ...(near.some((n) => n.how === "maybe") ? { doubt: true } : {}) };
  if (inside.size > 5_000) return null;
  for (const [x, by] of inside) if (slipped(word, x)) { const [col, list] = [...by][0]; return { is: "value", hits: [{ col, value: list[0] }], doubt: true }; }
  return null;
}

