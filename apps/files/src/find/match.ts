// Find in the open file: where the words are. Pure. Capitals do not matter, as in Files' search over the folder.

/** More than this many are not marked: the count then reads "2,000+". */
export const MAX_FOUND = 2000;

const fold = (text: string): string => text.toLowerCase().replace(/ς/g, "σ");

/** Where `query` stands in `text`, first to last and never overlapping, as [start, end) in `text` itself. One more than `limit` is never returned. */
export function findSpans(text: string, query: string, limit = MAX_FOUND): [number, number][] {
  const wanted = fold(query);
  if (!wanted.trim()) return [];
  const folded = fold(text), spans: [number, number][] = [];
  // A few letters grow in lower case ("İ"): then each place in the folded text is counted back to the letter it came from.
  let origin: number[] | undefined;
  if (folded.length !== text.length) {
    origin = [];
    let at = 0;
    for (const letter of text) {
      for (let i = letter.toLowerCase().length; i > 0; i--) origin.push(at);
      at += letter.length;
    }
    origin.push(at);
  }
  for (let at = folded.indexOf(wanted); at >= 0 && spans.length < limit; at = folded.indexOf(wanted, at + wanted.length)) {
    const end = at + wanted.length;
    if (!origin) { spans.push([at, end]); continue; }
    const from = origin[at] ?? 0;
    // An end inside a grown letter takes the whole letter.
    let to = end;
    while (to < origin.length - 1 && to > 0 && origin[to] === origin[to - 1]) to++;
    spans.push([from, origin[to] ?? text.length]);
  }
  return spans;
}

/** The next one to stand on, round and round: past the last comes the first. */
export const stepTo = (at: number, by: number, count: number): number => count > 0 ? (((at + by) % count) + count) % count : 0;

/** "3 of 14", "No matches": what the bar says beside the words. Empty while nothing is typed. */
export function foundWords(query: string, at: number, count: number): string {
  if (!query.trim()) return "";
  if (!count) return "No matches";
  return `${(at + 1).toLocaleString("en-US")} of ${count.toLocaleString("en-US")}${count >= MAX_FOUND ? "+" : ""}`;
}
