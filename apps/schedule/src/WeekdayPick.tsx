// "On": which weekdays a weekly event is on, under Repeat in the event form.
import { Button } from "@mini/kit";
import type { WeekStart } from "./model";
import { longDay, shortDay, weekFrom } from "./onDays";

export function WeekdayPick({ on, weekStart, disabled, onToggle }: { on: string; weekStart: WeekStart; disabled: boolean; onToggle: (weekday: number) => void }) {
  return (
    <div class="on-days">
      <span class="lbl" aria-hidden="true">On</span>
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset draws its own frame and legend, and the form lays these seven in one row. */}
      <div role="group" aria-label="On these days">
        {weekFrom(weekStart).map((d) => (
          // The last one left stays: an event is on some day.
          <Button key={d} size="sm" pressed={on.includes(String(d))} label={longDay(d)} disabled={disabled} onClick={() => onToggle(d)}>{shortDay(d)}</Button>
        ))}
      </div>
    </div>
  );
}
