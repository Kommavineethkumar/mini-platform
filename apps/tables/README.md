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
src/noteText.ts   an answer as words for a note: the figure, a small table, the file and the day
src/keep.ts       what is remembered on this device: recent files with the place left, and changes not saved
src/walk.ts       the bounded look through the workspace for table files (the start screen and the launcher)
src/words.ts      every sentence about something that did not work
src/App.tsx, Bar.tsx, Ask.tsx, Start.tsx, rows.ts     the view, and its rows in Mini's sidebar
src/worker.ts, launcherScreen.ts             "Open a table" in the launcher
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

**A model never sees a row and never gives a figure.** `read()` runs on this device first. Only when it is not sure, and the setting
"Use my model when a question is not clear" is on, `modelRequest()` goes to the person's model with the question, the headings, how far
numbers and dates run and a few common values. What comes back counts only if `modelAnswer()` finds a question this very sheet can be
asked. The view says so every time a model was asked.

Slow work on a long table (questions to start with, the first reading, counting again after a change) waits until the table is drawn
and nobody is typing in a cell (`calmly` in `desk.ts`).

**The Agent cannot read or change a table through this app.** Its actions open the view and list file names for the person's own
launcher. Reading or changing tables by an agent waits for the person's decision; do not add such an action without it.
