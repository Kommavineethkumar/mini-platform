# A helper's work, told in order (Labs)

Settings › Labs › **A helper's work, told in order** (Agent app setting `labsHelperStory`, off by default).

## What it does

When the Agent sends out sub-agents, the Agents list beside the chat opens one of them. With this on, the one you open is
told as a person would tell it, top to bottom:

- **Worked for 2m 41s**, then what it looked at (one chip for each file, page or search), what it noted on the way and what
  it changed. Press a chip to see what came back. The heading folds the work away.
- **Its answer**, without the notes it wrote before its last step.
- **Where each figure was read.** Press a figure in the answer to see the line it came from, and open that source in place.
  A figure that is in nothing the helper read has a dashed line under it and says so. One line under the answer counts them.
- **Its plan as a card.** Untick steps you do not want, then **Do 4 steps**, **Edit first** or **Set aside**.

Up and down in the header go to the helpers either side. The chips over the message box stay when a helper is done, so an
answer with a plan in it says "5 steps to look at".

With the switch off, the opened sub-agent and the chips are exactly as they were.

## Where the idea came from

A single design picture on X by @kxshor: a calm lead chat with chips for the agents at work, and one agent in a pane beside
it, told as "Worked for", "Searched", findings, "Draft ready", a short answer and a plan to approve. Ideas only; no art,
code or wording taken. Mini's version goes on from there:

1. **The answer can be checked.** The picture shows sources above and a figure below, with nothing joining them. Here the
   figure is the link: it opens the line it was read from, and lights the source it came from (and the other way round).
2. **It says what it cannot show.** A figure in nothing the helper read is marked. It is not called wrong: a sum or a
   difference is worked out, not read. When Mini holds only part of what was read, it makes no claim at all.
3. **The plan is yours to cut.** The picture has one button for all of it. Here a step can be left out, and the message
   says which ones were.

## What it may do

Nothing new. **Do N steps** sends an ordinary chat message that you could have typed. Whatever follows asks for the same
permissions as anything else in the chat. Asking about a figure, and **Edit first**, only fill the message box. Tracing is
done in the app from the run's own record, with no model call and nothing sent anywhere.

## How it works

- `apps/agent/src/ui/agents/trace.ts`: finds figures (money, percentages, counts, times, dates with digits) in the answer and
  looks for the same value in each result: `$61,300` matches `61300`, and a table cell is shown with its column's name. A
  figure is `read`, `own` (the helper typed it itself, such as a time it chose), `absent`, or `unsure` when a result is only
  partly held. `unsure` is never shown. It matches values, not meaning: a small number can be in a line about something else,
  so the card shows the line and leaves the judgement to the reader. Bare numbers under 10 and bare years are left alone.
- `apps/agent/src/ui/agents/story.ts`: the run in order, the plan in an answer, and the message a plan becomes. A numbered list
  is a plan only when a planner wrote it or it is led in as one ("Next steps:").
- `apps/agent/src/ui/agents/planChoice.ts`: whether a plan was sent. Read from the chat itself, so it is right in another
  window and after a restart. Set aside lasts until the window closes.
- `apps/agent/src/ui/agents/HelperStory.tsx`: the page. Long results are read whole from where the run keeps them.
- `apps/agent/src/ui/markdown.tsx`: `mark` lets the page wrap words in an answer; never inside a link.
- Tests: `apps/agent/test/helper-story.test.ts`, `apps/agent/test/helper-story.ui.test.tsx`.

## Accessibility and motion

Every chip, figure and arrow is a button with its own focus ring. The arrows keep the keyboard on them while the helper
changes, Escape goes back to the list, and closing a figure's card returns to the figure. A figure that was not read differs
by its dashed line and its words, not colour alone, and keeps that line in high contrast. Lines arrive in turn once when a
helper opens; with reduced motion they are simply there.

## Known limits

- Figures only, not claims in words.
- A figure rounded differently from its source ("about 61k") counts as not read.
- With numbers masked, the line shown is masked too.
