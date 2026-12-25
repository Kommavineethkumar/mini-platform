// The start of a text that is too long to show whole, cut between characters as a person sees them: an emoji, a flag or a
// letter with its accent is there or it is not, never half of it.
let letters: Intl.Segmenter | null | undefined;
/** Longer than any one character a person types, so a long text is not read past the cut. */
const AHEAD = 64;

/** The start of `s`, at most `max` long, without a character that the cut would split. */
export function headOf(s: string, max: number): string {
  if (s.length <= max) return s;
  if (max <= 0) return "";
  if (letters === undefined) letters = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
  const at = letters ? letters.segment(s.slice(0, max + AHEAD)).containing(max)?.index ?? max : /[\uDC00-\uDFFF]/.test(s.charAt(max)) ? max - 1 : max;
  return s.slice(0, at);
}
