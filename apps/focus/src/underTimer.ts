// What stands under the timer, and in which order. The timer is the first thing on the screen, so only one card or line speaks
// under it at a time. This is the one place that decides which; App.tsx draws what it says. Pure.
//
// Before a block, the first of these that has something to say:
//   1. planned     what the plan for today says is now or next, with the next event of the day in the same card (PlannedCard.tsx)
//   2. eventClose  the next event, when a block of the chosen length would run into it, or a break or a finished block is on screen
//   3. step        the next step the person left themselves (NextStep.tsx)
//   4. eventLater  the next event, further off (NextEventView.tsx)
//   5. tasks       the person's open tasks (FocusTasksView.tsx). When something above speaks they fold into one row, still a press away
//   6. goal        the goal for the week (WeekGoal.tsx). When something above speaks it stands with the week's bars further down
//
// While a block is paused, "What pulled you away?" (PulledAway.tsx) is asked first: the field to park a thought waits until "A thought" is
// pressed or a line in it is half written, and the row of sites until the question is answered or the block goes on (`underPause`).
//
// Not counted: the ways to set up a block (Plan a few blocks, the suggestions for a first block, Custom preset, and the row of sites that wait, SitesWait.tsx, last of all);
// they are part of the form, as the lengths are. Nor is an answer to the person's own press ("Put aside for today. Undo"),
// or what they opened themselves: they asked for it.

export const ORDER = ["planned", "eventClose", "step", "eventLater", "tasks", "goal"] as const;
export type Speaker = (typeof ORDER)[number];

export interface UnderTimer {
  /** The one that speaks. */
  speaks: Speaker | undefined;
  event: boolean;
  step: boolean;
  /** The open tasks as a list, or folded into one row. */
  tasks: "list" | "folded";
  goal: "under" | "below";
}

/** What stands under a block that runs or is paused. `asks`: the question about the pause is up; `writing`: a thought is half written. */
export function underPause(p: { asks: boolean; reason: string | undefined; writing: boolean }): { park: boolean; sites: boolean } {
  return { park: !p.asks || p.reason === "thought" || p.writing, sites: !p.asks || p.reason !== undefined };
}

/** `has`: which of them have something to say. */
export function underTimer(has: Partial<Record<Speaker, boolean>>): UnderTimer {
  const speaks = ORDER.find((s) => has[s]);
  return { speaks, event: speaks === "eventClose" || speaks === "eventLater", step: speaks === "step", tasks: speaks === "tasks" || speaks === undefined ? "list" : "folded", goal: speaks === "goal" ? "under" : "below" };
}
