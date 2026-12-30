// Scripts written without a space between words: Chinese, Japanese, Thai and their neighbours. There a line ends anywhere, so the next
// one goes on without a space. Korean has spaces, and is not one of them. Pure.
const LETTER = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\u30fc]/u;
/** Their full stops, commas and brackets. */
const SIGN = /[\u3001-\u301f\u30fb\uff01-\uff0f\uff1a-\uff1f\uff3b-\uff3d\uff5b-\uff65]/;

/** Whether a line that ends in `a` goes straight on in the next, which begins with `b`. A word in Latin letters keeps its space. */
export function goesStraightOn(a: string, b: string): boolean {
  const x = LETTER.test(a), y = LETTER.test(b);
  return (x && (y || SIGN.test(b))) || (y && SIGN.test(a)) || (SIGN.test(a) && SIGN.test(b));
}
/** The last character of a text, whole. */
export const lastOf = (s: string): string => /[\ud800-\udbff]?[\s\S]$/.exec(s)?.[0] ?? "";
export const firstOf = (s: string): string => String.fromCodePoint(s.codePointAt(0) ?? 32);
