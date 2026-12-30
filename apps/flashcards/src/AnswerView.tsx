// Answering a card before its answer is shown: typed, or picked from a few. What was typed is held beside the answer (typed.ts),
// which only suggests one of the four answers. The person presses the one that is true.
import { Button, Dialog, Icon, Kbd, ListRow, Segmented, TextArea } from "@mini/kit";
import { moveRows } from "@mini/kit/src/rowStops";
import { useLayoutEffect, useMemo, useRef } from "preact/hooks";
import type { Card, How } from "./decks";
import { answerOf } from "./gaps";
import { Words } from "./parts";
import { pickFrom } from "./picks";
import type { Question } from "./round";
import { type Bit, hinted, hintsFor, type Judged, judge } from "./typed";

export const HOW_WORDS: Record<How, { short: string; title: string; sub: string; icon: "layers" | "keyboard" | "list" }> = {
  flip: { short: "Turn over", title: "Turn the card over", sub: "Think of the answer, then look.", icon: "layers" },
  type: { short: "Type", title: "Type the answer", sub: "Write it first, and see what matched.", icon: "keyboard" },
  pick: { short: "Choose", title: "Choose the answer", sub: "Find it among others from the same deck.", icon: "list" },
};
const ORDER: readonly How[] = ["flip", "type", "pick"];

/** On the page of a deck. */
export const HowChoice = ({ value, onChange }: { value: How; onChange: (how: How) => void }) => (
  <div class="how">
    <span class="muted" aria-hidden="true">How you answer</span>
    <Segmented kind="choice" label="How you answer" value={value} onChange={onChange} items={ORDER.map((how) => ({ value: how, label: HOW_WORDS[how].short }))} />
  </div>
);

/** In the middle of a review: it counts from the card on screen on. */
export function HowDialog({ deck, value, onChoose, onClose }: { deck: string; value: How; onChoose: (how: How) => void; onClose: () => void }) {
  return (
    <Dialog title="How do you want to answer?" sub={deck} width={440} first='[aria-pressed="true"]' onClose={onClose} footer={<Button onClick={onClose}>Cancel</Button>}>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul role="list" class="rows mini-home-list" aria-label="Ways to answer" onKeyDown={moveRows}>
        {ORDER.map((how) => <li key={how}><ListRow size="lg" wrap icon={HOW_WORDS[how].icon} title={HOW_WORDS[how].title} sub={HOW_WORDS[how].sub} meta={how === value ? <Icon name="check" size={16} /> : undefined} aria-pressed={how === value} data-col="open" onClick={() => onChoose(how)} /></li>)}
      </ul>
    </Dialog>
  );
}

// ---------------------------------------------------------------- a card on screen

/** What the person said before they saw the answer. An empty `text`: they looked. */
export interface Given { text: string; hints: number; ok: boolean }
export type Asked = { way: "flip"; /** Why this one is not asked the way the deck is. */ why?: string } | { way: "type"; why?: string } | { way: "pick"; question: Question };

/** A long answer is typed only by who asked for typing. */
const TYPE_INSTEAD = 60;
/** How this card is asked. With too few answers in the deck to choose from, a short one is typed and a long one is turned over. */
export function useAskedBy(card: Card | undefined, how: How | undefined, cards: readonly Card[] | undefined, seed: string): Asked {
  return useMemo(() => {
    if (!card || !how || how === "flip") return { way: "flip" };
    if (how === "type") return { way: "type" };
    const question = cards && pickFrom(card, cards, seed);
    if (question) return { way: "pick", question };
    const back = answerOf(card), typed = back.length <= TYPE_INSTEAD && !back.includes("\n");
    return { way: typed ? "type" : "flip", why: `Nothing to choose from for this card, so ${typed ? "type the answer" : "turn it over"}.` };
  }, [card?.id, card?.front, card?.back, how, cards, seed]);
}
export function useJudged(card: Card | undefined, given: Given | undefined, asked: Asked, cards: readonly Card[] | undefined): Judged | undefined {
  return useMemo(() => (card && given?.text.trim() && asked.way === "type" ? judge(given.text, card, cards?.filter((c) => c.id !== card.id)) : undefined), [card?.id, card?.front, card?.back, given, asked.way, cards]);
}

/** The place to type in. Nothing in it may help: no corrected words, no red lines, no list of what was typed before. */
export function TypeBox({ back, text, hints, onInput, onCheck }: { back: string; text: string; hints: number; onInput: (v: string) => void; onCheck: () => void }) {
  const box = useRef<HTMLDivElement>(null), many = back.includes("\n") || back.length > 90;
  useLayoutEffect(() => {
    const field = box.current?.querySelector("textarea");
    for (const [name, value] of Object.entries({ dir: "auto", spellcheck: "false", autocomplete: "off", autocapitalize: "off", autocorrect: "off", enterkeyhint: "done" })) field?.setAttribute(name, value);
  }, []);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it hears the Enter key of the field inside it, which the kit's TextArea does not report
    <div ref={box} class="type-box" data-many={many || undefined} onKeyDown={(e) => {
      if (e.key !== "Enter" || e.shiftKey || e.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) onCheck();
    }}>
      <TextArea ariaLabel="Your answer" placeholder="Type the answer" value={text} onInput={onInput} rows={many ? 4 : 1} />
      {many && <p class="muted hint-keys">Shift and Enter makes a new line.</p>}
      <p class="hinted" role="status">{hints > 0 && <><span class="sr-only">Hint: </span><Words>{hinted(back, hints)}</Words></>}</p>
    </div>
  );
}

/** Under the card while it is asked. */
export function CheckBar({ back, text, hints, onHint, onCheck }: { back: string; text: string; hints: number; onHint: () => void; onCheck: () => void }) {
  const more = hintsFor(back), word = text.trim() ? "Check answer" : "Show answer";
  return <><Button kind="primary" size="lg" label={word} shortcut="Enter" onClick={onCheck}>{word} <Kbd silent>Enter</Kbd></Button>{more > 0 && <Button size="lg" icon="wand" disabled={hints >= more} label={hints ? "One more hint" : "Hint"} onClick={onHint}>Hint</Button>}</>;
}

/** How it went, in words. */
export function verdictWords(j: Judged): string {
  if (j.note === "also") return "Right too: another card here has this answer";
  if (j.verdict === "right") return j.note === "accents" ? "Right, but look at the accents" : "Right";
  if (j.verdict === "near") return j.note === "order" ? "Right, in another order" : "Right, with a small slip";
  return j.verdict === "part" ? "Partly right" : "Not this time";
}
/** For a screen reader, which hears it before the answer. */
export const spokenVerdict = (j: Judged): string => [verdictWords(j), j.verdict === "part" && j.missed.length ? `Missing: ${j.missed.join(" ")}` : "", j.mixed === undefined ? "" : `That is the answer to: ${j.mixed}`].filter(Boolean).join(". ");

const Marks = ({ bits }: { bits: readonly Bit[] }) => <>{bits.map((b, i) => (b.is === "same" ? b.text : b.is === "slip" ? <u key={i}>{b.text}</u> : <s key={i}>{b.text}</s>))}</>;

/** What was typed, with what is off in it marked. */
export function TypedLine({ judged }: { judged: Judged }) {
  const { verdict, mixed } = judged, good = verdict === "right" || verdict === "near";
  return (
    <div class="typed" data-verdict={good ? "right" : verdict}>
      <p class="typed-word"><Icon name={good ? "check" : verdict === "part" ? "info" : "x"} size={16} />{verdictWords(judged)}</p>
      <p class="typed-text"><span class="sr-only">You typed: </span><span dir="auto" class="words lines"><Marks bits={judged.typed} /></span></p>
      {mixed !== undefined && <p class="muted typed-note">That is the answer to “<Words>{mixed}</Words>”.</p>}
    </div>
  );
}
/** The answer, with the words that were left out marked. */
export const AnswerWords = ({ judged, children }: { judged: Judged | undefined; children: string }) =>
  judged?.verdict === "part" ? <span dir="auto" class="words lines">{judged.answer.map((b, i) => (b.is === "off" ? <mark key={i}>{b.text}</mark> : b.text))}</span> : <Words lines>{children}</Words>;
