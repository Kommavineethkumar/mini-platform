// Does a post mention a word? What a person writes and what a site sends are brought to one plain form, and then compared as text: no
// pattern is ever made from either, so nothing in them can act as one, and the work is linear in the text. Pure.
//
// * Whole words: "art" is not in "party". Case and accents do not matter, and a possessive or a simple plural does not either.
// * Chinese, Japanese, Thai, Lao, Khmer and Burmese are written without spaces, so there a word is found inside the running text. Two
//   things tell its edges all the same: a word in katakana is not found inside a longer one (パン is not in パンダ), and a letter that
//   carries a mark is not cut from it.
// * Tamil and Korean put their endings on the word itself. A word is found with the common ones ("காவேரி" in "காவேரியில்").
import { hash } from "./hash";
import { plainly } from "./words";

const CJK = "\\u3005-\\u3007\\u3040-\\u30fa\\u30fc-\\u30ff\\u31f0-\\u31ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\u{20000}-\\u{323af}";
const SOUTH_EAST = "\\u0e01-\\u0e3a\\u0e40-\\u0eff\\u1000-\\u1049\\u1050-\\u109f\\u1780-\\u17d3";
/** A run of one kind of writing: with no spaces between its words, or with. */
const RUN = new RegExp(`[${CJK}]+|[${SOUTH_EAST}]+|(?:(?![${CJK}${SOUTH_EAST}])[\\p{L}\\p{M}\\p{N}])+`, "gu");
const IN_CJK = new RegExp(`^[${CJK}]`, "u"), IN_SOUTH_EAST = new RegExp(`^[${SOUTH_EAST}]`, "u");
const KATAKANA = /^[\u30a1-\u30fa\u30fc-\u30ff\u31f0-\u31ff]$/;
/** Vowels of Thai and Lao that are written before the letter they belong to. */
const BEFORE = /^[\u0e40-\u0e44\u0ec0-\u0ec4]$/;

const LETTERS: Record<string, string> = { ß: "ss", æ: "ae", œ: "oe", ø: "o", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i" };
/** Letters without their accents. The marks of other scripts are part of the word (Tamil, Hindi, Arabic vowels) and stay. */
const unaccented = (s: string): string =>
  s.normalize("NFD").replace(/([\p{Script=Latin}\p{Script=Greek}])[\u0300-\u036f]+/gu, "$1").replace(/\u0435\u0308/g, "\u0435").normalize("NFC").replace(/[ßæœøłđðþı]/g, (c) => LETTERS[c] ?? c);

/** A text as words with one space between them and around them: " the limpet that goes home ". What words are looked for in. */
export function formOf(text: string): string {
  let s = plainly(text.replace(/[\u200b-\u200f\u2060\ufeff\u00ad]/g, ""));
  // biome-ignore lint/suspicious/noControlCharactersInRegex: every ASCII character, the control ones too
  if (!/^[\u0000-\u007f]*$/.test(s)) s = unaccented(s);
  s = s.replace(/['\u2019]s(?![\p{L}\p{N}])/gu, "");
  const out = [" "];
  let end = 0, last = "";
  for (const m of s.matchAll(RUN)) {
    let run = m[0];
    const from = m.index, to = from + run.length;
    // A letter alone that names something with its sign: C++, C#, F#.
    if (/^[a-z]$/.test(run)) { if (s.startsWith("++", to)) run += "++"; else if (s[to] === "#") run += "#"; }
    // 東京 五輪 and 東京・五輪 are one run of words, as they are without the space. In katakana the space parts two words.
    if (last && IN_CJK.test(last) && IN_CJK.test(run) && /^[\s\u30fb]*$/.test(s.slice(end, from)) && !(KATAKANA.test(last.slice(-1)) && KATAKANA.test(run[0] ?? ""))) out.pop();
    out.push(run, " ");
    last = run;
    end = to;
  }
  return out.join("");
}

const list = (s: string): string[] => s.split(" ");
/** Endings of a Tamil noun. Before some words an ending in ை or ு doubles the next consonant, and that is written here. */
const tamil = (parts: string) => new Set(list(parts.normalize("NFC")).flatMap((e) => (/[\u0bc8\u0bc1]$/.test(e) ? [e, `${e}\u0b95\u0bcd`, `${e}\u0b9a\u0bcd`, `${e}\u0ba4\u0bcd`, `${e}\u0baa\u0bcd`] : [e])));
/** For a word that ends in a vowel; in a bare consonant, whose dot falls away; and in ம். */
const TAMIL_VOWEL = tamil("யை யின் யில் யிலும் யிலிருந்து யிலுள்ள யால் யுடன் யோடு யும் யிடம் யுக்கு க்கு க்கும் க்காக வை வின் வில் விலும் விலிருந்து வால் வுடன் வும் வுக்கு விடம் கள் களை களின் களில் களுக்கு களும் க்கள் க்களை க்களின் க்களில்");
const TAMIL_DOT = tamil("் ை ின் ில் ிலும் ிலிருந்து ிலுள்ள ால் ுடன் ோடு ும் ிடம் ுக்கு ுக்கும் ுக்காக ிற்கு ்கள் ்களை ்களின் ்களில் ்களுக்கு");
const TAMIL_M = tamil("ம் மும் த்தை த்தின் த்தில் த்திலும் த்திலிருந்து த்தால் த்துடன் த்துக்கு த்திற்கு த்திற்கும் ங்கள் ங்களை ங்களின் ங்களில் ங்களுக்கு");
const KOREAN = list("은 는 이 가 을 를 의 에 에서 에게 에는 에도 와 과 도 만 로 으로 까지 부터 들 들이 들은 들을 들의");
/** English words whose -s makes another word. */
const NOT_PLURAL = new Set(list("custom good mean thank wale jame athen brussel"));

/** What a word may end in, and how much of it stays the same before that. "" is the word as it is. */
function endings(form: string): { stem: string; ends: Set<string> } {
  const last = form.slice(form.lastIndexOf(" ") + 1), as = (cut: number, ends: Iterable<string>) => ({ stem: form.slice(0, form.length - cut), ends: new Set(ends) });
  if (/^[a-z]{3,}$/.test(last)) {
    if (/[^aeiou]y$/.test(last) && last.length > 3) return as(1, ["y", "ies"]);
    if (/(?:ch|sh|x)$/.test(last)) return as(0, ["", "es"]);
    if (last.length > 3 && !/[sz]$/.test(last) && !NOT_PLURAL.has(last)) return as(0, ["", "s"]);
  }
  if (/^[\u0b80-\u0bff]{3,}$/.test(last)) {
    if (last.endsWith("\u0bae\u0bcd")) return as(2, TAMIL_M);
    return last.endsWith("\u0bcd") ? as(1, TAMIL_DOT) : as(0, ["", ...TAMIL_VOWEL]);
  }
  if (/^[\uac00-\ud7a3]{2,}$/.test(last)) return as(0, ["", ...KOREAN]);
  return as(0, [""]);
}

/** A word ready to be looked for. `key` is the same for every way of writing it. */
export interface Needle { key: string; stem: string; ends: ReadonlySet<string>; /** Its first and its last run are in a script without spaces. */ open: readonly [boolean, boolean] }

const unspaced = (run: string): boolean => IN_CJK.test(run) || IN_SOUTH_EAST.test(run);
export function needleOf(text: string): Needle {
  const form = formOf(text).trim(), runs = form.split(" "), { stem, ends } = endings(form);
  return { key: `w${hash(form)}`, stem, ends, open: [unspaced(runs[0] ?? ""), unspaced(runs[runs.length - 1] ?? "")] };
}

/** `form` is a text as `formOf` makes it. */
export function mentions(form: string, n: Needle): boolean {
  if (!n.stem) return false;
  const first = n.stem[0] ?? "", final = n.stem[n.stem.length - 1] ?? "";
  for (let at = form.indexOf(n.stem); at >= 0; at = form.indexOf(n.stem, at + 1)) {
    const before = form[at - 1] ?? " ", to = at + n.stem.length, after = form[to] ?? " ";
    if (n.open[0] ? BEFORE.test(before) || (KATAKANA.test(first) && KATAKANA.test(before)) : before !== " ") continue;
    if (n.open[1]) {
      if (/^\p{M}$/u.test(after) || (KATAKANA.test(final) && KATAKANA.test(after))) continue;
      return true;
    }
    const space = form.indexOf(" ", to);
    if (n.ends.has(form.slice(to, space < 0 ? form.length : space))) return true;
  }
  return false;
}

/** Characters of a word or phrase. */
export const WORD_MAX = 60;
/** Why a word cannot be used, in words, or null when it can. */
export function wordProblem(text: string): string | null {
  const form = formOf(text).trim();
  if (!form) return "Write a word with letters or numbers in it.";
  if (text.length > WORD_MAX) return `Write at most ${WORD_MAX} characters.`;
  if (unspaced(form) && [...form].length < 2) return "One character is part of many words. Write at least two.";
  if ([...form].length < 2) return "One letter is in almost every post. Write at least two.";
  return null;
}
