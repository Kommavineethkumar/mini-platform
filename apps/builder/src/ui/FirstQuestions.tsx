// A question first, in the chat: the one or two things Builder asks before it makes an app that was hardly described
// (core/app/questions.ts). An answer is one tap, or typed in the box below; Choose for me makes the app without one.
import { Button, Chip, ChipGroup, Icon } from "@mini/kit";
import { useId } from "preact/hooks";
import type { PlanQuestion } from "../core/app/questions";

export interface FirstQuestionsProps {
  questions: readonly PlanQuestion[];
  /** The answers tapped so far, one place for each question. */
  picks: readonly (string | undefined)[];
  onPick: (question: number, choice: string) => void;
  /** Make the app now: what is not answered, Builder chooses. */
  onSkip: () => void;
}

export function FirstQuestions({ questions, picks, onPick, onSkip }: FirstQuestionsProps) {
  const id = useId();
  const taps = questions.some((q) => q.choices.length > 0);
  return (
    <>
      {questions.map((q, i) => (
        <div key={q.question} class="bd-first-q">
          <p class={i === 0 ? "bd-turn-say bd-turn-line" : "bd-turn-say bd-turn-skip"}>{i === 0 && <span class="bd-turn-mark agent" aria-hidden="true"><Icon name="agent" size={14} /></span>}<span id={`${id}-${i}`}>{q.question}</span></p>
          {q.choices.length > 0 && (
            <ChipGroup class="bd-first-a" labelledBy={`${id}-${i}`}>
              {q.choices.map((c) => (
                // With one question a tap makes the app; with two it stays pressed until the other has its answer.
                <Chip key={c} {...(questions.length > 1 ? { pressed: picks[i] === c } : {})} onClick={() => onPick(i, c)}>{c}</Chip>
              ))}
            </ChipGroup>
          )}
        </div>
      ))}
      <p class="bd-turn-hint muted small">{!taps ? "Type your answer below and Builder will make the app." : questions.length > 1 ? "Pick one for each, or type your answer below." : "Pick one, or type your answer below."}</p>
      <div class="bd-turn-foot bd-turn-skip">
        <Button size="sm" onClick={onSkip}>{picks.some(Boolean) ? "Choose the rest for me" : "Choose for me"}</Button>
      </div>
    </>
  );
}
