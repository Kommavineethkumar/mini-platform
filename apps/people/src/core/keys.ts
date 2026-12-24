// What two cards are compared by, and what the list is ordered by. Pure: the worker, the view and the tests all use it.

/** Where the ten digits of a script start, so a number typed in Arabic, Devanagari or Thai digits is the same number. */
const DIGIT_ZEROS = [0x660, 0x6f0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66, 0xe50, 0xff10];

/** The same text with every digit written 0-9. The length does not change, so places in the text stay true. */
export const plainDigits = (s: string): string => s.replace(/[^\P{Nd}0-9]/gu, (ch) => {
  const code = ch.charCodeAt(0);
  const zero = DIGIT_ZEROS.find((z) => code >= z && code < z + 10);
  return ch.length > 1 || zero === undefined ? ch : String(code - zero);
});

/** Letters that are a letter of their own to Unicode but that people write either way. */
const PLAIN: Record<string, string> = { ß: "ss", ø: "o", đ: "d", ł: "l", æ: "ae", œ: "oe", ı: "i", ð: "d", þ: "th", ς: "σ" };

/**
 * Lower case, without accents and invisible characters. Only the accents of U+0300 to U+036F go: the vowel signs of Indic
 * scripts are marks too, and without them two different names would become one.
 */
export function fold(s: string): string {
  if (/^[ -~\s]*$/.test(s)) return s.toLowerCase();
  return s.normalize("NFKC").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]|\p{Cf}/gu, "").replace(/[ßøđłæœıðþς]/g, (ch) => PLAIN[ch] ?? ch).normalize("NFC");
}

/** Emails are compared without case. Dots and "+news" are kept: only Gmail ignores them, and elsewhere they are other people. */
export const emailKey = (s: string): string => s.trim().toLowerCase();

/** Country codes of one and two digits; every other one has three. */
const SHORT_CODE = /^(?:[17]|2[07]|3[0-469]|4[013-9]|5[1-8]|6[0-6]|8[1246]|9[0-58])/;

interface Phone { /** The country code, when the number says it. */ country: string; /** The number inside its country, without the leading 0. */ national: string; ext: string }

/** Takes a phone number apart. */
function phoneOf(s: string): Phone {
  let text = plainDigits(s.slice(0, 200)).replace(/\p{Cf}/gu, "").trim();
  let ext = "";
  const tail = /(?:ext(?:ension|n)?|[x#,;])[\s:=.,]*(\d{1,6})[\s#]*$/i.exec(text);
  // Only after a whole number: "(022) 12,34" is not an extension of 2212.
  if (tail && (tail.index === 0 || text.slice(0, tail.index).replace(/\D/g, "").length >= 7)) { ext = tail[1]; text = text.slice(0, tail.index); }
  let digits = text.replace(/\D/g, "");
  let abroad = /^[^\d+]*\+/.test(text);
  if (!abroad && digits.startsWith("00") && digits.length >= 11) { abroad = true; digits = digits.slice(2); }
  // A country code without its "+": the North American form, or more digits than a number inside a country has.
  if (!abroad && (/^1[2-9]\d\d[2-9]\d{6}$/.test(digits) || (digits.length >= 12 && digits.length <= 15 && !digits.startsWith("0")))) abroad = true;
  if (!abroad) return { country: "", national: digits.length >= 10 ? digits.replace(/^0/, "") : digits, ext };
  const country = SHORT_CODE.exec(digits)?.[0] ?? digits.slice(0, 3);
  // "+44 (0)20 ..." says the 0 that is only dialled at home.
  return { country, national: digits.slice(country.length).replace(/^0/, ""), ext };
}

/**
 * What a phone number is compared by: the number inside its country. "+91 98765 43210", "0091 98765 43210", "098765 43210" and
 * "98765 43210" have one key.
 *
 * The rule: a "+" or "00" is followed by a country code, which is taken off, and so is one leading 0. That is done only when 9
 * digits or more are left; a shorter number is itself and nothing else, so a desk number never matches a whole one. A number with
 * an extension matches only the same number with the same extension: two people share a switchboard, not a desk.
 *
 * Where it is wrong. Too careful: 8-digit countries (Singapore, Denmark) match only when both sides say the country or neither
 * does; a Russian "8 912..." and "+7 912..." do not match; nor does a Chinese mobile written without +86 when it looks like a
 * North American one. Too eager: the same national number in two countries has one key, so `samePhone` also looks at the country.
 */
export function phoneKey(s: string): string {
  const { country, national, ext } = phoneOf(s);
  // "1-800-FLOWERS": too few digits to be a number, so the letters are part of it.
  if (!ext && country + national === s.replace(/\D/g, "") && national.length < 7 && /\p{L}/u.test(s)) return fold(s).replace(/[^\p{L}\p{N}]/gu, "");
  const base = national.length >= 9 || !country ? national : `+${country}${national}`;
  return base || ext ? `${base}${ext ? `x${ext}` : ""}` : "";
}

/** The country code a number says ("91"), or "" when it says none. */
export const phoneCountry = (s: string): string => phoneOf(s).country;

/** One number, as far as can be told: the same key, and not two different countries. */
export function samePhone(a: string, b: string): boolean {
  const key = phoneKey(a);
  if (!key || key !== phoneKey(b)) return false;
  const x = phoneCountry(a), y = phoneCountry(b);
  return !x || !y || x === y;
}

/** The words of a name or a company, folded. An apostrophe does not split a word: "O'Brien" is "obrien". */
export const nameWords = (s: string): string[] => fold(s).replace(/['’ʼ`]/g, "").split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);

/** What a name is compared by: its words in one order, so "Rao, Asha" is "Asha Rao". An initial is not a name: "A. Rao" is another key. */
export const nameKey = (s: string): string => nameWords(s).sort().join(" ");

/**
 * Whether a name key is enough to say who it is: two words, or three characters of a script that writes a whole name as one word
 * (王小明). "Mum" and "Asha" are not, and neither is 妈妈.
 */
export const isFullName = (key: string): boolean => key.includes(" ") || /^[\p{Script=Han}\p{Script=Hangul}]{3,}$/u.test(key);

/** The letter a contact is listed under. Accents go ("Éva" is under E), other scripts keep their own, and the rest is "#". */
export function initialOf(contact: { name: string }): string {
  const first = Array.from(fold(contact.name).trim())[0] ?? "";
  return /\p{L}/u.test(first) ? Array.from(first.toUpperCase())[0] : "#";
}

/** Whether `localeCompare` knows about letters here. The worker's engine may have one that only compares character codes. */
const LOCALE = ((): boolean => {
  try { return "é".localeCompare("f", "en", { sensitivity: "base" }) < 0 && "a".localeCompare("B", "en", { sensitivity: "base" }) < 0; } catch { return false; }
})();

/** Made once: `localeCompare` with options makes one for every two names, which is most of the time a long list takes. */
const COLLATOR = ((): Intl.Collator | null => {
  try { return LOCALE ? new Intl.Collator("en", { sensitivity: "base", numeric: true }) : null; } catch { return null; }
})();

const codes = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Two names in the order of a list. Always the English order, so that the letters of `initialOf` stay together in any language. */
export const compareNames = (a: string, b: string): number =>
  (COLLATOR ? COLLATOR.compare(a, b) : LOCALE ? a.localeCompare(b, "en", { sensitivity: "base", numeric: true }) : 0) || codes(fold(a), fold(b));

/**
 * People in the order of the list: by letter, "#" last, each letter in one run, and as they came where the names are the same.
 * `textOf`: what they are ordered by, when it is not the whole name.
 */
export function byName<T extends { name: string }>(people: readonly T[], textOf: (person: T) => string = (person) => person.name): T[] {
  return people.map((person) => { const name = textOf(person); return { person, name, initial: initialOf({ name }) }; })
    .sort((a, b) => (a.initial === b.initial ? compareNames(a.name, b.name)
      : a.initial === "#" ? 1 : b.initial === "#" ? -1 : compareNames(a.initial, b.initial) || codes(a.initial, b.initial)))
    .map((row) => row.person);
}

/** The key of two cards together, the same for a, b and b, a: a "these are two people" answer, and a connection, are kept under it. */
export const pairKey = (a: string, b: string): string => (a < b ? `${a}|${b}` : `${b}|${a}`);
