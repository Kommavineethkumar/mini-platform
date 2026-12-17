# How the plan went (Labs)

Settings › Labs › **How the plan went** (Agent app setting `labsPlanActual`, off by default).

## What it does

A run's checklist in the Agent's run details now reads against what happened:

- each item shows how long it took, or how long it has taken so far while it is being worked on;
- items the agent added after its first checklist are marked "added";
- the item that clearly took the most time is picked out in amber;
- one line under the list says how the plan went, for example: *The plan had 4 steps, and 2 more were added along the way.
  "Draft the reply" took longest: 2m 10s.*

With the switch off, the checklist is exactly as it was.

## Where the idea came from

affectUI's **Plan vs Actual** pattern (ideas only; no art, code or wording taken): compare the steps an agent planned with
what it actually did, flag the overruns, and show drift. Mini's version differs in three ways:

1. **It reads the checklist the agent already keeps.** There is no second plan to maintain; the run's first checklist *is*
   the plan, and anything that appears later counts as added along the way. Nothing new is asked of the model.
2. **It speaks in times, not estimates.** The model gives no time estimates, so there is no "planned 2m, took 5m". The
   honest comparison is between the steps: which took the bulk of the run, and how much the plan grew.
3. **It stays quiet unless something stands out.** An item is picked out only when there are three timed items or more,
   it took over 40% of their time and at least five seconds. A run that went to plan gets one plain line.

It pairs with **Where the time went** (`labsTimeSplit`), which splits the same run by what it was doing (thinking, tools,
waiting for you). Together they answer "where did the time go" by kind and by step.

## How it works

- `apps/agent/src/core/todoTimes.ts` — `stampTodo(prev, next, at, firstOfRun)`. Every save of the checklist (`todo`,
  `todo_update`) carries the times of the items it keeps (matched by id, else by the same text) and stamps the rest:
  `addedAt`, `startedAt` when an item is first in progress, `doneAt` when it is first done, and `planned` for items of the
  run's first list. Times the model sends are ignored. An item marked done without ever being in progress is counted from
  when the list last changed. Recorded always (a few numbers per item); never sent to the model.
- `apps/agent/src/ui/planActualModel.ts` — `planActual(items, run, now)`: the rows (took, going, added, longest) and the
  sentence. Null for a list saved before times were kept, so older runs show the plain checklist. Times never reach before
  the run's start, so an item carried over from an earlier run counts only this run's part.
- `apps/agent/src/ui/PlanActual.tsx` — `usePlanActual` follows the switch live; `PlanTodoList` ticks once a second while an
  item is in progress in a live run, and hands `TodoList` its marks.
- Tests: `apps/agent/test/plan-actual.test.tsx`.

## Accessibility and motion

The time is text in the row, not a bar. "added" is followed by a visually hidden "along the way" so a screen reader hears
it as a phrase. The longest item is marked by colour and weight together, and the sentence names it, so colour is never
the only signal. No motion.
