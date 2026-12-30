// The days Schedule may show beside a person's events, once they picked Countdowns there (developer/dates-items.md): each day that is
// still counted to, and the steps on the way that have a day of their own. Never the note. Pure.
import type { DateItem } from "@mini/sdk/dates";
import type { Row } from "./core";
import { addDays, addMonths, dayInYear, parts } from "./days";

/** How many times one that comes round every week is shown. Those of every month and year fill the days asked for. */
const WEEKS = 8;

/** The days one that comes round is on from `r.day` to `to`. */
function timesOf(r: Row, to: string): string[] {
  const days = [r.day], [year] = parts(r.day);
  for (let n = 1; n < 40; n++) {
    // Counted from the date itself: the 31st is the 31st again after a shorter month, and 29 February again in a leap year.
    const next = r.yearly ? dayInYear(r.date, year + n) : r.every === "month" ? monthOn(r, n) : r.every === "week" && n < WEEKS ? addDays(r.day, n * 7) : null;
    if (next === null || next > to) break;
    days.push(next);
  }
  return days;
}
/** The day `n` months after the next one, by the day of the month the countdown has. */
function monthOn(r: Row, n: number): string {
  const [y1, m1] = parts(r.date), [y2, m2] = parts(r.day);
  return addMonths(r.date, (y2 - y1) * 12 + (m2 - m1) + n);
}

export function countdownDates(rows: readonly Row[], today: string, to: string): DateItem[] {
  return rows.flatMap((r): DateItem[] => {
    if (r.day < today) return [];
    const open = { view: "main", params: { countdown: r.id } }, round = !!r.yearly || !!r.every;
    const days = (round ? timesOf(r, to) : [r.day]).map((day): DateItem => ({
      // One that comes round is another date each time; any other keeps its id when its day is changed.
      id: round ? `${r.id}@${day}` : r.id, title: r.name, day, ...(r.time ? { time: r.time } : {}),
      ...(r.yearly ? { detail: "Every year" } : r.every ? { detail: `Every ${r.every}` } : {}), open,
      ...(round ? {} : { move: { action: "countdowns.update.v1", input: { id: r.id }, day: "date" } }),
    }));
    const steps = (r.steps ?? []).flatMap((s): DateItem[] => (s.done || !s.date ? [] : [{
      id: `${r.id}/${s.id}`, title: s.text, day: s.date < today ? today : s.date, detail: r.name, open,
      done: { label: "Mark done", said: "Marked done", action: "countdowns.step.tick.v1", input: { id: r.id, step: s.id } },
    }]));
    return [...days, ...steps];
  });
}
