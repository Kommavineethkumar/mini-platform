// What two texts are compared by: their words, their numbers and the web addresses in them. Pure, no imports, linear in the text,
// because it is a stranger's.

/** The digit a decimal digit of any script stands for. Blocks of digits start at a code point that ends in 0 or in 6. */
function digit(c: string): string {
  const cp = c.codePointAt(0) ?? 48;
  if (cp < 128) return c;
  const row = cp & ~15;
  return String(/^\p{Nd}$/u.test(String.fromCodePoint(row)) ? cp - row : cp - row - 6);
}
/** One way of writing: wide and small letters as plain ones, digits of every script as 0 to 9, lower case. */
export const plainly = (s: string): string => s.normalize("NFKC").replace(/\p{Nd}/gu, digit).toLowerCase();

/** 1,200 and 1.200 and 1'200 are one number; 12,5 is 12.5. */
const canonical = (n: string): string => (/^\d{1,3}(?:([.,'’])\d{3})(?:\1\d{3})*$/.test(n) ? n.replace(/\D/g, "") : n.replace(/,/g, ".").replace(/[’']/g, ""));
export const numbersIn = (s: string): Set<string> => new Set((plainly(s).match(/\d+(?:[.,:'’]\d+)*/g) ?? []).map(canonical));

const END = "\\s<>\"“”«»()\\[\\]{}|\\\\";
/** http://…, any other scheme with //, mailto:, www.… */
const LINK = new RegExp(`(?:[a-z][a-z0-9+.-]{1,20}://|mailto:|www\\.)[^${END}]+`, "giu");
const MAIL = new RegExp(`[^${END}@,;:]+@[^${END}@,;:]+\\.[\\p{L}\\p{N}-]{2,}`, "giu");
/** river.example, river.example/p/3: an address without its scheme. "Node.js" looks like one too. */
const HOST = new RegExp(`(?:[\\p{L}\\p{N}][\\p{L}\\p{N}-]*\\.)+\\p{L}{2,}(?:/[^${END}]*)?`, "giu");

/** The web and e-mail addresses in a short text, without scheme and closing punctuation. */
export const addressesIn = (s: string): string[] =>
  [LINK, MAIL, HOST].flatMap((r) => plainly(s).match(r) ?? []).map((a) => a.replace(/^(?:[a-z][a-z0-9+.-]*:(?:\/\/)?)?(?:www\.)?/, "").replace(/[\p{P}\p{S}]+$/u, "")).filter(Boolean);

/** A text without addresses that name themselves as one, and without the brackets and spaces they leave. A bare name like "Node.js" stays. */
export const withoutAddresses = (s: string): string =>
  s.replace(LINK, " ").replace(MAIL, " ").replace(HOST, (h) => (h.includes("/") ? " " : h)).replace(/\(\s*\)|\[\s*\]|<\s*>/g, " ").replace(/\s+([,;:.!?])/g, "$1").replace(/\s+/g, " ").trim();

/** Scripts written without spaces between words: Chinese, Japanese, Thai, Lao, Burmese, Khmer. */
export const UNSPACED = /[\u0e00-\u0eff\u1000-\u109f\u1780-\u17ff\u3040-\u30ff\u31f0-\u31ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff66-\uff9f]/;
export const wordsIn = (s: string): string[] => plainly(s).replace(/['’]s(?![\p{L}\p{N}])/gu, "").match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
