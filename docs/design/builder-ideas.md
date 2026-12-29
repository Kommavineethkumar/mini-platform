# Ideas for this app (Builder, Labs)

**Switch:** Settings › Labs › "Ideas from your app" (Builder setting `labsIdeas`). On while the no-code view (`labsNoCode`) is on, until the person moves this switch.

## What it does

After a change in Builder works, the chat offers up to three improvements under it, for this very app. Each is a row: what would
change, why it fits, and **Make it**. One press sends it the same way as a change the person types, so the plan, the checks, the
line of waiting changes and Undo are the same. Beside it, shown on hover, on keyboard focus and always on touch:

- **Change the words first** puts it in the box, with why above the box until the words are changed.
- **Not for this app** turns it down. It is kept with the app (`Draft.passed`) and never offered there again, however it is worded.
  Undo stands in its place, with the keyboard on it.

Under the app (the docked box) only the best one shows, with a button for the rest. Without the switch the chat offers the same
four chips every time, as before.

## Where the ideas come from

`core/nextIdeas.ts` puts them together, best first, no two about the same thing. No model is called for it and nothing leaves the
device.

1. **How the app is used.** The records in the person's Mini, or what they put in while trying the app: a list long enough to need
   a search, open records past their date, a field that nobody fills in. Records are only counted. A reason may hold a count, never
   what a record says, and the ask that is sent to the AI holds neither. Examples that came with the app don't count.
2. **What a ready-made app brings** (`core/ready`): asks written for it. What it has gained since a copy was taken comes before everything
   else, also without the switch, and is made without the AI (`builder-ready.md`, "Apps people already use"). For a copy with a page of
   its own it is "See what's new in …", which is looked at first.
3. **What the planner left for later.** The brief has a NEXT part: up to three changes this person will miss after a week, with why.
   It is kept with the app's plan. The model that writes the app and the planner of a later change never read it, or they would
   make it (`withoutNext`).
4. **What the app keeps, set against what it shows.** Its tables name things, dates, stages, amounts and people in the person's own
   words. Stages with no board, a date that is still to come with no reminder or month view, an amount that the screen never adds up (charts are in Reports), a person with
   no "only mine", a receipt with no photo, things that belong to another but are only shown apart.
5. **Mini's own apps.** A button that puts a thing on the person's tasks or in their calendar, only where handing things over is on
   (`labsSends`) or the app does it already. Reading Schedule while picking a time, only where Schedule can be read.
6. **What is missing for anyone** (`core/ideas.ts`). Entries that are lost on closing go before anything new. A button or a field
   with no name for a screen reader takes one of the three places. The rest (count, sort, undo, edit, dark mode) comes last.

Left out: what the app already does, what was asked for before in any words that name the same thing, and what was turned down.
When nothing fits, nothing is offered. A made-up suggestion teaches people to look past the good ones.

## Code

- `apps/builder/src/core/nextIdeas.ts`: `nextIdeas(input)`, what an ask is about (`topicOf`), and the order. Pure.
- `apps/builder/src/core/ideas.ts`: `readApp(html)` and `basicIdeas(read)`. Pure.
- `apps/builder/src/core/app/planread.ts`: `nextOf`, `withoutNext`. `core/app/prompt.ts`: `NEXT_PLAN_TEXT`.
- `apps/builder/src/ui/NextIdeas.tsx`: the rows. `ui/useUsedRows.ts`: the records, read once for each version, after something was
  put in, and when Builder is shown again.
- Tests: `apps/builder/test/nextIdeas.test.ts`, `ideas.test.tsx`, `usedRows.test.ts`.
