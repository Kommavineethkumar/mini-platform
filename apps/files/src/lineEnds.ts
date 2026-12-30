// The ends of lines. A text box holds "\n" only, so what it gives back has lost the "\r\n" of a file made on Windows (or the "\r" of a
// very old Mac). A save puts them back, line by line and on any computer, so that changing one word changes one line of the file.

const END = /\r\n?|\n/g;
/** As a text box holds it. */
export const plainEnds = (text: string): string => (text.includes("\r") ? text.replace(/\r\n?/g, "\n") : text);
/** The same but for the ends of its lines. */
export const sameText = (a: string, b: string): boolean => a === b || ((a.includes("\r") || b.includes("\r")) && plainEnds(a) === plainEnds(b));

function linesOf(text: string): { lines: string[]; ends: string[] } {
  const lines: string[] = [], ends: string[] = [];
  let at = 0;
  for (const m of text.matchAll(END)) { lines.push(text.slice(at, m.index)); ends.push(m[0]); at = m.index + m[0].length; }
  lines.push(text.slice(at));
  return { lines, ends };
}

/** `next`, out of a text box, as it goes over `file`: lines before and after the change keep the end they had, and a new one gets the end most lines have. */
export function keepLineEnds(next: string, file: string): string {
  if (!file.includes("\r")) return next;
  const text = plainEnds(next);
  if (text === plainEnds(file)) return file;
  const was = linesOf(file), now = linesOf(text), a = was.lines.length, b = now.lines.length, most = Math.min(a, b) - 1;
  const count = (end: string) => was.ends.filter((one) => one === end).length, usual = ["\r\n", "\n", "\r"].sort((x, y) => count(y) - count(x))[0] ?? "\n";
  let head = 0, tail = 0;
  while (head < most && was.lines[head] === now.lines[head]) head++;
  while (tail < most - head && was.lines[a - 1 - tail] === now.lines[b - 1 - tail]) tail++;
  // The change can begin or end in the middle of a line, so the line at each side of it keeps its own end too.
  return now.lines.map((line, i) => i === b - 1 ? line : line + ((i <= head ? was.ends[i] : b - 1 - i <= tail ? was.ends[a - 1 - (b - 1 - i)] : undefined) ?? usual)).join("");
}
