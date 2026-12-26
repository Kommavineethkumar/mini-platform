// What differs between ways of writing and not between things said: digits of other scripts, accents, and signs that one letter can be
// written with in two ways. Everything that compares a page's words with others goes through here first. Pure.

/** The zero of each script's own digits; the nine others follow it. */
const ZEROS = [0x0660, 0x06f0, 0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66, 0x0e50, 0x0ed0, 0x1040, 0x17e0, 0xff10] as const;
const DIGITS = new RegExp(`[${ZEROS.map((z) => `\\u${z.toString(16).padStart(4, "0")}-\\u${(z + 9).toString(16).padStart(4, "0")}`).join("")}٫٬٪]`, "g");
/** "१,२९९", "১২০০", "٩٩٫٥٠" with the digits 0 to 9. As long as it was, so a place in one is the same place in the other. */
export const plainDigits = (s: string): string => s.replace(DIGITS, (c) => {
  if (c === "٫") return ".";
  if (c === "٬") return ",";
  if (c === "٪") return "%";
  const code = c.charCodeAt(0), zero = ZEROS.find((z) => code >= z && code <= z + 9) ?? code;
  return String(code - zero);
});

/**
 * Accents and other marks that are left out of many texts: é, ü, å, й, and the vowel points of Arabic and Hebrew. Not the vowel signs of
 * Hindi, Tamil, Bengali, Thai and their like: those are letters, and without them "कम" and "काम" would be one word.
 */
const ACCENTS = /[\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f\u0300-\u036f\u0483-\u0489\u0591-\u05c7\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed]/g;
/** Malayalam's final letters, each also written as its letter with a virama. */
const FINALS: Record<string, string> = { "ൺ": "ണ്", "ൻ": "ന്", "ർ": "ര്", "ൽ": "ല്", "ൾ": "ള്", "ൿ": "ക്" };
/** One spelling for the ways a letter of an Indian script, or of Urdu, is typed. The dot of ज़ and ड़ is left out as often as not. */
const oneSpelling = (s: string): string => s.replace(/[\u093c\u09bc\u0a3c\u0abc\u0b3c\u0cbc\u200b-\u200f\u2060\ufeff]/g, "").replace(/ँ/g, "ं").replace(/ঁ/g, "ং").replace(/[ൺൻർൽൾൿ]/g, (c) => FINALS[c] ?? c).replace(/ي/g, "ی").replace(/ك/g, "ک").replace(/ۓ/g, "ئے");
/** A page's line with its digits as 0 to 9 and one spelling for its letters, and nothing else changed. */
export const nativeSpelling = (s: string): string => { const d = plainDigits(s); return /[\u0600-\u06ff\u0900-\u0d7f]/.test(d) ? oneSpelling(d.normalize("NFC")) : d; };
/** Letters as they are compared: no case, no accents, one kind of digit, one spelling. NFKD, so its length is its own. */
export const foldLetters = (s: string): string => oneSpelling(plainDigits(s.normalize("NFKD").replace(ACCENTS, "")).toLowerCase());

/** A letter, a digit, or a sign that belongs to the letter before it: whatever a word is made of. */
export const IN_WORD = String.raw`[\p{L}\p{M}\p{N}]`;
