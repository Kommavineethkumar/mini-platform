# While you were away (Labs)

Settings › Labs › **While you were away** (Agent app setting `labsAwayRecap`, off by default).

## What it does

A long run keeps going while you do something else. When you come back to its details after the view was hidden for at
least 20 seconds (another app in front, the panel parked, the window in the background), one quiet card near the top says
what happened meanwhile:

- **how long you were away**, at the right of the card;
- **where the run stands now**, in one sentence: it finished, stopped at its step limit, is waiting for you, got its answer
  and kept going, stopped, was interrupted, ran into an error, or kept working;
- **the steps it took**, by title, at most four, with "and N more steps" for the rest; a step that waits for you, was
  declined, failed or stopped says so;
- **what else moved**: checklist items done, files written, and money spent when the run's cost is priced.

**Got it** puts the card away. When the run did not move while you were away, or you were away only briefly, there is no
card. With the switch off, nothing is drawn.

The card follows the run's catch-up read for three seconds after you come back, then holds still, so steps the run takes
while you watch are not counted as "while you were away". Step titles are shown with card and account numbers masked, as the
rest of the run view shows them. Nothing is stored or sent: the snapshot lives only in the open view.

## Where the idea came from

affectUI's **Away Summary** pattern (ideas only; no art, code or wording taken): when a person returns to an agent that kept
working, summarise what happened rather than make them read the trace. Mini's version is shaped by three choices:

1. **It leads with where the run stands, not with a count.** The first thing you need on coming back is whether anything
   waits on you; the card says that in a sentence and marks itself when the run waits.
2. **It names the steps.** Counts alone ("9 steps") do not tell you whether the run did what you expected; four titles
   usually do, and the trace below has the rest.
3. **It is honest about time.** It only speaks when you were really away and the run really moved, and it stops counting
   once you are back.

## Where it lives

- `apps/agent/src/ui/awayRecapModel.ts`: the snapshot, the recap and its words (pure).
- `apps/agent/src/ui/AwayRecap.tsx`: the switch, the view's comings and goings (the SDK's `onActive`, or the page's
  visibility where a host lacks it) and the card.
- `apps/agent/src/ui/RunView.tsx`: mounted under the run's header when the switch is on.
- Tests: `apps/agent/test/away-recap.test.tsx`.

## Not yet seen

Not yet tried in a live Mini: how the card reads when the panel is parked and brought back, and whether 20 seconds is the
right threshold, are worth a look there.
