// What "Copy for a bug report" puts on the clipboard: the problem in words, how often and when, and its first time in full,
// with passwords, tokens, keys and e-mail addresses covered. It is a help, never a guarantee, and the view says how many it covered.
import { coverLines, type Range } from "@mini/kit/src/secretCover";

const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}/g;
export const COVER = "[covered]";
const MOST_LINES = 200;

export function covered(text: string): { text: string; count: number } {
  const lines = text.split("\n"), secrets = coverLines(lines);
  let count = 0;
  const out = lines.map((line, i) => {
    const ranges: Range[] = [...(secrets[i] ?? [])];
    for (const m of line.matchAll(EMAIL)) ranges.push([m.index, m.index + m[0].length]);
    ranges.sort((a, b) => a[0] - b[0]);
    let done = "", at = 0;
    for (const [a, b] of ranges) {
      if (b <= at) continue;
      if (a >= at) { done += line.slice(at, a) + COVER; count++; }
      at = b;
    }
    return done + line.slice(at);
  });
  return { text: out.join("\n"), count };
}

export interface Report { words: string; from: string; file: string; line: number | null; times: number; first: string; last: string; text: string; /** The whole file has been read. */ whole: boolean }
export function reportOf(r: Report): { text: string; count: number } {
  const all = r.text.split("\n"), shown = all.length > MOST_LINES ? [...all.slice(0, MOST_LINES), `… ${all.length - MOST_LINES} more lines`] : all;
  const head = covered([r.words, ...(r.from ? [r.from] : [])].join("\n")), body = covered(shown.join("\n"));
  const times = `${r.times.toLocaleString("en-US")} ${r.times === 1 ? "time" : "times"}`;
  const when = !r.first ? "" : r.times === 1 || r.first === r.last ? `, at ${r.first}` : `, first at ${r.first}, last at ${r.last}`;
  return { count: head.count + body.count, text: [head.text, "", `Happened ${r.whole ? "" : "at least "}${times}${when}`, `File: ${r.file}${r.line ? `, line ${r.line.toLocaleString("en-US")}` : ""}`, "", "The first time:", "", body.text, ""].join("\n") };
}
