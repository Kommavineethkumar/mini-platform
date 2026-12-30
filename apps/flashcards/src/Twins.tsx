// While a card is written: the cards of the deck that ask the same already, so that a deck which many people fill does not get one twice.
import { Button } from "@mini/kit";
import { useEffect, useMemo, useState } from "preact/hooks";
import { counted } from "./days";
import { type CardRow, type Pair, pairKey, sameFront } from "./decks";
import { EditCard } from "./dialogs";
import type { GapPair } from "./gaps";
import { Words } from "./parts";

/** So long nothing more is typed: the first letters of a longer word can be a card too. */
const REST_MS = 300;
const SHOWN = 3;
type Who = (card: CardRow) => string | undefined;

/** The cards with this front, once the typing rests. Gone at once when the front is another. */
export function useTwins(cards: readonly CardRow[], front: string): CardRow[] {
  const [rested, setRested] = useState("");
  useEffect(() => { const t = setTimeout(() => setRested(front), REST_MS); return () => clearTimeout(t); }, [front]);
  return useMemo(() => (rested === front ? sameFront(cards, front) : []), [cards, front, rested === front]);
}

/** The same as `Twins` shows, for a screen reader. */
export const twinLine = (cards: readonly CardRow[], who: Who): string => {
  const [c] = cards, by = c && who(c);
  return c ? `The deck has a card for this already${by ? `, by ${by}` : ""}: ${c.back}${cards.length > 1 ? `. And ${counted(cards.length - 1, "more card")}.` : ""}` : "";
};

export function Twins({ cards, who, onOpen }: { cards: readonly CardRow[]; who: Who; onOpen: (card: CardRow) => void }) {
  if (!cards.length) return null;
  return (
    <section class="twins" aria-label="Already in the deck">
      <p class="twins-title">{cards.length === 1 ? "The deck has a card for this already" : `The deck has ${counted(cards.length, "card")} for this already`}</p>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul role="list">
        {cards.slice(0, SHOWN).map((c) => { const by = who(c); return (
          <li key={c.id} class="twin">
            <div><Words lines>{c.back}</Words>{by && <span class="twin-by">by <bdi>{by}</bdi></span>}</div>
            <Button size="sm" label={`Open the card: ${c.back}`} onClick={() => onOpen(c)}>Open it</Button>
          </li>
        ); })}
      </ul>
    </section>
  );
}

/** The card that is there, to make it better rather than add a second one. `typed`: the answer the person had written so far. */
export function EditTwin({ card, note, typed, onSave, onClose }: { card: CardRow; note?: string; typed: string; /** `done`: nothing the person typed is left out. */ onSave: (changed: Partial<Pair>, done: boolean, more: readonly GapPair[]) => Promise<void>; onClose: () => void }) {
  const other = typed !== "" && pairKey({ front: card.front, back: typed }) !== pairKey(card);
  return (
    <EditCard card={card} sub={note} onClose={onClose} onSave={(sides, changed, more) => onSave(changed, sides.back.includes(typed) || !other, more)} below={other ? (use) => (
      <section class="before" aria-label="What you wrote">
        <h3>What you wrote</h3>
        <div class="former">
          <Words lines>{typed}</Words>
          <Button size="sm" onClick={() => use({ front: card.front, back: `${card.back}\n${typed}` })}>Put both on it</Button>
        </div>
      </section>
    ) : undefined} />
  );
}
