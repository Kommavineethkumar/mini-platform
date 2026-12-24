// The launcher ranks its lists apart (Mini's own rows, this computer's, what the apps found), and each forgives a slip or lists
// a mere mention when it has nothing better itself. Here they are read together: what any list has by name silences the
// mentions and the guesses of the others. Pure.
import type { CrossHit } from "./crossSearch";
import { heldBy, prepareTokens, rankedAs, titleMatch, type PaletteItem } from "./rank";
import { hasWords } from "./words";

export interface CalmRows {
  lists: PaletteItem[][];
  found: CrossHit[];
  /** The words the rows were found by, when those typed find nothing and a slip explains them. */
  instead: string | null;
}

/** `ranked`: lists as `rankItems` gave them for `query`. `found`: what the apps found for it. `sure`: the words already have
 *  their answer elsewhere in the list (a sum, a quicklink, something to add), so nobody has to guess at them. */
export function calmRows(ranked: readonly (readonly PaletteItem[])[], query: string, found: readonly CrossHit[], sure = false): CalmRows {
  const tokens = prepareTokens(query);
  if (!tokens.length) return { lists: ranked.map((l) => [...l]), found: [...found], instead: null };
  const guesses = ranked.map(rankedAs);
  const held = ranked.map((l, i) => l.map((row) => ({ row, by: guesses[i] ? ("not" as const) : heldBy(row, tokens) })));
  const exact = found.some((h) => !h.close);
  // A word or two of text has the slip itself, and a thing is called what was meant: both are listed (`exactFirst`).
  const both = exact && !sure && found.some((h) => h.close) && !held.flat().some((x) => x.by === "named");
  const all = held.flat();
  const named = exact || all.some((x) => x.by === "named"), any = sure || named || all.some((x) => x.by === "mentioned");
  // Two lists may read the slip differently: the first one's reading is the one that is said, so it is the one that is shown.
  const instead = both ? found.find((h) => h.close)?.close ?? null : any ? null : guesses.find((g) => !!g) ?? found.find((h) => h.close)?.close ?? null;
  return {
    found: any && !both ? found.filter((h) => !h.close) : [...found],
    lists: held.map((l, i) => l.filter((x) => (x.by === "named" ? true : x.by === "mentioned" ? !named : !any && guesses[i] === instead)).map((x) => x.row)),
    instead,
  };
}

/** At most this many things that only mention the words are next to nothing, and only for a word long enough to be a slip and no other word. */
const LITTLE = 2, LITTLE_LETTERS = 6;
/** The apps found nothing for the words as typed, or no more than a mention or two. */
export function foundLittle(hits: readonly CrossHit[], query: string): boolean {
  const exact = hits.filter((h) => !h.close);
  return !exact.length || (exact.length <= LITTLE && query.trim().length >= LITTLE_LETTERS && !exact.some((h) => titleMatch(query, h.title) > 0 || hasWords(query, [h.title, h.url])));
}

/** What the apps found by the words as typed; what they found but for a slip only beside next to nothing (`foundLittle`). */
export function exactFirst(hits: CrossHit[], query = ""): CrossHit[] {
  const exact = hits.filter((h) => !h.close);
  if (!exact.length) return hits;
  return exact.length < hits.length && foundLittle(hits, query) ? [...exact, ...hits.filter((h) => h.close)] : exact;
}

/** The quiet line over a list that was made for other words than those typed. */
export const insteadWords = (instead: string): string => `Showing results for ${instead}`;
