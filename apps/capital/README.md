# Capital

Capital is a built-in Mini app for planning a day hour by hour and looking back on what each hour came to. Hours, the backlog, projects and reviews are kept in Mini's own storage (`storage.kv`) for the workspace that is open.

## What a person can do

- **Today** (`src/TodayView.tsx`): the first time, one question with a few ideas to begin from, or the whole day at once (`src/DayPlan.tsx`). After that, plan an hour, see the day in clock order with what is on Schedule, move or remove an hour, and close it with what happened and a value from 1 to 5. The same page shows a week. Copying the day and the close-out reminders are in "More for today".
- **Plan the week** (`src/planweek/`): the open backlog beside seven days by the hour. An item goes on a day and hour by dragging, with the keyboard or with "Put on…"; hours move or change places; each day says how much of it is free; what clashes is marked. An item longer than an hour shows how many of its hours are still to plan. Opens from the week, from Backlog or with Alt B.
- **Work on an hour** (`src/work/`): a page for the hour being worked on, with its steps, notes and the time left, which Focus keeps.
- **Usual days and repeating hours** (`src/usual/`): keep a day under a name and plan it again, or let an hour come back on chosen weekdays.
- **7-day patterns** (`src/PatternsView.tsx`), **week reviews** (`src/review/`) and **months and year** (`src/months/`): look back by day, week, month or year.
- **Backlog** (`src/BacklogView.tsx`) and **projects** (`src/projects/`): what waits for a day, with a length, a date and how much it matters, and hours and items kept together under a name.
- **Agent queue** (`src/AgentQueueView.tsx`): tasks written down to hand to the Agent, each with its instructions, both of which can be changed.
- **History & backup** (`src/BackupView.tsx`): search every hour, with the ones planned after today behind one press, save a backup or a CSV file, and bring a backup back.

Plan the day in one go, fill in hours from the day, hours wanted for each category, and Capital in plain sentences are off until they are turned on in Labs.

## How it is built

- `src/worker.ts` answers every action in `manifest.json`, for the page, the widgets and the Agent alike. It must not import anything that loads `@mini/sdk` at run time.
- `src/App.tsx` reads the lists, makes each change and offers its Undo. The app has no store of its own beside what the worker keeps.
- Sums and rules are in files without a page (`planTimes.ts`, `weekPlan.ts`, `patternsMath.ts`, `months/monthsModel.ts`, `planweek/planWeekModel.ts`), and those have tests of their own.
- An action that changes one record answers with a way back (`src/undo.ts`). One that changes many, such as arranging a week, is noted as one batch, so one Undo takes back all of it but for what changed since (`src/usual/act.ts`). The last 20 batches are kept.
- Hours are always sixty minutes long. A backlog item has a length in minutes, and Plan the week counts it in whole hours.
- An hour that was planned from a backlog item names it (`backlogId`). How much of an item is planned is counted from those hours and never stored.
- A record from an older version or an older backup may lack newer fields (a project, a date, how much it matters). It is shown without them and is not rewritten.

## Limits

- The page reads the 5,000 most recent hours. Months and year reads the older ones when it opens.
- Moving an hour does not move the event that was made for it on Schedule. The hour's menu then offers to update it.
- Dragging needs a mouse or a trackpad and a pane wider than 900 pixels. "Put on…" does the same everywhere.

## Checking a change

```sh
pnpm --dir apps/capital test     # the worker, the sums, and the pages over the real worker
pnpm --dir apps/capital exec tsc --noEmit -p .
```

The tests run without a browser engine, so look at a change on screen as well. Raise the version as [MERGING](../../docs/dev/MERGING.md) says.

The six categories and the recommendation rules are adapted from hourly-capital, copyright Vineeth Kumar Komma, under the MIT license in `UPSTREAM-LICENSE`.
