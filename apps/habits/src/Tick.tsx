// The one big press of a habit: a tick, or one more of an amount with a small minus beside it to correct it.
import { Icon, IconButton } from "@mini/kit";
import { useRef } from "preact/hooks";
import type { HabitView } from "./core";
import { usePop } from "./motion";

/** What a press sends, and how much the day will then hold. */
export type OnTick = (h: HabitView, input: { done?: boolean; add?: number }, amount: number) => void;

export function Tick({ habit, onTick }: { habit: HabitView; onTick: OnTick }) {
  const { state, amount } = habit.today, done = state === "done", counts = habit.amount > 1;
  const mark = useRef<HTMLSpanElement>(null);
  usePop(mark, `${state} ${amount}`);
  const ofAll = `${amount} of ${habit.amount}${habit.unit ? ` ${habit.unit}` : ""}`;
  const label = counts ? `Add one to ${habit.name}, ${ofAll}` : `${habit.name}, done today`;
  const press = () => (counts ? onTick(habit, { add: 1 }, amount + 1) : onTick(habit, { done: !done }, done ? 0 : 1));
  return (
    <span class="tick-box">
      {counts && amount > 0 && state !== "skipped" && <span class="in-row" data-col="less"><IconButton icon="minus" label={`Take one away from ${habit.name}`} onClick={() => onTick(habit, { add: -1 }, amount - 1)} /></span>}
      <button type="button" class="tick" data-col="tick" data-state={state} data-counts={counts ? "" : undefined} aria-label={label} aria-pressed={counts ? undefined : done} title={counts ? `Add one, ${ofAll}` : done ? "Untick" : "Tick"}
        style={counts && !done ? { "--part": `${Math.round((amount / habit.amount) * 100)}%` } : undefined} onClick={press}>
        <span ref={mark} class="tick-mark">{state === "skipped" ? <span class="dash" /> : <Icon name={counts && !done ? "plus" : "check"} size={18} stroke={2} />}</span>
      </button>
    </span>
  );
}
