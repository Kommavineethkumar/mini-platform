# Tables (`dev.mini.tables`)

Opens the CSV and Excel (.xlsx) files of a workspace as tables, for someone who never learned a spreadsheet: find, sort, change a
cell, add a row, save. What reads, asks and draws a table is the shared package `ui/tables`; this app is everything around it.

```
src/desk.ts       the files open in one view: opening, sheets, order, typing, saving, looking at the disk again. No DOM
src/edits.ts      what was typed, step by step; the file as opened stays the ground, so Undo also works past a save
src/disk.ts       saving over a file and to a new name, with every way that can fail; hostDisk.ts is Mini's host behind it
src/keep.ts       what is remembered on this device: recent files with the place left, and changes not saved
src/walk.ts       the bounded look through the workspace for table files (the start screen and the launcher)
src/words.ts      every sentence about something that did not work
src/App.tsx, Bar.tsx, Start.tsx, rows.ts     the view, and its rows in Mini's sidebar
src/worker.ts, launcherScreen.ts             "Open a table" in the launcher
src/parts.ts      the one place the shared package's working parts come in
```

**A save never leaves half a file and never takes someone else's work.** The bytes on disk must be exactly the ones that were
opened (or last saved); the new file is written beside it under a hidden name, in parts, and one rename puts it in place. If the
file changed, nothing is written: the person looks at the new one, with their changes set aside, or saves a copy. The toast's Undo
puts the earlier bytes back under the same rule.

**The Agent cannot read or change a table through this app.** Its actions open the view and list file names for the person's own
launcher. Reading or changing tables by an agent waits for the person's decision; do not add such an action without it.
