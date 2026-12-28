// How a window of Mini's around a made app says its texts in the app's language (Records, Reports, the team line, "Yours"). The text
// stands in the code in English, in one whole sentence: `say("{0} of {1} are here", 3, 5)`. The list of the window (recordsWords.ts and
// the like) has it in the other languages, and an app carries only its own. A text without a translation stays English.
//
// What a person wrote only ever goes in through `{0}`, never into the text itself, so it is never taken for one of Mini's. A language that
// bends its words by number or gender gets a text that is right beside any: "Rows: {0}". Pure.
import { wordsOf } from "./words";

/** What a window carries of the app's language: its texts by the English ones, and the sentences of a table that cannot keep something. */
export interface Said {
  words: Record<string, string>;
  errors: ReadonlyArray<readonly [string, string]>;
}

/** The texts of one window: `english` with a line break after any bar, and the same number of texts for each language. */
export interface SaidList { english: readonly string[]; said: Readonly<Record<string, string>> }

export const textsOf = (list: string): string[] => list.split(/\|\n?/);

/** A window's texts in the language `code` (language.ts `wordsFor`), or nothing for English and a language without a list. */
export function saidIn({ english, said }: SaidList, code: string): Said | null {
  const own = said[code], kit = wordsOf(code);
  if (!own || !kit) return null;
  const texts = textsOf(own);
  return { words: Object.fromEntries(english.map((en, i) => [en, texts[i] ?? en])), errors: kit.errors };
}

export interface Say {
  /** The text in the app's language, with what goes into it. */
  (text: string, ...put: unknown[]): string;
  /** What went wrong, in the app's language where there are words for it. `$>1` in them is a sentence that is said the same way. */
  why(message: string): string;
  /** "a, b and c", or with `or`. */
  and(list: readonly string[]): string;
  or(list: readonly string[]): string;
  /** Whether the app is in another language: its words have no "a", "an" and "s" to put to them. */
  other: boolean;
}

/** `Say` for the page. Serialised with `toString()`, so nothing outside its body is in reach. */
export function sayer(own: Said | null | undefined): Say {
  const say = ((text: string, ...put: unknown[]) => ((own && Object.hasOwn(own.words, text) && own.words[text]) || text).replace(/\{(\d)\}/g, (_, i) => String(put[Number(i)] ?? ""))) as Say;
  const joined = (type: "conjunction" | "disjunction", word: string) => (list: readonly string[]) => {
    if (own && list.length > 1) try { return new Intl.ListFormat(undefined, { type }).format(list); } catch { return list.join(", "); }
    return list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} ${word} ${list[list.length - 1]}`;
  };
  say.and = joined("conjunction", "and");
  say.or = joined("disjunction", "or");
  say.other = !!own;
  say.why = (message) => {
    if (own && Object.hasOwn(own.words, message)) return say(message);
    for (const [pattern, words] of own?.errors ?? []) {
      const m = new RegExp(pattern).exec(message);
      if (m) return words.replace(/\$(>?)(\d)/g, (_, own, i) => (own ? say.why(m[Number(i)] ?? "") : m[Number(i)] ?? "")).trim().replace(/^./u, (c) => c.toUpperCase());
    }
    return message;
  };
  return say;
}

/** `sayer` for one window, as an expression for the page's script. */
export const sayerSource = (own: Said | null): string => `(${sayer.toString()})(${JSON.stringify(own).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029")})`;
