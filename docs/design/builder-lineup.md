# Line up changes (Builder, Labs)

Turned on with the Builder setting `labsLineUp` (also in Settings › Labs). On while the no-code view (`labsNoCode`) is on, until the person moves this switch.

## What it does

While Builder makes a change, the box under the chat stays useful. Type the next change and press **Enter** (or **Line up**):
it waits under the change being made, on your side of the chat, with a dashed edge because it is not sent yet. Line up as
many as five.

When the change being made is done and kept, the first one in line starts by itself, and fades into its place in the chat so
your eye follows it. Each lined-up change runs as its own turn, so each one is its own step you can undo or go back to.

- **Do next** moves a change to the front of the line.
- **Remove** (✕) takes one out.
- **Do them together**, shown when two or more wait, folds them into one numbered change: one turn, one version to look at.
  Useful for a run of small fixes.
- What you pointed at (Point at your app) goes with the change you lined up, and the box is free for the next one.

The line never runs on an app you did not expect. If a change does not work, is stopped, is not allowed, or cannot be made,
the line holds and says why in one sentence ("You stopped the change, so 2 changes are waiting until you say."), with **Go
on** and **Clear**. You can still send something else first, like a fix.

The line lives only while the app is open; opening another app clears it. A new app made from Start keeps it, because the
changes were typed for that app while its first version was being made.

## Also in this change, on for everyone

The turn in flight shows a quiet count of how long it has run ("12 s", "1 min 4 s") beside its progress line, once it has
run three seconds. A long step then reads as alive rather than stuck. It is hidden from screen readers (the progress line
already says what is happening) and does not move.

## Where it comes from

affectUI's **Agent Steering** component (a queue of notes that an agent picks up at its next step, with "Now" and remove on
each) and its **Thinking State** (a live timer while an agent works). Lovable and Bolt also let you type while a build runs.

What Mini adds, and why:

- **Each change stays its own step.** Builder cannot slip a note into a turn already running, so instead of "apply now", a
  lined-up change becomes the next turn. That keeps Undo and Versions honest: one change, one step.
- **Do them together.** Folding is the creative half of a queue: you think in small pieces, then decide they are one change.
- **A held line, not a runaway one.** A queue that keeps going after a failure builds on a broken app. Mini stops and asks,
  in plain words.
- **Pointing travels with the words**, so "make this bigger" still means the button you pointed at when you typed it.
- **The rise.** The change moves from the line into the work, using the kit's settle tokens; under reduced motion it fades.

## Files

`apps/builder/src/core/lineUp.ts` (the pure line), `apps/builder/src/ui/Thread.tsx` (`LineView`, `RunClock`, Enter while
running), `apps/builder/src/ui/App.tsx` (the state and starting the next turn), `apps/builder/src/styles.css`. Tests:
`apps/builder/test/lineup.test.tsx`, `apps/builder/test/lineup.app.test.tsx`.
