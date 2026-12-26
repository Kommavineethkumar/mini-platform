// Small parts the usual-day pages and the repeat form share.
import { Checkbox } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { categoryName } from "../core";
import { HOUR, toMinutes } from "../dayTime";
import { clockWord } from "../planTimes";
import { firstWeekday } from "../weekPlan";
import { colourOf, shapeSpan, weekdayName, weekdaysWords, weekOrder } from "./model";

/** A day as a strip: each hour where it stands, in the colour of what it is for. The words beside it say the same. */
export function DayShape({ hours }: { hours: readonly { id: string; startTime: string; intention: string; category: string }[] }) {
  const { from, to } = shapeSpan(hours), at = (min: number) => `${((min - from) / (to - from)) * 100}%`;
  const marks = [6, 9, 12, 15, 18, 21].map((h) => h * HOUR).filter((m) => m > from && m < to);
  return <div class="ud-shape" aria-hidden="true">
    <div class="ud-track">
      {marks.map((m) => <i key={m} class="ud-tick" style={{ insetInlineStart: at(m) }}/>)}
      {hours.map((h) => <span key={h.id} class="ud-block" data-cat={colourOf(h.category)} title={`${clockWord(h.startTime)} ${h.intention}`} style={{ insetInlineStart: at(toMinutes(h.startTime) ?? 0), width: `${(HOUR / (to - from)) * 100}%` }}/>)}
    </div>
    <div class="ud-scale">{marks.map((m) => <span key={m} style={{ insetInlineStart: at(m) }}>{clockWord(`${String(m / HOUR).padStart(2, "0")}:00`).replace(/:00/, "")}</span>)}</div>
  </div>;
}

/** What an hour is for, as a small square of its colour and its name. */
export const Kind = ({ category }: { category: string }) => <span class="ud-kind"><i data-cat={colourOf(category)} aria-hidden="true"/>{categoryName(category)}</span>;

const QUICK = [{ label: "Monday to Friday", days: [1, 2, 3, 4, 5] }, { label: "Every day", days: [1, 2, 3, 4, 5, 6, 7] }];
const same = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((n) => b.includes(n));
/** Which weekdays something comes back on. */
export function Weekdays({ value, onChange }: { value: readonly number[]; onChange: (days: number[]) => void }) {
  const first = firstWeekday();
  return <fieldset class="ud-days"><legend>On these days</legend>
    <div class="ud-week7">{weekOrder(first).map((n) => <button key={n} type="button" class="ud-dayb" aria-pressed={value.includes(n)} aria-label={weekdayName(n, "long")}
      onClick={() => onChange(value.includes(n) ? value.filter((d) => d !== n) : [...value, n].sort())}>{weekdayName(n)}</button>)}</div>
    <div class="ud-quick">{QUICK.map((q) => <button key={q.label} type="button" class="intent-chip" aria-pressed={same(value, q.days)} onClick={() => onChange([...q.days])}>{q.label}</button>)}</div>
    <span class="sr-only" role="status">{value.length ? weekdaysWords(value, first) : "No day chosen"}</span>
  </fieldset>;
}

/** One line of a preview: ticked or not, and why it is left out. */
export const TickLine = ({ checked, disabled, onChange, label, why, clash }: { checked: boolean; disabled?: boolean; onChange: (on: boolean) => void; label: ComponentChildren; why?: string; clash?: boolean }) =>
  <Checkbox checked={checked} disabled={disabled} onChange={onChange} label={label} sub={why ? <span class={clash ? "ud-clash" : undefined}>{why}</span> : undefined}/>;
