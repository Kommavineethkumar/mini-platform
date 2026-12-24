// Which words of a state line a narrow place shows. A line is a sentence with its reason after it ("Couldn't refresh: the portal did
// not answer."); where the whole has no room, the later parts leave whole, so what is left still reads as a sentence. Pure.

/** Where a line can end: before " · ", a comma, a colon, a semicolon or a full stop that more words follow. */
const ENDS = / · |[,:;.] /g;

/** The line, then what is left of it as its last part leaves, one at a time: the longest first, the first part last. */
export function shorter(text: string): string[] {
  const at = [...text.matchAll(ENDS)].map((m) => m.index).filter((i) => i > 0);
  return [text, ...at.reverse().map((i) => text.slice(0, i))];
}

/** The most of the line that has room; the first part when nothing has, since it says the most in the fewest words. */
export function sayIn(text: string, fits: (words: string) => boolean): string {
  const all = shorter(text);
  return all.find(fits) ?? all[all.length - 1] ?? text;
}
