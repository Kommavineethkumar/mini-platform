// The same recipe run again on the same day leaves a second note of the same name ("Thursday 2026-12-24" at 8 and at noon). This
// finds the older ones, so the person can keep only the newest: each goes the way "Undo this run" would take it, so a note
// that was edited since stays. Only the same day: one from yesterday is a note of its own. Pure.
import type { RunRecord } from "./core";
import type { EarlierRun } from "./earlierRuns";
import { type Listing, didOf } from "./runDid";
import type { LeftStep } from "./runHints";

export interface Older { run: RunRecord; step: number; name: string; /** The note, to see that it is still there. */ noteId?: string }

const MADE = "notes.create.v1";
const madeIn = (run: RunRecord, actions: readonly Listing[], now: number) => (didOf(run, actions, now)?.changed ?? []).filter((c) => run.steps[c.step]?.action === MADE && c.name && !c.undone);

/** Notes that earlier runs of today made under a name this run used again, the newest first. `day` tells the days apart (local). */
export function olderOnes(run: RunRecord, earlier: readonly EarlierRun[], actions: readonly Listing[], now: number, day: (at: number) => string): Older[] {
  const names = new Set(madeIn(run, actions, now).map((c) => c.name));
  if (!names.size) return [];
  return earlier.filter((e) => e.run.id !== run.id && e.run.at <= run.at && day(e.run.at) === day(run.at))
    .flatMap((e) => madeIn(e.run, actions, now).flatMap((c) => (c.name && names.has(c.name) && c.undo ? [{ run: e.run, step: c.step, name: c.name, ...(c.open?.params.noteId ? { noteId: c.open.params.noteId } : {}) }] : [])));
}

const and = (list: readonly string[]): string => (list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`);

const TIMES = 2;
/** "Notes also has “Thursday 2026-12-24” from the run at 17:03.", or how many when the times would be a list. */
export function olderWords(older: readonly Older[], clock: (at: number) => string): string {
  const names = [...new Set(older.map((o) => `“${o.name}”`))], times = [...new Set(older.map((o) => clock(o.run.at)))].reverse();
  const from = older.length > TIMES && names.length === 1 ? `${older.length} earlier runs today` : `${times.length === 1 ? "the run" : "the runs"} at ${and(times)}`;
  return `Notes also has ${and(names)} from ${from}.`;
}

/** What came of it: "Moved to Trash in Notes.", or why one stayed. */
export function keptOneWords(moved: number, left: readonly Pick<LeftStep, "why">[]): string {
  const went = moved ? `${moved === 1 ? "The older note is" : `${moved} older notes are`} in Trash in Notes.` : "";
  return [went, ...new Set(left.map((l) => `${moved ? "Another" : "The older note"} stays. ${l.why}`))].filter(Boolean).join(" ");
}
