# Builder: records on paper, and as a spreadsheet

A made app that keeps records can hand them over: as a clean page for paper or a PDF, or as a file for Excel, Numbers or Google Sheets.
Like the import (`builder-app-import.md`), Mini draws it in the **Records** window, so every app has it, whether or not the model wrote
a button. `mini.print` stays the way for a document the app itself lays out, such as an invoice.

| Part | Where |
| --- | --- |
| What goes in a `.xlsx` or `.csv` | `apps/builder/src/core/app/takeOut.ts` |
| The screen, the page and its picture | `core/app/takeOutPanel.ts` |
| Opening the computer's print window with only the page in it | `printer` in `core/app/print.ts`, shared with `mini.print` |

## On the screen

Two ways in: a button for each table in the Records window ("Everything" when several have records), and "Print or save" in the table
that looks after many at once. The second takes what is shown there, in its order: the ticked ones, those that match the search, or all.

One screen, with the first page beside the choices as it will look:

- **Which**, only when there is more than one answer.
- **Columns**, folded away: all of them to begin with. The name of the record always stays.
- **On paper**: as a list, each in full, or each on its own page. One record alone starts in full.
- **Print or save as PDF** opens the computer's print window, where a PDF is one of the choices. **Save as a spreadsheet** makes the
  `.xlsx`. A `.csv` is a quiet link below.

What was chosen for a table stays until the app is closed.

## The page

Black on white in any theme, in the computer's own font, with none of the app's colors: a list is read, not looked at. The name of the
table, then one line with the app, how many there are, what was searched for, and the day. The names of the columns come again on every
page, no row is cut in two, numbers stand to the right with as many places after the point as the longest has. A column with nothing
in it is left out. A list with many columns lies on its side, one with very many is set smaller. In full, only what is filled in is
there, with its pictures; after 200 pictures the names stand for the rest. A long text
keeps its headings, lists and links, each with its address after it (`builder-app-long-text.md`). Pages are numbered where the browser can.

WebKit on Linux does less by itself: it never says the names of the columns again, takes no paper on its side from a page, and counts
the length of a page without the margin that the page asks for, which would cut a row at the foot of every one. So there `print.ts`
prints a copy in which a long table is parted, one table for each page with the names on top, as long as the shortest paper takes
(US Letter, with the margins the print window starts with). The paper is turned by Mini's own window (`print_gtk.rs`), which opens
the print window with Landscape chosen. WebKit's print window saved every page on its side empty, also when a person turned it by
hand, so that is put right in the same place. A Mini from before that keeps a wide list upright. Two things are left there: pages have no
numbers, and a table with a cell over several rows, or one inside a grid, is printed as it stands. Someone who picks larger margins,
smaller paper or a larger scale in the print window gets pages that break in more places.

What "Print or save" shows first is the first page as it prints: on its side where the list is too wide, and never half a row.

The page stands beside `<body>` while it is printed, so an app that draws itself again does not take it away, and goes when the print
window closes. Where a page cannot print, it is saved as a web page that any browser prints, and the window says so.

## The file

- A real `.xlsx`: dates are dates, numbers are numbers, one sheet for each table, the names of the columns in bold and kept in sight,
  with filters. No text in it can run as a formula. A date before March 1900, which Excel does not count right, is written as text.
- In a `.csv`, a text that would run as a formula gets a `'` in front, which the import takes off again.
- In a `.csv`, a long text is plain words ([builder-app-long-text.md](builder-app-long-text.md)); an update from it keeps the headings and
  links of every line that is the same. The `.xlsx` has the text as it was typed.
- Linked records are there by name, worked-out fields with their value, files by their name.
- **What goes out comes back in**: the import finds every column by its name and reads every value as it was, files aside. A list with
  a comma inside one of its words is parted by `;`.
- Only what the person can see goes out: `io.rows`, never an example. Someone who may only look can print and save too, and nothing is
  written.

It is packed by the page itself, with `CompressionStream` where there is one. There is no library.
