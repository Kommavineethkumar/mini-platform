// Gap cards: a sentence with words in it that are to be known, "The capital of {{c1::France}} is Paris", written as Anki writes them.
// Each number makes one card: the gap on the front, the whole sentence on the back. What is kept is that front and that back, so a
// card is a card like any other, and which words were hidden is read back out of the two (`answerOf`). Pure.
import { type Pair, pairProblem, tidy } from "./decks";

const GAP = /\{\{c(\d{1,3})::((?:(?!\}\}|::)[\s\S])*)(?:::((?:(?!\}\})[\s\S])*))?\}\}/g;
/** Most cards that one sentence makes. */
export const GAPS_MAX = 20;
/** Longer than this is no sentence, and looking for a gap that never ends would take long. */
const LOOK_MAX = 10_000;
export const hasGaps = (text: string): boolean => text.length <= LOOK_MAX && text.includes("{{c") && text.search(GAP) >= 0;
/** Said where a sentence with gaps can only be one card. */
export const ONE_GAP = "This is one card, so it can have one gap. Give each gap the same number, like c1, or keep only one.";

/** A side made from a gap is not swapped with the other one: nobody is asked the sentence to say where its gap was. */
export interface GapPair extends Pair { gap?: true }

const numbersIn = (text: string): number[] => [...new Set(Array.from(text.matchAll(GAP), (m) => Number(m[1])))].sort((a, b) => a - b);
export const withoutGaps = (text: string): string => text.replace(GAP, "$2");

/** One card for each number, or null for a text without gaps. `extra`: what stands under the sentence on the back. */
export function gapped(text: string, extra: string): GapPair[] | null {
  const numbers = numbersIn(text).slice(0, GAPS_MAX);
  if (!numbers.length) return null;
  const back = [withoutGaps(text), extra].filter(Boolean).join("\n");
  return numbers.map((n) => ({ front: text.replace(GAP, (_all, c: string, words: string, hint?: string) => (Number(c) === n ? `[${hint?.trim() || "..."}]` : words)), back, gap: true as const }));
}

/** What somebody wrote as the two sides of a card: the card, or the cards of its gaps, or what is wrong with it. */
export interface Written { cards: GapPair[]; gaps: boolean; problem: string | null; side: "front" | "back" }
export function readWritten(p: Pair): Written {
  const front = tidy(p.front), back = tidy(p.back);
  if (!hasGaps(front)) {
    const pair = { front, back }, problem = pairProblem(pair);
    return { cards: problem ? [] : [pair], gaps: false, problem, side: !front || pairProblem({ front, back: "-" }) ? "front" : "back" };
  }
  const wrong = (problem: string, side: Written["side"] = "front"): Written => ({ cards: [], gaps: true, problem, side });
  const inGaps = Array.from(front.matchAll(GAP), (m) => tidy(m[2]));
  if (inGaps.some((w) => !w)) return wrong("One gap is empty. Write the words to hide in it.");
  if (numbersIn(front).length > GAPS_MAX) return wrong(`Keep it to ${GAPS_MAX} gaps. Write the rest as another card.`);
  // A back that only repeats the sentence, or the words in a gap, says nothing more.
  const whole = withoutGaps(front), extra = back === whole || inGaps.includes(back) ? "" : back.startsWith(`${whole}\n`) ? back.slice(whole.length + 1) : back;
  // Another word hidden in a card that has a gap already: its sentence is on the back, and not with that gap in it.
  const there = gapWords({ front: whole, back }).length > 0;
  const cards = (gapped(front, tidy(extra)) ?? []).map((c) => ({ ...c, front: tidy(c.front), back: there ? back : tidy(c.back) })), bad = cards.map(pairProblem).find(Boolean);
  return bad ? wrong(bad, pairProblem({ front: whole, back: "-" }) ? "front" : "back") : { cards, gaps: true, problem: null, side: "front" };
}

// ------------------------------------------------------------------ making a gap while writing

export interface Edit { /** What is replaced, and with what. */ from: number; to: number; text: string; /** Where the cursor goes then. */ cursor: number }

const LETTER = /[\p{L}\p{M}\p{N}'’_-]/u;
/** The word the cursor is in or at the end of. By whole characters, so that an emoji stays whole. */
function wordAt(text: string, at: number): [number, number] {
  let from = at, to = at;
  for (const c of [...text.slice(0, at)].reverse()) { if (!LETTER.test(c)) break; from -= c.length; }
  for (const c of text.slice(at)) { if (!LETTER.test(c)) break; to += c.length; }
  return [from, to];
}

/** Turns the words from `from` to `to`, or the word at the cursor, into a gap with the next number, and a gap back into words. A sentence says what to do instead. */
export function toggleGap(text: string, from: number, to: number): Edit | string {
  const there = Array.from(text.matchAll(GAP), (m) => ({ from: m.index, to: m.index + m[0].length, words: m[2] ?? "" }));
  const inside = there.find((g) => (from === to ? g.from <= from && to <= g.to : g.from <= from && to <= g.to));
  if (inside) return { from: inside.from, to: inside.to, text: inside.words, cursor: inside.from + inside.words.length };
  if (from === to) [from, to] = wordAt(text, from);
  const part = text.slice(from, to), start = from + (part.length - part.trimStart().length), end = to - (part.length - part.trimEnd().length), words = text.slice(start, end);
  if (start >= end) return "Select the word to hide first.";
  if (there.some((g) => g.from < end && start < g.to) || /::|\}\}|\{\{/.test(words)) return "There is a gap in these words already. Select words outside it.";
  const n = Math.max(0, ...numbersIn(text)) + 1, made = `{{c${n}::${words}}}`;
  return { from: start, to: end, text: made, cursor: start + made.length };
}

// ------------------------------------------------------------------ the words behind a gap

/** Where in the back the words of the gaps of the front stand, or none for a card that is no gap card. */
export function gapWords(card: Pair): [from: number, to: number][] {
  const holes = card.front.match(/\[[^\][\n]*\]/g);
  if (!holes) return [];
  const between = card.front.split(/\[[^\][\n]*\]/), [first = "", ...rest] = between;
  // Something of the sentence has to be there besides its gap, and to stand on the back as well.
  if (!between.some((b) => /[\p{L}\p{N}]/u.test(b)) || !card.back.startsWith(first)) return [];
  const out: [number, number][] = [], ends = (at: number) => at === card.back.length || card.back[at] === "\n";
  let from = first.length;
  for (const [i, next] of rest.entries()) {
    const last = i === rest.length - 1;
    let at = card.back.indexOf(next || "\n", from + 1);
    if (last && !next) at = at < 0 ? card.back.length : at;
    else if (last) while (at >= 0 && !ends(at + next.length)) at = card.back.indexOf(next, at + 1);
    if (at < 0 || at <= from) return [];
    // A pair of brackets that was in the sentence is no gap.
    if (card.back.slice(from, at) !== holes[i]) out.push([from, at]);
    from = at + next.length;
  }
  return out;
}
/** What is to be known of a card: the words behind its gaps, or its back. */
export const answerOf = (card: Pair): string => { const words = gapWords(card); return words.length ? words.map(([from, to]) => card.back.slice(from, to)).join(", ") : card.back; };
/** The cards as they are asked where an answer is chosen, paired or tested: of a gap card its words, since the whole sentence would show which one it is. */
export const asAsked = <T extends Pair>(cards: readonly T[]): T[] => cards.map((c) => { const back = answerOf(c); return back === c.back ? c : { ...c, back }; });
