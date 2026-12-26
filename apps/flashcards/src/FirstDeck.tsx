// Before the first deck: one card of an example to turn over and answer, right on the page. The answer is what adds the example
// (through the same actions as any deck), counts for its card, and goes on to the next one. It says so before the press, and
// the example is named as one wherever it shows, with one press that removes it.
import { Button, ErrorNote, useMakesRoom } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { addAll, call, words } from "./api";
import type { DeckRow } from "./decks";
import { Words } from "./parts";
import { SAMPLE, SAMPLE_NAME, TRY } from "./sample";
import type { Answer } from "./schedule";

const DID: readonly { word: string; answer: Answer }[] = [{ word: "Not yet", answer: "again" }, { word: "I knew it", answer: "good" }];

/** `root`: what holds the card. The keyboard goes to its one button. */
export const focusTry = (root: HTMLElement | null): void => root?.querySelector<HTMLElement>(".try button")?.focus();

export function TryCard({ onGoOn }: { /** The example is there, and its first card is answered. */ onGoOn: (deck: string) => Promise<void> }) {
  const [shown, setShown] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const box = useRef<HTMLElement>(null), back = useRef<HTMLDivElement>(null);
  // As in a review: the answer drops in under the question, which makes room for it.
  useMakesRoom(box, shown ? "answer" : "", ":scope > .answer, :scope > .answer ~ *");
  useEffect(() => { if (shown) back.current?.focus({ preventScroll: true }); }, [shown]);
  async function answer(a: Answer) {
    if (busy) return;
    setBusy(true); setError("");
    try {
      const deck = (await addAll(SAMPLE_NAME, SAMPLE, false)).deck.id;
      const card = (await call("flashcards.deck.get.v1", { deck })).cards.find((c) => c.front === TRY.front);
      if (card) await call("flashcards.review.answer.v1", { deck, card: card.id, answer: a, reps: card.plan.reps });
      await onGoOn(deck);
    } catch (e) { setError(words(e)); setBusy(false); }
  }
  return (
    <section ref={box} class="try" aria-label="Try a card">
      <p class="muted">Try a card: what is the capital?</p>
      <div class="side" data-size="m"><Words>{TRY.front}</Words></div>
      {shown ? <>
        <div class="side answer" data-size="m" ref={back} tabIndex={-1}><Words>{TRY.back}</Words></div>
        <div class="do">{DID.map((d) => <Button key={d.answer} size="lg" disabled={busy} onClick={() => void answer(d.answer)}>{d.word}</Button>)}</div>
        <p class="muted">Your answer adds this example deck, with {SAMPLE.length} cards. You can remove it at any time.</p>
      </> : <div class="do"><Button size="lg" onClick={() => setShown(true)}>Show answer</Button></div>}
      <ErrorNote error={error} />
    </section>
  );
}

/** The example as it was added. With cards of the person's own in it, it is a deck like any other. */
export const isExample = (d: Pick<DeckRow, "name" | "cards" | "team">): boolean => d.name === SAMPLE_NAME && d.cards <= SAMPLE.length && !d.team;

/** Said where the example shows: what it is, and the one press that removes it. */
export function ExampleLine({ onRemove, children }: { onRemove: () => void; children: string }) {
  return <div class="news"><p class="muted">{children}</p><Button size="sm" onClick={onRemove}>Remove the example</Button></div>;
}
