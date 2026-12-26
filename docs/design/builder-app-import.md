# Builder: many records in, and out again

A made app keeps its records in tables (`builder-app-records.md`), and they start empty. Someone with a spreadsheet of 200
customers should not type them in, nor depend on whether the model wrote an import button. So Mini draws one window, the same in
every app that has tables: **Records**.

| Part | Where |
| --- | --- |
| A spreadsheet as rows of text: `.xlsx`, `.csv`, pasted cells | `apps/builder/src/core/sheet/read.ts` |
| The row with the names, and what each column holds | `core/sheet/columns.ts` (API for Builder: `core/sheet/index.ts`) |
| Rows into a table, columns to fields, the `.csv` and the copy | `core/app/bring.ts` |
| The button and the window | `core/app/recordsPanel.ts` |
| All or nothing, one redraw | `apply` in `core/app/records.ts`, `saveAll` of a `RecordStore` |

## On the screen

A quiet button at the top right, in the room above the title: "Bring in from a spreadsheet" while the app is empty, "Records" after
that. In a team it stands in the line that says who sees the records, and is away while the person has something open in that line. It is in the flow of the page, so it never lies over a control
of the app, and it comes back when the app draws its page again. A preview, the smoke run and screen pictures do not have it.

1. **Choose a file, drop it or paste.** The sheet, the table and the row with the names are found; each can be changed.
2. **Match the columns.** Guessed by name, by words that mean the same, and by what is in them. Several columns can make one text (a
   first and a last name). When no date says whether the day or the month comes first, the person is asked.
3. **Check.** How many are added, updated, skipped and left out; words that are no choice of the field, each with an answer; names that
   are not in a linked table yet, added there unless told otherwise; every row and value that does not fit, by its number in the
   spreadsheet. A value that does not fit is left empty; a row without a needed one is left out. Nothing is saved before this.
4. **Undo** takes the whole import back until the app is closed. A field that was changed again since stays, and it says how many.

A table is saved as a `.csv` that opens right in Excel. A text that would run there as a formula gets a `'` in front, which reading it
back takes off. A copy of everything is one `.json` with every table and the kept files. Putting it back first shows the numbers, then
adds what is missing or replaces everything; both can be undone. Every value in a copy is checked like a typed one.

## Rules it keeps

- The same checks as `mini.table`: one key a record, 20,000 in a table, no two with the same value in a `unique` field (the rows of a
  spreadsheet are compared with each other too), examples end with the first real record.
- All or nothing. It goes out through the page's one save queue (`builder-saves.md`) as a `batch`: behind what waited, in parts Mini
  keeps whole, and never tried again by itself. When Mini stops halfway, what was saved, or may have been, is taken out again; if
  that fails too, it says how many are there.
- While records are shared: 2,000 a table, only online, not for who may only look, and never "replace everything".
- A file is a stranger's: 10 MB, 48 MB for one unpacked part (counted while it unpacks), 5,000 rows, 60 columns, no document type, no
  entities, no addresses. An old `.xls` and a file with a password are refused with what to do.

## For the Agent and other apps

`<app>.<table>.import.v1` (`local`) takes up to 500 `records` and answers `{ added, updated, skipped, problems: [{ row, message }] }`. With `match`,
a field, a record that is here already is changed, not added again, so the same list can be sent every day. One that does not fit is
left out and said by its place. With `once`, a name for the list, the same list sent again is not added twice, also after it broke
off halfway: Builder brings in the rows of a spreadsheet that way (`builder-from-sheet.md`). While records are shared it is refused, as `add` is.

## Size and speed

The page of an app with tables grows by 6 KB, its worker by 5. The window is a file beside the page (`ui/records.js`, 74 KB, 29 packed, of
which 24 and 9 are the table of `builder-app-records-table.md`), loaded 3 seconds after the app is up. 2,000 rows with links, on a debug host: read 0.3 s, check 0.6 s, save 1.4 s, and the app draws once.
