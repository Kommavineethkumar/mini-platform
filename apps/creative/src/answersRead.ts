// Which card answers which question of an app's (askLink.ts), read from a session's entries. On its own, so that the worker can read
// answers without the rest of the way to Builder.
import { validItem, type Card, type Item } from "./model";

/** How far a chain of stacked cards is followed to find its top: farther than any real stack goes (as stacks.ts). */
const MAX_DEPTH = 64;

/** Whether a card is a question an app put to the session. */
export const isQuestion = (c: Pick<Card, "fromApp">): boolean => c.fromApp?.ask === true;

/**
 * Which question each answer is for, by entry id (answer → question card). An answer on the question's own card is for it. A card answers a question when it is stacked
 * on it (or on a card that answers it), else when it sits right under it in its lane: written after the question and before the
 * next question from Builder in that lane. App cards never answer. Pure: the same entries always give the same answers.
 */
export function answersOf(entries: Iterable<{ id: string; value: unknown }>): Map<string, string> {
  const cards = new Map<string, Card>();
  const links = new Map<string, { onto: string; at: number }>();
  const onCard: [string, string][] = [];
  for (const e of entries) {
    if (validItem(e.id, e.value) !== null) continue;
    const v = e.value as Item;
    if (v.t === "card") cards.set(e.id, v);
    else if (v.t === "answer") onCard.push([e.id, v.card]);
    else if (v.t === "stack") {
      const was = links.get(v.card);
      if (!was || was.at < v.at || (was.at === v.at && was.onto < v.onto)) links.set(v.card, { onto: v.onto, at: v.at });
    }
  }
  const out = new Map<string, string>();
  const questions = [...cards].filter(([, c]) => isQuestion(c)).sort(([a, x], [b, y]) => x.at - y.at || (a < b ? -1 : a > b ? 1 : 0));
  if (!questions.length) return out;
  // A link counts only between two cards that are both there, in the same lane (as stacksOf in stacks.ts).
  const topOf = (id: string): string | null => {
    const lane = cards.get(id)?.lane;
    let at = id;
    const seen = new Set([id]);
    for (let i = 0; i < MAX_DEPTH; i++) {
      const next = links.get(at)?.onto;
      if (next === undefined || cards.get(next)?.lane !== lane) return at;
      if (seen.has(next)) return null;
      seen.add(next);
      at = next;
    }
    return null;
  };
  const below = (id: string, c: Card): string | undefined => {
    let found: string | undefined;
    for (const [q, qc] of questions) {
      if (qc.lane !== c.lane) continue;
      if (qc.at < c.at || (qc.at === c.at && q < id)) found = q;
      else break;
    }
    return found;
  };
  for (const [id, c] of cards) {
    if (c.fromApp) continue;
    const top = topOf(id);
    if (top === null) continue;
    const topCard = cards.get(top);
    if (!topCard) continue;
    const q = top !== id && isQuestion(topCard) ? top : topCard.fromApp ? undefined : below(top, topCard);
    if (q) out.set(id, q);
  }
  for (const [id, q] of onCard) if (questions.some(([asked]) => asked === q)) out.set(id, q);
  return out;
}
