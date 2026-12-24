// The parts of a routine's sheet (RoutineSheet.tsx) for one that covers for a teammate (../teamCover.ts): the teammate's times and
// the end in this person's own clock, which are not theirs to change, and what the recipe does, as it is on this Mini.
import { useMemo } from "preact/hooks";
import { type Recipe, type Routine, deviceTzOffset, deviceZone, formatWhen, midLine, nextRuns } from "../core";
import { ended } from "../skip";
import { asOpened } from "../suggestions";
import { type Cover, type Times, dayWords, timesWords } from "../teamCover";
import { inside } from "../teamRuns";
import { ReviewBody, useReview } from "./RecipeFile";

/** So many of the runs to come are named before the rest is only counted. */
const NAMED = 3, COUNTED = 50;

export interface Covering extends Times { until: number; of: NonNullable<Routine["cover"]> }

/** From the ask that is answered, or from the routine that answered one and is not over. */
export function coveringOf(c: Cover | undefined, r: Routine | undefined): Covering | null {
  if (c) return { schedule: c.schedule, tz: c.tz, until: c.until, of: { item: c.item, person: c.person, name: c.by, ask: c.id, day: c.day } };
  return r?.cover && r.endsAt !== undefined && !ended(r, Date.now()) ? { schedule: r.schedule, tz: r.tzOffsetMinutes, until: r.endsAt, of: r.cover } : null;
}
export const coverRoutine = (r: Routine, c: Covering): Routine => {
  const { triggerOnEvent: _t, cooldownSec: _c, after: _a, when: _w, ...rest } = r;
  return { ...rest, schedule: c.schedule, tzOffsetMinutes: c.tz, endsAt: c.until, cover: c.of };
};
export const runsLeft = (c: Covering): number[] => nextRuns(c.schedule, c.tz, Date.now(), COUNTED).filter((t) => t < c.until);

export function CoverWhen({ covering: c, runs }: { covering: Covering; runs: readonly number[] }) {
  const at = (t: number) => midLine(formatWhen(t, deviceTzOffset(t), Date.now(), deviceZone())), more = runs.length - NAMED;
  return (
    <section class="rc-group" aria-label="When it runs">
      <div class="cap">When it runs</div>
      <div class="rv-text">{timesWords(c)}, as <bdi>{c.of.name}</bdi> runs it.</div>
      <div class="rc-sub">{runs.length ? `By your clock: ${runs.slice(0, NAMED).map(at).join(", ")}${more > 0 ? ` and ${runs.length === COUNTED ? "many" : more} more` : ""}. ` : "No run is left before the cover ends. "}
        Nothing starts from {at(c.until)} on, when {dayWords(c.of.day)} begins where <bdi>{c.of.name}</bdi> is. A run missed while this computer is asleep is not made up for after that.</div>
    </section>
  );
}

export function CoverDoes({ recipe }: { recipe: Recipe }) {
  const opened = useMemo(() => { const o = asOpened(recipe, true); return { ...o, askedFull: false, recipe: { ...o.recipe, mode: recipe.mode } }; }, [recipe]);
  return <ReviewBody opened={opened} reviewing={useReview(opened.recipe)} came={{ it: "Your copy", any: "A recipe", waits: "looked over" }} />;
}
