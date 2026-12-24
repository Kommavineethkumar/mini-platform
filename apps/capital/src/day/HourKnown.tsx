// The two quiet lines the day adds to the forms: what is in the way of a chosen time, and what is known about an hour being
// closed. Each stays in the page while empty, so a screen reader hears it when it gets its words.
import { clockWord } from "../planTimes";
import "./day.css";

function QuietLine({ kind, words, action, onAction }: { kind: string; words: string; action: string; onAction: (() => void) | undefined }) {
  return <div class={words ? `day-line ${kind}` : "sr-only"}>
    <p aria-live="polite">{words}</p>
    {words && onAction && <button type="button" onClick={onAction}>{action}</button>}
  </div>;
}

/** Said under the plan form, with the next open hour one press away. The hour can still be planned as it is. */
export const InTheWay = ({ words, open, onUse }: { words: string; open: string | null; onUse: (time: string) => void }) =>
  <QuietLine kind="in-the-way" words={words} action={`Use ${clockWord(open)}`} onAction={open === null ? undefined : () => onUse(open)}/>;

/** Offered under "Actual activity", and put there only when it is pressed. */
export const HourKnown = ({ words, onUse }: { words: string; onUse: () => void }) =>
  <QuietLine kind="hour-known" words={words} action="Use this" onAction={onUse}/>;
