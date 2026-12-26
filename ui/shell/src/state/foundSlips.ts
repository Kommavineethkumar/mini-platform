// What the launcher asks the apps for: the words as typed, the words a sentence is about ("open budget": budget), and, when an
// app that searches its own things found next to nothing, once more for the word that was meant ("calender": calendar). What is
// found that way is marked `close`, like the slips crossSearch.ts forgives itself, so the launcher says what it looked for.
import type { ActionInfo, Context } from "@mini/types";
import { foundLittle } from "./calmRows";
import { searchWorkspace, type CrossHit, type CrossKind, type CrossResult } from "./crossSearch";
import { knownWords, rankItems, rankedAs, titleMatch, type PaletteItem } from "./rank";
import { fold, meantWord, wordsIn } from "./words";

export interface FoundWords {
  /** What the sentence is about, when it says more than that. */
  lead?: string;
  /** The words that were meant, or null when nothing here explains them as a slip. */
  meant: (q: string) => string | null;
  /** What only a sentence that asks for it is worth looking for: folders by name (frame/palette/findFolders.ts). */
  more?: (invoke: Invoke) => Promise<CrossHit[]>;
}

/** A word of a thing the person opened lately is what they mean before a word of a command. */
const OPENED_WEIGHT = 5;

/** `query` with each word that nothing here is called turned into the one it is a slip from; null when none is. */
export function correctionFor(query: string, known: ReadonlyMap<string, number>): string | null {
  let changed = false;
  const words = fold(query).split(/\s+/).filter(Boolean).map((w) => {
    if (w.length < 4) return w;
    for (const k of known.keys()) if (k.startsWith(w)) return w;
    const meant = meantWord(w, known);
    if (meant) changed = true;
    return meant ?? w;
  });
  return changed ? words.join(" ") : null;
}

/** Reads a slip as the launcher's own rows do when they explain it, else by the words of the rows and of `titles`. */
export function slipReader(items: PaletteItem[], titles: readonly string[]): (q: string) => string | null {
  let known: Map<string, number> | null = null;
  return (q) => {
    if (!known) {
      known = new Map(knownWords(items));
      for (const t of titles) for (const w of wordsIn(t)) if (w.length > 3) known.set(w, OPENED_WEIGHT);
    }
    // The person's own word for something is no slip, whatever command is spelled nearly like it.
    const fix = correctionFor(q, known);
    return fix && (rankedAs(rankItems(items, q)) ?? fix);
  };
}

type Search = Parameters<typeof searchWorkspace>;
type Invoke = Search[2];

/** One search, and a second one for the words that were meant when the first found next to nothing. */
async function searchMeant(q: string, meant: FoundWords["meant"], search: (q: string, onResults?: Search[5]) => Promise<CrossResult>, onResults?: Search[5]): Promise<CrossResult> {
  const first = await search(q, onResults);
  if (!foundLittle(first.hits, q)) return first;
  const instead = meant(q) ?? first.hits.find((h) => h.close)?.close;
  if (!instead || fold(instead) === fold(q.trim())) return first;
  const again = await search(instead);
  const have = new Set(first.hits.map((h) => h.id)), exact = first.hits.some((h) => !h.close);
  const more = again.hits.filter((h) => !have.has(h.id) && !h.close && (!exact || titleMatch(instead, h.title) > 0)).map((h): CrossHit => ({ ...h, close: instead }));
  return { ...first, hits: [...first.hits, ...more], failed: [...new Set([...first.failed, ...again.failed])] };
}

/** `invoke` for one search: the same question to an app is asked once, and its answer shared. An app that gives its whole list (the
 *  open tabs) is asked the same for the words as typed, for what the sentence is about and for the word that was meant. */
export function askOnce(invoke: Invoke): Invoke {
  const asked = new Map<string, ReturnType<Invoke>>();
  return (r) => {
    const key = JSON.stringify([r.action, r.input]);
    const answer = asked.get(key) ?? invoke(r);
    asked.set(key, answer);
    return answer;
  };
}

/** `searchWorkspace` for what was typed (`hits`) and for what the sentence is about (`led`). `rows`: the sidebar's, looked through each time. */
export async function searchFound(q: string, actions: readonly ActionInfo[], invoke: Invoke, context: Context | undefined, kinds: ReadonlySet<CrossKind> | undefined, onResults: (r: CrossResult) => void, perKind: number | undefined, { lead, meant, more }: FoundWords, rows?: Search[7]): Promise<CrossResult> {
  const once = askOnce(invoke);
  const search = (words: string, on?: Search[5]) => searchWorkspace(words, actions, once, context, kinds, on, perKind, rows);
  if (!lead) return searchMeant(q, meant, search, onResults);
  let typed: CrossResult | undefined, led: CrossResult | undefined, also: CrossHit[] = [];
  const both = (): CrossResult => {
    const base = typed ?? led ?? { workspace: context?.workspace ?? "", hits: [], failed: [] };
    return { workspace: base.workspace, hits: typed?.hits ?? [], led: [...also, ...(led?.hits ?? [])], failed: [...new Set([...(typed?.failed ?? []), ...(led?.failed ?? [])])] };
  };
  // A slip in the sentence is a slip in what it is about: it is looked into once, there.
  await Promise.all([
    search(q, (r) => { typed = r; onResults(both()); }).then((r) => { typed = r; }),
    searchMeant(lead, meant, search, (r) => { led = r; onResults(both()); }).then((r) => { led = r; }),
    more?.((r) => once({ ...r, ...(context ? { context } : {}) })).then((hits) => { also = hits; if (hits.length) onResults(both()); }),
  ]);
  return both();
}
