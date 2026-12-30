// The ways to practise a deck, in one place. Neither changes when its cards come back, and nobody else hears of it.
import { Button, Dialog, ListRow } from "@mini/kit";
import { moveRows } from "@mini/kit/src/rowStops";
import { useEffect, useMemo, useState } from "preact/hooks";
import { asAsked } from "./gaps";
import { noMatch, pairsFor, type Row, timeWords } from "./match";
import { type DeckMarks, halfwayOf, marks } from "./practiceMarks";
import { answeredIn, type Halfway } from "./quiz";

export type PractiseWay = "match" | "test";

/** `cards`: those that are not paused. */
export function Practise({ deck, cards: all, onStart, onClose }: { deck: { id: string; name: string }; cards: readonly Row[]; onStart: (way: PractiseWay) => void; onClose: () => void }) {
  const [own, setOwn] = useState<DeckMarks>({}), [halfway, setHalfway] = useState<Halfway | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.all([marks(), halfwayOf(deck.id)]).then(([all, test]) => { if (live) { setOwn(all.decks[deck.id] ?? {}); setHalfway(test); } });
    return () => { live = false; };
  }, [deck.id]);
  const cards = useMemo(() => asAsked(all), [all]), pairs = useMemo(() => pairsFor(cards).length, [cards]), best = own.best?.[pairs], last = own.test;
  return (
    <Dialog title="Practise" sub={deck.name} width={440} onClose={onClose} footer={<Button onClick={onClose}>Cancel</Button>}>
      <div class="form">
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        <ul role="list" class="rows mini-home-list" aria-label="Ways to practise" onKeyDown={moveRows}>
          <li><ListRow size="lg" wrap icon="puzzle" title="Match" sub={pairs ? "Pair fronts with backs against the clock." : noMatch(cards)} meta={best === undefined ? undefined : `Best ${timeWords(best, true)}`} disabled={!pairs} data-col="open" onClick={() => onStart("match")} /></li>
          <li><ListRow size="lg" wrap icon="edit" title="Test" sub={halfway ? `Go on with your test: ${answeredIn(halfway.said)} of ${halfway.asked.length} answered.` : "Answer first, and see your score at the end."} meta={last && !halfway ? `Last ${last.had} of ${last.of}` : undefined} data-col="open" onClick={() => onStart("test")} /></li>
        </ul>
        <p class="muted">{`Neither changes when your ${cards.length === 1 ? "card comes" : "cards come"} back.`}</p>
      </div>
    </Dialog>
  );
}
