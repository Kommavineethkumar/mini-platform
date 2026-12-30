# Builder: saved data

`Data`, beside `Try it`, `Edit` and `Map`, shows what the app on screen has saved: one list at a time, with counts. A person looks
through it, changes it, brings a spreadsheet in, takes one out, and takes each of these back. It shows for an app that keeps something.

| Part | Where |
| --- | --- |
| What is changed, taken back and left alone; values outside the lists | `apps/builder/src/core/savedData.ts` |
| The app in the person's Mini, through its own actions | `core/savedMini.ts` |
| Columns, words and rows of a spreadsheet | `core/savedImport.ts` |
| The screen | `ui/DataView.tsx` and `DataGrid`, `DataCell`, `DataRecord`, `DataImport`, `DataValues`; put on the stage by `DataStage.tsx`, loaded when first opened |
| What the preview holds, read and written | `TriedData` in `ui/usePreview.ts` |

## Two places

- **Data from trying it here** is what was put in while trying the app. A change is in the running preview at once. `Start over`
  empties it, and can be taken back.
- **In your Mini** shows once the app is added. It reads the version people have, not the draft, and goes only through that app's own
  list, add, update, remove and import actions, with the permission Builder already has (`actions.invoke`). Mini's rules about them
  hold: one that asks or says no does so here too. Archived records are in the lists as
  well and say so, and a record that is put back or copied has its number, its place and that it is archived again. Records shared with a workspace can be looked at, and changed only in the app.

Neither is written into the other without a press that says so. `Copy to your Mini`, for the ticked records or the whole list, looks
at what is there first and says how many are added and how many are there already by name, which are skipped. Records they link to come
too when they are not there (`core/savedCopy.ts`). Files and links to a record of the same list that is new as well are left empty,
and the screen counts them. Nothing there is changed, and one Undo takes it all back.

## Kept when Builder closes

What was put in, in Data or in the app itself, is there again the next time, for each app and for each way it starts (empty, or with
sample data). It is in Builder's own storage beside the project, under `builder:trial:<project>:<start>` (`core/keptTrial.ts`), in
parts under the 1 MiB Mini takes for a value. The names of the parts are written after them, so a write that breaks off leaves the
one before. A damaged value counts as none. Up to 4 million characters are kept; past that the screen says that the newest changes go when Builder
closes, and what was kept before stays. When storage does not answer, nothing is written over it, and the screen says that it is not kept.
Deleting the app removes it, and Undo of that brings it back. A duplicate of an app starts without it. `Reload the app` keeps it;
only `Start over` lets it go.

## What is never lost

Each act is a list of moves, a record before and after. Only fields that changed are written, over the record as it is now
(`fitMoves`). A field somebody else changed meanwhile stays, and the note says which records were left as they were. Undo is the same
moves turned round, so what changed since stays too. `Changes` lists the last 30; each is taken back by itself.

An import adds, or updates when asked to, and never replaces. Rows that are here already are skipped at first. A row that does not
fit is named and left out whole. A delete says how many links from other records it empties, and what stays because others need it.
A copy brings back what is missing, and what was changed since only with a tick. It deletes nothing.

The rules for a value, a link, a unique field, several at once and a spreadsheet's cells are the app's own (`recordTools`,
`recordBulk`, `rowTaker`, `cellReader`). The order of the import's steps is written again in `savedImport.ts`, because the one in
`recordsPanel.ts` is inside the script that goes into each app.

A value outside the lists (settings) shows by its parts. Each part keeps its kind: a number stays a number, and the rest is untouched.

## What it does not do

- What an installed app keeps outside its lists shows only in the app. Builder has no action to read it.
- A record with a kept file is not deleted from here in Mini, because the file could not come back. Files are changed in the app.
- Undo of a delete in Mini adds the record again as a new one, at the end of the list. What was in fields the app no longer shows
  does not come back; the dialog says so first.
- The list of changes goes when Builder closes; the data itself stays.

Tests: `test/saved-data.test.ts`, `test/kept-trial.test.ts`, `test/saved-data.ui.test.tsx`, and with a real Mini `tools/e2e/builder-saved-data.e2e.mjs`.
