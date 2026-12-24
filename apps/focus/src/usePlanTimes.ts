// The times that suit a plan (planTimes.ts), asked of Schedule once when the form for one opens: never as Focus opens. Without a
// Schedule, or one that does not answer, there are none and nothing is said about it.
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { HOURS_ACTION, workDaysOf, type WorkDays } from "./focusGoal";
import { actionIds, samePlace, type TaskPlace } from "./focusTasks";
import { here } from "./FocusTasksView";
import { EVENTS_ACTION } from "./nextEvent";
import { daysToAsk, takenOf, timesThatFit, type Fitting, type Span, type Taken } from "./planTimes";

/** `mine`: the times the person is in for already. */
export function usePlanTimes(on: boolean, minutes: number, mine: readonly Span[]): Fitting | undefined {
  const [read, setRead] = useState<{ place: TaskPlace; at: number; taken: Taken; work: WorkDays }>();
  useEffect(() => {
    const place = here();
    if (!on || !place) return;
    let live = true;
    const current = () => live && samePlace(place, here());
    void (async () => {
      // Mini is asked which actions are here first, so a Schedule that is not installed is never asked.
      const ids = await Promise.resolve().then(() => mini.cap("actions.invoke", "list", {})).then(actionIds, () => null), at = Date.now();
      const ask = async (action: string) => (current() && ids?.has(action) ? mini.call<unknown>(action, daysToAsk(at)).catch(() => null) : null);
      const [events, hours] = await Promise.all([ask(EVENTS_ACTION), ask(HOURS_ACTION)]), taken = takenOf(events);
      if (current()) setRead(taken ? { place, at, taken, work: workDaysOf(hours) } : undefined);
    })();
    return () => { live = false; };
  }, [on]);
  if (!on || !read || !samePlace(read.place, here())) return undefined;
  // Looked for from the moment Schedule answered, so that they stay where they are while the form is open.
  const fit = timesThatFit({ ...read.taken, mine: [...read.taken.mine, ...mine] }, read.work, minutes, read.at), times = fit.times.filter((t) => t > Date.now());
  return times.length ? { ...fit, times } : undefined;
}
