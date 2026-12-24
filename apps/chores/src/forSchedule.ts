// The day each chore is next due, for Schedule to show beside the person's events (`dates.items`, developer/dates-items.md).
// One that is late is something for today. A paused one, and one nobody has done yet, has no day.
// Its id stays when its day moves, so time set aside for it in Schedule can follow it. Pure.
import type { DateItem } from "@mini/sdk/dates";
import type { ChoreRow } from "./core";
import { capital } from "./days";

export const choreDates = (rows: readonly ChoreRow[], today: string): DateItem[] => rows.flatMap((r): DateItem[] => (r.status === "paused" || !r.due ? [] : [{
  id: r.id, title: r.name, day: r.due < today ? today : r.due,
  detail: [r.due < today ? capital(r.when) : capital(r.rhythm), r.place].filter(Boolean).join(", "), open: { view: "main", params: { chore: r.id } },
  ...(r.doneToday ? {} : { done: { label: "Mark done", said: "Marked done", action: "chores.done.v1", input: { id: r.id } } }),
}]));
