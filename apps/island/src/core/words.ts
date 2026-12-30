/** Scripts written without spaces between words. */
const JOINED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
/** Letters about twice as wide as a Latin one. */
const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff01-\uff60]/gu;

/** One run of text without a space in it, as its words; closing marks stay with the word before them. */
function parts(run: string): string[] {
  if (!JOINED.test(run) || typeof Intl.Segmenter !== "function") return [run];
  const out: string[] = [];
  for (const s of new Intl.Segmenter(undefined, { granularity: "word" }).segment(run)) {
    if (s.isWordLike || !out.length) out.push(s.segment); else out[out.length - 1] += s.segment;
  }
  return out;
}
/** The words of a text, each with the space that follows it, so they can be put one after the other as they are. */
export const wordsOf = (text: string): string[] => text.split(/\s+/).filter(Boolean).flatMap((run) => { const p = parts(run); p[p.length - 1] += " "; return p; });

/** How much room a word takes, counted in Latin letters. */
const room = (w: string): number => w.length + (w.match(WIDE)?.length ?? 0);
/** Index of the first word of the tail that fits in `max` letters (so words keep their index as the tail slides). */
export function tailStart(words: readonly string[], max: number): number {
  // The space after the last word takes no room.
  let len = -1, i = words.length;
  while (i > 0) {
    const add = room(words[i - 1]);
    if (len + add > max && i < words.length) break;
    len += add; i--;
  }
  return i;
}
