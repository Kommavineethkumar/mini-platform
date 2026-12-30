import { mini } from "@mini/sdk";
import { sourceView } from "@mini/sdk/source";
import type { Card, Pair } from "./decks";
import type { GapPair } from "./gaps";
import type { SourceRef } from "./source";
import type { Actions, Undo } from "./worker";

const actions = mini.typed<Actions>();
export const call = actions.call;

/** An error as a sentence for the person. */
export const words = (e: unknown): string => (e instanceof Error && e.message ? e.message : "That did not work. Try again.");

/** Opens where a card is from, at its words: the note, the page in the Browser, the PDF in the Reader. */
export function openSource(s: SourceRef, tell: (text: string) => void): void {
  try { mini.ui.openView(sourceView(s)); } catch (e) { tell(words(e)); }
}

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

/** Opens a page in the Browser, or whichever app the person picked for links. */
export async function openPage(url: string): Promise<void> {
  const r = await mini.intents.send({ intent: "open.url", data: { url } });
  if (!r.ok && r.error) throw new Error(r.error.message);
}

/** The most lines one call takes: twice as many cards with "both ways", which still fit one write. */
const BATCH = 200;

export interface Added { deck: { id: string; name: string }; added: number; skipped: number; undo: Undo[] }

/** Add any number of cards, some at a time. When a later part fails, what was added is kept and the error says how many. */
export async function addAll(deck: string, pairs: readonly GapPair[], bothWays: boolean, /** Where the words of a single card are from. */ source?: SourceRef): Promise<Added> {
  const out: Added = { deck: { id: "", name: "" }, added: 0, skipped: 0, undo: [] };
  // The card of a gap is never turned over, so those go by themselves when the others are.
  const parts = (bothWays ? [pairs.filter((p) => !p.gap), pairs.filter((p) => p.gap)] : [pairs]).flatMap((some) => Array.from({ length: Math.ceil(some.length / BATCH) }, (_, i) => some.slice(i * BATCH, (i + 1) * BATCH)));
  for (const part of parts) {
    try {
      const r = await call("flashcards.cards.add.v1", { deck: out.deck.id || deck, cards: part.map(({ front, back }) => ({ front, back })), bothWays: bothWays && !part[0]?.gap, ...(source ? { source } : {}) });
      out.deck = { id: r.deck.id, name: r.deck.name };
      out.added += r.added;
      out.skipped += r.skipped.length;
      if (r.undo) out.undo.push(r.undo);
    } catch (e) {
      throw out.added ? new Error(`${out.added} cards were added, then it stopped. ${words(e)}`) : e;
    }
  }
  return out;
}

/** Saves what was changed on a card. `more`: the cards of the other gaps in its sentence, which go to the same deck. All of it or nothing. */
export async function saveCard(deck: string, card: Pick<Card, "id" | "source">, changed: Partial<Pair>, more: readonly GapPair[]): Promise<{ card: Card; undo: Undo[] }> {
  const others = more.length ? await addAll(deck, more, false, card.source) : null;
  try {
    const { card: now, undo } = await call("flashcards.cards.update.v1", { deck, card: card.id, ...changed });
    return { card: now, undo: [...(others?.undo ?? []), ...(undo ? [undo] : [])] };
  } catch (e) { if (others) await takeBack(others.undo).catch(() => { /* the reason is what the person is told */ }); throw e; }
}

/** Said when a sentence that was one card has gaps now. */
export const gapsSaved = (more: number): string => `Card saved, and ${more === 1 ? "one more card" : `${more} more cards`} made for the other ${more === 1 ? "gap" : "gaps"}.`;

/** Take additions back, the last one first. */
export async function takeBack(undo: readonly Undo[]): Promise<void> {
  for (const u of [...undo].reverse()) await mini.call(u.action, u.input);
}
