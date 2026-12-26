// How long a list of files one run takes. What a run reads and writes is cut at 20,000 characters (core.ts), and a note or a file
// that says "all of them" must not lose the end of a list, or half a path, in silence. So a list that is longer is refused before
// anything runs, in words that say how to do all of it: the first part now, the rest after it. Pure.

export const LONG_LINES_MOST = 1000;
/** Characters, each line with room for the mark a list puts in front of it: what one text step can hold (textList.ts `TEXT_MOST`). */
const LONG_TEXT_MOST = 18_000, MARK = 8;

export function checkLength(label: string, text: string): void {
  if (text.length * (MARK + 1) <= LONG_TEXT_MOST) return; // even with one character on each line
  const lines = text.split(/\r\n?|\n/).filter((l) => l.trim());
  let size = 0, fit = 0;
  for (const l of lines) { size += l.trim().length + MARK; if (size > LONG_TEXT_MOST || fit === LONG_LINES_MOST) break; fit++; }
  if (fit === lines.length) return;
  const n = (x: number) => x.toLocaleString("en-US"), rest = lines.length - fit;
  throw new Error(fit ? `${label}: ${n(lines.length)} lines are more than one run takes. Run it with the first ${n(fit)}, then with the other ${n(rest)}. Nothing ran.` : `${label}: the first line is too long.`);
}
