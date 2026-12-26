// The answers of a question and what people picked: the same rows for a question in an item's discussion (ItemQuestion.tsx) and for a poll
// (PollCard.tsx), the fields that write them, and a hook that draws again when a question closes by itself.
import { useEffect, useState } from "preact/hooks";
import { Icon, RollingTally, useTooltip } from "@mini/kit";
import { ANSWERS_MAX, ANSWER_MAX, answerWords, myPicks, namesOf, type Question, type Tally } from "../state/itemQuestionLogic";
import "./questionAnswers.css";

/** Draw again when a question closes by itself. */
export function useEnd(until: number | undefined): void {
  const [, again] = useState(0);
  useEffect(() => {
    const left = until ? until - Date.now() : 0;
    if (left <= 0 || left >= 2 ** 31) return;
    const wait = setTimeout(() => again((n) => n + 1), left + 20);
    return () => clearTimeout(wait);
  }, [until]);
}

const upper = (names: string): string => names[0].toLocaleUpperCase() + names.slice(1);

/** `can`: this person may pick. Without it, who picked what stands under each answer. `known`: what people picked could be read. */
export function Answers({ q, tally, me, nameOf, can, known, onPress }: { q: Question; tally: Tally; me: string | undefined; nameOf: (address: string) => string; can: boolean; known: boolean; onPress: (answer: number) => void }) {
  const mine = myPicks(tally, me);
  return (
    <ul class="qans">
      {q.answers.map((answer, i) => {
        const who = tally.picked[i], names = namesOf(who, me, nameOf, tally.via), share = tally.people ? who.length / tally.people : 0;
        return <li key={answer}>{can
          ? <AnswerButton answer={answer} who={who} names={names} share={share} on={mine.includes(i)} onPress={() => onPress(i)} />
          : <div class="idisc-ans">
            {known && !tally.lost && <span class="idisc-ans-bar" style={{ "--share": share }} aria-hidden="true" />}
            <span class="idisc-ans-t">{answer}</span>
            {known && !tally.lost && <><span class="idisc-ans-n">{who.length}</span>{names && <span class="idisc-ans-w">{upper(names)}</span>}</>}
          </div>}</li>;
      })}
    </ul>
  );
}

/** One answer. A press picks it, and a press on one's own takes it back. Who picked it is in its name, and beside it on hover and focus. */
function AnswerButton({ answer, who, names, share, on, onPress }: { answer: string; who: readonly string[]; names: string; share: number; on: boolean; onPress: () => void }) {
  const { anchor, tip } = useTooltip({ label: names ? upper(names) : "No one yet" });
  // The tick pops in for a press, and is simply there on what was picked before.
  const [touched, setTouched] = useState(false);
  return (
    <>
      <button type="button" class="idisc-ans" aria-pressed={on} aria-label={answerWords(answer, who, names)} data-touched={touched ? "" : undefined} onClick={() => { setTouched(true); onPress(); }} {...anchor}>
        <span class="idisc-ans-bar" style={{ "--share": share }} aria-hidden="true" />
        <span class="idisc-ans-t">{answer}</span>
        <span class="idisc-ans-n">{on && <Icon name="check" size={13} />}<RollingTally value={who.length} /></span>
      </button>
      {tip}
    </>
  );
}

/** The answers with one empty field after them, up to the most there can be. */
const fields = (answers: readonly string[]): string[] => (answers.length < ANSWERS_MAX && answers.every((a) => a.trim()) ? [...answers, ""] : [...answers]);
export function AnswerFields({ answers, readOnly, onChange }: { answers: readonly string[]; readOnly: boolean; onChange: (answers: string[]) => void }) {
  return (
    <div class="idisc-answers">
      {fields(answers).map((a, i, all) => <input key={i} class="inp" aria-label={`Answer ${i + 1}`} placeholder={i < 2 ? `Answer ${i + 1}` : "Another answer (optional)"} maxLength={ANSWER_MAX} value={a} readOnly={readOnly}
        onInput={(e) => onChange(all.map((x, n) => (n === i ? e.currentTarget.value : x)))} />)}
    </div>
  );
}
