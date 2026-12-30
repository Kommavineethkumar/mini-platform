// One line of a text, as a search shows it, and whether a place in it is a whole word. Pure, and also in the thread a pattern looks in.
const SNIPPET = 180, LEAD = 40;

/** The line shortened to fit a result row, with the match positions moved to fit. */
export function snippet(lineText: string, matches: [number, number][]): { text: string; ranges: [number, number][] } {
  const indent = lineText.length - lineText.trimStart().length;
  let from = indent, lead = "";
  const first = matches[0]?.[0] ?? indent;
  if (first - indent > LEAD && lineText.length - indent > SNIPPET) { from = first - LEAD; lead = "…"; }
  const to = Math.min(lineText.length, from + SNIPPET);
  const text = lead + lineText.slice(from, to).trimEnd() + (to < lineText.length ? "…" : "");
  const ranges: [number, number][] = [];
  for (const [s, e] of matches) if (s >= from && s < to) ranges.push([s - from + lead.length, Math.min(e, to) - from + lead.length]); // a long one as far as it shows
  return { text, ranges };
}

const LETTER_BEFORE = /[\p{L}\p{N}\p{M}_]$/u, LETTER_AFTER = /^[\p{L}\p{N}\p{M}_]/u;
/** Whether a word goes on across this place. What was typed may begin or end with a sign ("$cost", "f("): that end is always a whole one. */
const joined = (line: string, at: number): boolean => LETTER_BEFORE.test(line.slice(Math.max(0, at - 2), at)) && LETTER_AFTER.test(line.slice(at, at + 2));
/** Whether [from, to) is not part of a longer word. */
export const standsAlone = (line: string, from: number, to: number): boolean => !(joined(line, from) || joined(line, to));
