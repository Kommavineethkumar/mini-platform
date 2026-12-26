// What a live round and one in a person's own time have in common on screen: the answers to choose from, and the cards to look at
// when it is over.
import { Icon, Kbd } from "@mini/kit";
import { useState } from "preact/hooks";
import { useAsked } from "./motion";
import { Words } from "./parts";
import type { mine, Question, Seen } from "./round";
import type { Ways } from "./useWays";
import { LeaveWay, WayCards } from "./WaysView";

/** `at` tells one card from the next. `still`: they can be read and not chosen. */
export function Choices({ at, card, pick, shown, still, onChoose }: { at: string; card: Question; pick: number | undefined; shown: boolean; still: boolean; onChoose: (i: number) => void }) {
  const asked = useAsked(shown);
  return (
    <fieldset class="choices" data-asked={asked || undefined} aria-label="Which one is it?">
      {card.choices.map((c, i) => {
        const right = shown && i === card.right, own = i === pick;
        return (
          <button type="button" key={`${at}/${c}`} aria-pressed={own} aria-disabled={shown || still} data-right={right || undefined} data-own={own || undefined} data-out={(shown && !right && !own) || undefined} onClick={() => onChoose(i)}>
            <Kbd silent>{i + 1}</Kbd><Words lines>{c}</Words>
            {right && <><Icon name="check" size={16} /><span class="sr-only">Right answer</span></>}
          </button>
        );
      })}
    </fieldset>
  );
}

/** Which choice a key stands for, or undefined. */
export function choiceOf(e: KeyboardEvent): number | undefined {
  if (e.repeat || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return undefined;
  const nth = /^[1-4]$/.test(e.key) ? Number(e.key) : Number(/^(?:Digit|Numpad)([1-4])$/.exec(e.code)?.[1] ?? 0);
  return nth ? nth - 1 : undefined;
}

/** What the person missed, with how others remember it, and what they had and few others did, with a place to say how. `had`: how
 *  many had a card, where that can be said. */
export function ToLookAt({ own, ways, had }: { own: ReturnType<typeof mine>; ways: Ways | undefined; had?: (card: Seen) => string }) {
  const [leaving, setLeaving] = useState<Seen | null>(null), few = own.few.filter((c) => c.card), close = () => setLeaving(null);
  return (
    <>
      {own.missed.length > 0 && (
        <section>
          <h2>To look at again</h2>
          <WayCards label="Cards to look at again" cards={own.missed} ways={ways} had={had} onLeave={setLeaving} />
        </section>
      )}
      {ways?.mayWrite && few.length > 0 && (
        <section>
          <h2>You had these, and few others did</h2>
          <p class="muted">How do you remember them? The others see it with the answer.</p>
          <WayCards label="Cards few others had" cards={few} ways={ways} ask had={had} onLeave={setLeaving} />
        </section>
      )}
      {leaving?.card && ways && <LeaveWay card={leaving.card} front={leaving.front} ways={ways} onClose={close} onLeft={close} />}
    </>
  );
}
