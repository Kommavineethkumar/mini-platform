# Tables (`dev.mini.tables`)

Opens the CSV and Excel (.xlsx) files of a workspace as tables, for someone who never learned a spreadsheet: ask something in plain
words, see the rows behind a figure, find, sort, keep only some rows, change a cell, add a row, save. What reads, asks and draws a table is the shared package `ui/tables`; this app is everything around it.

```
src/desk.ts       the files open in one view: opening, sheets, order, typing, saving, looking at the disk again. No DOM
src/edits.ts      what was typed, step by step; the file as opened stays the ground, so Undo also works past a save
src/disk.ts       saving over a file and to a new name, with every way that can fail; hostDisk.ts is Mini's host behind it
src/asking.ts     what is asked of a sheet: one list of conditions for the table and the question, the chosen group, what is kept of it
src/asker.ts      plain words to a question: read here first, then by the person's model when that is not sure; hostModel.ts is the model
src/answerFile.ts an answer as a CSV file of its own
src/keep.ts       what is remembered on this device: recent files with the place left, and changes not saved
src/walk.ts       the bounded look through the workspace for table files (the start screen and the launcher)
src/words.ts      every sentence about something that did not work
src/App.tsx, Bar.tsx, Ask.tsx, Start.tsx, rows.ts     the view, and its rows in Mini's sidebar
src/worker.ts, launcherScreen.ts             "Open a table" in the launcher
src/widget.ts   the names of recent files in the sidebar and on the Dashboard, the ones with changes to save first; never what is in one
src/parts.ts      the one place the shared package's working parts come in
```

**A save never leaves half a file and never takes someone else's work.** The bytes on disk must be exactly the ones that were
opened (or last saved); the new file is written beside it under a hidden name, in parts, and one rename puts it in place. If the
file changed, nothing is written: the person looks at the new one, with their changes set aside, or saves a copy. The toast's Undo
puts the earlier bytes back under the same rule.

**Asking.** The field stands in one line over the table; an answer opens under it, with the table to its right from 860 px, below it
under that, and in place of it once a group's rows are shown in a view narrower than 560 px. The conditions on the rows are one list
(`only` in `asking.ts`), shown as chips over the table or as words of the sentence, never both. Conditions the person set by hand stay
when a new question is typed; those of the last question do not. Closing the answer gives the table back as it was before it.

**What an answer leads with is what was asked** (`ui/tables/src/view/headline.ts`), never a sum that happens to be there too:

| Asked | Leads with | Under it |
| --- | --- | --- |
| "what percentage of the spending is travel" | that part: 24% | every part of the whole, the one asked about standing out |
| "the 5 biggest orders" | the rows themselves, in their order | which rows have the same value and did not fit; the table shows the same rows |
| "categories over 1,000 in total" | 4 of 6 | the ones within the limit; the table leaves the others' rows out |
| "March against April" | $924.69 less | both months side by side; says so when one of them is not over yet |
| "average spend per month" | the average, and over how many months | each month, with the average as a line across them |
| "orders per day of the week", "newest first" | the figure for all of it | a list: days of the week do not run on, and time turned round is no chart |

Every one of these is made of words of the sentence, and each word opens its own choices (`view/Sentence.tsx`, `view/further.ts`). "Show as…"
offers shares, the average and the last two months to whoever does not know that they can be asked for. After any press the question goes
through `mended()`, which drops what no longer fits. While "the 5 biggest" are shown the table has their order; the order the person had
chosen waits and comes back.

**A model never sees a row and never gives a figure.** `read()` runs on this device first. Only when it is not sure, and the setting
"Use my model when a question is not clear" is on, `modelRequest()` goes to the person's model with the question, the headings, how far
numbers and dates run and a few common values. What comes back counts only if `modelAnswer()` finds a question this very sheet can be
asked. The view says so every time a model was asked.

Slow work on a long table (questions to start with, the first reading, counting again after a change) waits until the table is drawn
and nobody is typing in a cell (`calmly` in `desk.ts`).

**The Agent cannot read or change a table through this app.** Its actions open the view and list file names for the person's own
launcher. Reading or changing tables by an agent waits for the person's decision; do not add such an action without it.
