// Everything as one table: a row for each set, with the numbers as they were typed and their units beside them. Pure.
import type { WorkoutOut } from "./answers";
import { clock } from "./sets";

/** A cell a spreadsheet would run as a formula gets an apostrophe in front, and so does one that begins like that already, so the reader knows which was put there; quotes where the text needs them. */
export function cell(v: string | number | undefined): string {
  if (v === undefined) return "";
  if (typeof v === "number") return String(v);
  const safe = /^\s*'*[=+\-@\t]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

const HEAD = ["Date", "Workout", "Exercise", "Set", "Weight", "Weight unit", "Reps", "Distance", "Distance unit", "Time", "Seconds", "Note", "Workout number"];
/** Only where there are warm-ups: a table without them stays as it was. */
const SET_TYPE = "Set type";

/** `workouts` in the order they are to stand. The number at the end tells two of one day apart when the file is read again. */
export function toCsv(workouts: readonly WorkoutOut[]): { csv: string; rows: number } {
  const warm = workouts.some((w) => w.exercises.some((e) => e.sets.some((s) => s.warmUp)));
  const rows = workouts.flatMap((w, k) => w.exercises.flatMap((e, n) => e.sets.map((s, i) => [
    w.date, w.name, e.name, i + 1, s.weight, s.weightUnit, s.reps, s.distance, s.distanceUnit, s.seconds === undefined ? undefined : clock(s.seconds), s.seconds, n === 0 && i === 0 ? w.note || undefined : undefined, k + 1, ...(warm ? [s.warmUp ? "Warm-up" : undefined] : []),
  ])));
  return { csv: `${[warm ? [...HEAD, SET_TYPE] : HEAD, ...rows].map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`, rows: rows.length };
}
