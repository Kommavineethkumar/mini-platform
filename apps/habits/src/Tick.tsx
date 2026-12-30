// The one big press of a habit: a tick, or more of an amount with a small minus beside it to correct it.
import { Icon, IconButton } from "@mini/kit";
import { useRef } from "preact/hooks";
import { type HabitView, num, stepOf, stepWords } from "./core";
import { usePop } from "./motion";

/** What a press sends, and how much the day will then hold. */
export type OnTick = (h: HabitView, input: { done?: boolean; add?: number }, amount: number) => void;

export function Tick({ habit, onTick }: { habit: HabitView; onTick: OnTick }) {
  const { state, amount } = habit.today, done = state === "done", counts = habit.amount > 1, by = stepOf(habit.amount), less = Math.max(0, amount - by);
  const mark = useRef<HTMLSpanElement>(null);
  usePop(mark, `${state} ${amount}`);
  const ofAll = `${num(amount)} of ${num(habit.amount)}${habit.unit ? ` ${habit.unit}` : ""}`;
  // A box that is ticked or not: "done today" on a button that is only not pressed sounds as if it were done.
  const label = counts ? `${stepWords(habit.amount)} to ${habit.name}, ${ofAll}${state === "skipped" ? ", skipped today" : ""}` : `${habit.name}, today${state === "skipped" ? ", skipped" : state === "unread" ? ", could not be read" : ""}`;
  const press = () => (counts ? onTick(habit, { add: by }, amount + by) : onTick(habit, { done: !done }, done ? 0 : 1));
  return (
    <span class="tick-box">
      {counts && amount > 0 && state !== "skipped" && <span class="in-row" data-col="less"><IconButton icon="minus" label={`${stepWords(habit.amount, true)} from ${habit.name}`} onClick={() => onTick(habit, { add: -by }, less)} /></span>}
      {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: a button that counts has neither the role nor the state; the check cannot read a role held in an expression */}
      <button type="button" class="tick" data-col="tick" data-state={state} data-counts={counts ? "" : undefined} role={counts ? undefined : "checkbox"} aria-label={label} aria-checked={counts ? undefined : done} title={counts ? `${stepWords(habit.amount)}, ${ofAll}` : done ? "Untick" : "Tick"}
        style={counts && !done ? { "--part": `${Math.round((amount / habit.amount) * 100)}%` } : undefined} onClick={press}>
        <span ref={mark} class="tick-mark">{state === "skipped" ? <span class="dash" /> : state === "unread" ? <Icon name="warn" size={18} /> : <Icon name={counts && !done ? "plus" : "check"} size={18} stroke={2} />}</span>
      </button>
    </span>
  );
}
