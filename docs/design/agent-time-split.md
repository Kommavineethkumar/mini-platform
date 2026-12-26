# Where the time went

Labs, off by default: Settings › Labs › Where the time went (Agent setting `labsTimeSplit`).

## What it is

A run's details in the Agent end with a trace: one bar per step on a shared time line. The trace answers "what ran
when", but not the question people actually ask after a slow run: *why did that take four minutes?* Most of the time a
slow run was not slow at all. It was waiting for you to approve something.

With the lab on, one strip sits above the trace. It is the run's whole length, left to right, coloured by what the run
was doing at each moment:

- **thinking** (a model turn), in the Agent's colour,
- **using tools** (an action, a helper agent), in ink,
- **waiting for you** (an approval it asked for, a question it put to you), in the warning colour,
- **between steps** (nothing recorded), as a hairline.

Under it, a small key with each share as a percentage and one sentence:

> Took 4m 12s: 1m 50s thinking, 1m 30s waiting for you and 50s using tools.

While the run is waiting on you, the sentence leads with it and counts up each second ("Waiting for you for 42s. So far
1m 4s: …"), and the waiting stretch at the end of the strip grows with it. When waiting was the largest share of a
finished run, one more line names the step that kept it waiting longest, so the person knows which approval to make
a standing rule for.

## Where the idea came from

affectUI (affectui.com), a library of components for agent interfaces. Two of its pieces, taken as ideas only (no art,
code or wording): **Agent Time Split**, a strip of ticks showing time spent working, on tools, waiting for you and idle,
with each share listed; and **Blocked on You**, stretches that mark each wait for your approval and grow until you
respond.

## What Mini adds

- **The wait is measured, not guessed.** The loop now records each stretch a step spent waiting on a person's answer
  (`Step.waits`, at most eight per step), from the moment the request went pending to the moment it was answered. A
  long-poll round that times out keeps the same wait open, so one approval is one stretch. Without this, an action that
  waited two minutes for you would read as two minutes of "using tools".
- **Overlap is counted once.** When a helper agent works while an action waits, the moment counts as waiting first,
  then tools, then thinking. The shares always add up to the run's length.
- **It names the wait worth removing.** The extra line points at the one approval that cost the most, in the trace's
  own words, with card and routing numbers masked as everywhere else in the run view.
- **Calm by default.** No motion: the strip and key are static, a live run's clock moves once a second, and the strip
  is hidden from screen readers in favour of the sentence, which says the same thing.

## What it does not do

It reads the run it is shown and changes nothing. Older runs (recorded before `Step.waits`) still split; an action's
wait then reads as the action's own time. A question the agent asked counts as waiting for its whole length.

Files: `apps/agent/src/ui/timeSplitModel.ts` (the split and the words), `apps/agent/src/ui/TimeSplit.tsx` (the strip),
`apps/agent/src/core/loop.ts` (recording waits), `apps/agent/test/time-split.test.tsx`.
