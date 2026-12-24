// Where the words of a search stand, for a `kept.items` provider (kept.ts, `KeptItem.match`): one line cut from a long text
// around them. A row shows only the start of a highlight, and nothing of a saved article, so a row found by words further on
// would not say why it is there. Pure, and safe in a worker with no `URL` or DOM.

/** The words of a query, lower case: at most 8, from at most 200 characters. */
export const keptQueryWords = (query: unknown): string[] =>
  (typeof query === "string" ? [...new Set(query.slice(0, 200).toLowerCase().split(/\s+/).filter(Boolean))].slice(0, 8) : []);

/** Whether every word is somewhere in `text`. */
export const keptHasAll = (text: string, words: readonly string[]): boolean => { const hay = text.toLowerCase(); return words.every((w) => hay.includes(w)); };

/** The most places looked at in one text: a word as common as "a" does not cost more than that. */
const LOOKS = 400;

/**
 * At most `max` characters of `text` around the place that holds the most of `words`, cut between words with "…" where there is
 * more; "" when none of them is in it. White space is folded, so the answer is one line.
 */
export function keptAround(text: string, words: readonly string[], max = 200): string {
  const one = text.replace(/\s+/g, " ").trim(), hay = one.toLowerCase();
  // A letter that grows in lower case would move every place after it: then the text is searched as it is.
  const low = hay.length === one.length ? hay : one;
  const places: { at: number; word: number }[] = [];
  words.forEach((w, word) => { for (let at = low.indexOf(w), n = 0; w && at >= 0 && n < LOOKS; at = low.indexOf(w, at + w.length), n++) places.push({ at, word }); });
  if (!places.length) return "";
  if (one.length <= max) return one;
  places.sort((a, b) => a.at - b.at);
  const lead = Math.floor(max / 4), reach = max - lead - 2;
  let best = 0, most = 0;
  for (let i = 0; i < places.length; i++) {
    const from = places[i]?.at ?? 0, held = new Set<number>();
    for (let k = i; k < places.length && (places[k]?.at ?? 0) < from + reach; k++) held.add(places[k]?.word ?? 0);
    if (held.size > most) { most = held.size; best = from; }
  }
  let from = Math.max(0, Math.min(best - lead, one.length - max)), to = Math.min(one.length, from + max);
  if (from > 0) { const gap = one.indexOf(" ", from); if (gap >= 0 && gap < best) from = gap + 1; }
  if (to < one.length) { const gap = one.lastIndexOf(" ", to - 1); if (gap > best) to = gap; }
  const head = from > 0 ? "…" : "", tail = to < one.length ? "…" : "", room = max - head.length - tail.length;
  let cut = one.slice(from, Math.min(to, from + room)).trim();
  if (/[\ud800-\udbff]$/.test(cut)) cut = cut.slice(0, -1);
  return `${head}${cut}${tail}`;
}

/**
 * A row's `match`: nothing when `shown` (its title and snippet) has every word already; otherwise the line of the text in `inside`
 * that holds the most of the words it lacks, with that text's `label` in front ("Your note: …").
 */
export function keptMatchIn(shown: string, words: readonly string[], inside: readonly { text: string; label?: string }[], max = 200): string | undefined {
  const low = shown.toLowerCase(), missing = words.filter((w) => !low.includes(w));
  let best: { text: string; label?: string } | undefined, most = 0;
  for (const part of missing.length ? inside : []) {
    const hay = part.text.toLowerCase(), n = missing.filter((w) => hay.includes(w)).length;
    if (n > most) { most = n; best = part; }
  }
  return best ? `${best.label ? `${best.label}: ` : ""}${keptAround(best.text, words, max)}` : undefined;
}
