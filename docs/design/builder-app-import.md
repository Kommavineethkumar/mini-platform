# Builder: many records in, and out again

A made app keeps its records in tables (`builder-app-records.md`), and they start empty. Someone with a spreadsheet of 200
customers should not type them in, nor depend on whether the model wrote an import button. So Mini draws one window, the same in
every app that has tables: **Records**.

| Part | Where |
| --- | --- |
| A spreadsheet as rows of text: `.xlsx`, `.csv`, pasted cells | `apps/builder/src/core/sheet/read.ts` |
| The row with the names, a last row that only adds up the others (left out, and said), and what each column holds | `core/sheet/columns.ts` (API for Builder: `core/sheet/index.ts`) |
| Rows into a table, columns to fields, and the copy | `core/app/bring.ts` |
| What a record says of its spreadsheet, and taking that back later | `core/app/broughtIn.ts` |
| Records on paper and as a spreadsheet (`builder-app-take-out.md`) | `core/app/takeOut.ts`, `core/app/takeOutPanel.ts` |
| One line for a spreadsheet in a team's list of what is new | `sdk/js/src/teamImports.ts` |
| The button and the window | `core/app/recordsPanel.ts` |
| All or nothing, one redraw | `apply` in `core/app/records.ts`, `saveAll` of a `RecordStore` |

## On the screen

A quiet button at the top right, in the room above the title: "Bring in from a spreadsheet" while the app is empty, "Records" after
that. In a team it stands in the line that says who sees the records, and is away while the person has something open in that line. It is in the flow of the page, so it never lies over a control
of the app, and it comes back when the app draws its page again. A preview, the smoke run and screen pictures do not have it.

1. **Choose a file, drop it or paste.** A spreadsheet can be dropped anywhere on the app, where the app does not take what is dropped itself. The sheet, the table and the row with the names are found; each can be changed.
2. **Match the columns.** Guessed by name, by words that mean the same, and by what is in them: a column that holds only words of one of the app's lists goes to that list. A number or a code is
   never taken for what a record is called while there is something better. Columns that go nowhere are named again on the next screen. Several columns can make one text (a
   first and a last name). Where the person sent a column is kept on their device per table, by the column's name, and is the guess the next
   time; the window says so. When no date says whether the day or the month comes first, the person is asked. A column of dates that goes to a field of words is written as `2026-12-27 09:14`, which everybody and
   every app reads the same.
3. **Check.** How many are added, updated, skipped and left out; words that are no choice of the field, each with an answer, which is filled in where
   another tool's word plainly means the same (Solved is Done, Billing is Money); names that
   are not in a linked table yet, added there unless told otherwise; every row and value that does not fit, by its number in the
   spreadsheet. A value that does not fit is left empty; a row without a needed one is left out. Under
   that stand the records themselves, as they will be: the new ones, the changed ones with each old value beside its new one, and the
   rows that bring nothing. Nothing is saved before this. When a teammate changed something in the meantime, the import stops at this step
   again with what would happen now.
4. **Undo** takes the whole import back until the app is closed. A field that was changed again since stays, and it says how many.
   What a teammate changes in the very moment of the import or the Undo stays too; the rest is done, and the line says how many stayed.
   After that it stands in the window under **Brought in before**: how many, by whom and when, with **Take back…**, which first says what
   goes and what stays.

### Taking it back later

A record says itself where it came from, in `broughtIn` beside its fields: which import, when, by whom, a sum of what it held, and for one
that was here already the values it had. So there is no list to keep in step, nothing new in the Portal, and it goes along when records are
shared or a copy is put back. The app never gets to see it. An app with a field of that name keeps its own and has only the Undo.

- What was changed since stays, and is named; a box takes the new records that were changed as well.
- A record that another one still links to stays, here and in the Undo right after the import.
- A teammate who may change only what they added takes back only that. Such a person's import leaves the records of others as they are.
- One step back: a record that two imports changed goes back through both, the one before those is forgotten.

A table is printed or saved as a spreadsheet: `builder-app-take-out.md`. A copy of everything is one `.json` with every table and the kept files. Putting it back first shows the numbers, then
adds what is missing or replaces everything; both can be undone. Every value in a copy is checked like a typed one. What Mini keeps beside
the fields comes back too: a record's number, that it is archived, its steps, its pin and place. In shared records its number is asked for anew.

## Rules it keeps

- The same checks as `mini.table`: one key a record, 20,000 in a table, no two with the same value in a `unique` field (the rows of a
  spreadsheet are compared with each other too), examples end with the first real record.
- A row is about a record that is here already when it has its name and, where the table has a needed link (`link!`), stands under the same record: two
  customers on the "Team plan" stay two. A row that does not say whose it is means the only one of that name.
- All or nothing. It goes out through the page's one save queue (`builder-saves.md`) as a `batch`: behind what waited, in parts Mini
  keeps whole, and never tried again by itself. When Mini stops halfway, what was saved, or may have been, is taken out again; if
  that fails too, it says how many are there.
- While records are shared: 2,000 a table, only online, not for who may only look, and never "replace everything".
- A file is a stranger's: 10 MB, 48 MB for one unpacked part (counted while it unpacks), 5,000 rows, 60 columns, no document type, no
  entities, no addresses. An old `.xls` and a file with a password are refused with what to do.

## With what else an app can do

- A column under a name a field had before goes to that field, and an import can be taken back after a rename.
- Together with work that comes back, currencies, photos and views: `apps/builder/test/app-mixed.test.ts`. A new feature of made apps adds its pair there.

## For the Agent and other apps

`<app>.<table>.import.v1` (`local`) takes up to 500 `records` and answers `{ added, updated, skipped, problems: [{ row, message }] }`. With `match`,
a field, a record that is here already is changed, not added again, so the same list can be sent every day. One that does not fit is
left out and said by its place. With `once`, a name for the list, the same list sent again is not added twice, also after it broke
off halfway: Builder brings in the rows of a spreadsheet that way (`builder-from-sheet.md`). While records are shared it is refused, as `add` is.

## Size and speed

The page of an app with tables grows by 6 KB, its worker by 5. The window is a file beside the page (`ui/records.js`, 89 KB, 34 packed, of
which 24 and 9 are the table of `builder-app-records-table.md`), loaded 3 seconds after the app is up. 2,000 rows with links, on a debug host: read 0.3 s, check 0.6 s, save 1.4 s, and the app draws once.
