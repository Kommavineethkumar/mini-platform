# Builder: make an app from a spreadsheet

Most people's first app is already there, as a sheet: a stock list, members, jobs. On Start a person gives Builder that sheet and has
an app about their own things a few seconds later, with their rows in it. No model takes part.

| Part | Where |
| --- | --- |
| An app from named fields: `ownApp({ name, one, many?, fields, title?, icon?, accent? })` | `apps/builder/src/core/ready/own.ts`, drawn by `ready/compose.ts` |
| A sheet as such fields, its cells as values, what a model is told | `core/fromSheet.ts`, over `core/sheet` and the cell reader of `core/app/bring.ts` |
| The rows beside the draft, in the preview and on their way in | `core/keptRows.ts`, `ui/useKeptRows.tsx` |
| The ways in, and the card that confirms | `ui/SheetStart.tsx`, `ui/SheetStep.tsx` (loaded with the first file) |

## On Start

A file is chosen, dropped anywhere on Start, or its rows are pasted: into the box (two lines or more with tabs between the cells), or anywhere else on Start, where rows out of a `.csv` do too. Pasted rows have no name, so the card opens on `App name`, selected; Enter there makes the app.
With a model it is one quiet line under the box; without one it is a card above the ready-made apps. One card then says what was
found: the name of the app, what one row is called, the sheet when there are several, and each column with a few values and its kind.
Everything can be changed or left out. "The first row holds the names" shows when that was a guess, and "what comes first in a date"
when no date tells. Cells that do not fit their column are left empty and said by their row. Closing a pasted table puts it in the box.

## The app

`ownApp` picks views from the fields: a list with search and up to three filters; a board when a choice looks like a status; "Coming
up", late marks and a reminder when a date looks like due, renewal or next; a calendar for a date; a summary with charts when there is
a number and a choice or a date; a page with every field; a widget. What a field is about is read from its name in the languages
listed there; in another language the app only has fewer extras. A price beside a quantity is not added up; the quantity is.

Field keys are plain letters. The person's own words stay beside them in the table's `labels`, and everything that names a field uses
them (the form, the Records window, search, messages, the Agent). A row that says nothing in a choice gets "Not set", never the first word.

## The rows

- They are never in the app: not in its page, its plan or its package, so sharing the app shares none. The app does hold the names of
  the columns and the words of each choice. A column that names people or companies is therefore text by itself, not a choice.
- They are kept under `builder:rows:<project>` in Builder's storage on this device, at most 4 MB (else the app is made without them,
  and the card says so), and show in the preview as "With your rows". A deleted draft takes them along; Undo brings both back.
- Once Mini lists the app, they go in through `<app>.<table>.import.v1`, 500 at a time, and Builder's copy is deleted. Each part has a
  name (`once`), which the app remembers, and its records get fixed ids. So a second publish, an update, a second window or a break
  halfway adds nothing twice. Builder looks for waiting rows whenever it opens or shows again. What did not fit is said by its row.
- A change to the app since then is respected: a field that is gone is left out; with the whole list gone, the rows stay and that is said.

## From another app

"Make an app from this" ([cross-app-flow.md](cross-app-flow.md)) can hand over a whole table: one in a note, a board or a list of tasks, a
table in Tables, a table file, the one table of a page or of an Agent's answer. Start then opens on the same card, in the place of the box
(`ui/SeedSheet.tsx`), and `core/seedSheet.ts` makes the plan:

- Kinds are guessed as for a spreadsheet, unless the app that sent it keeps them itself (`known`, as Board does). A choice with set words
  keeps them, in their order, also the ones no row has. A column that names people stays text here too.
- Ticks as a note draws them (`[x]`, ✅, an "x" beside empty cells) are yes or no, a lone dash says nothing, `<br>` is a new line.
- A column without a name but with something in it is "Column 3". Rows are counted from 1, without the line of names.
- When only the first rows came, the card says how many there are and how many the app gets.

The app keeps what it came from: "Made from your note “Suppliers” in Notes", with the way back. With a model there is also "Describe it in
words instead", which is Start as it was before: the box with words, and the first five rows on the card for the model.

## With a model

With words in the box as well, "Make it from my words" sends them with the names and kinds of the columns, never a word of the rows.
Such an app has its own tables, so its rows come in afterwards through its Records window.
