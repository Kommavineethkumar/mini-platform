# Tables (`dev.mini.tables`)

Opens the CSV and Excel (.xlsx) files of a workspace as tables, for someone who never learned a spreadsheet: ask something in plain
words, see the rows behind a figure, find, sort, keep only some rows, change cells, rows and columns, save. A table can also start here: typed from nothing, pasted, or handed over from a web page. What reads, asks and draws a table is the shared package `ui/tables`; this app is everything around it.

```
src/desk.ts       the files open in one view: opening, sheets, order, typing, saving, looking at the disk again. No DOM
src/edits.ts      what was typed, step by step; the file as opened stays the ground, so Undo also works past a save
src/made.ts       tables that are no file yet, and the check on one another app hands over; paste.ts is the clipboard, Making.tsx their dialogs
src/Working.tsx   working a column out: the menu of the "+", and the dialog; works.ts is what is said of such columns
src/Tidy.tsx      "Tidy up": the panel over ui/tables/src/tidy, what the person left as it is, and the one line beside an answer
src/shifted.ts    a question and its conditions after a column came or went
src/Bring.tsx     a second table beside this one: add its columns, or compare the two; others.ts reads that table and never writes to it
src/disk.ts       saving over a file and to a new name, with every way that can fail; hostDisk.ts is Mini's host behind it (diskOver.ts, also the worker's)
src/append.ts     rows a log adds at the end of a CSV file while no view is open
src/asking.ts     what is asked of a sheet: one list of conditions for the table and the question, the chosen group, what is kept of it
src/asker.ts      plain words to a question: read here first, then by the person's model when that is not sure; hostModel.ts is the model
src/makeTable.ts   the new table Mini's Agent makes; sourceFile.ts and openSource.ts are its File column and "Open march.pdf" (docs/design/folder-facts.md)
src/agentAnswers.ts what Mini's Agent may be told of a file, and who else is refused (worker only)
src/answerFile.ts an answer as a CSV file of its own
src/keep.ts       what is remembered on this device: recent files with the place left, and changes not saved
src/walk.ts       the bounded look through the workspace for table files (the start screen and the launcher)
src/words.ts      every sentence about something that did not work
src/App.tsx, Bar.tsx, Ask.tsx, Start.tsx, rows.ts     the view, and its rows in Mini's sidebar
src/teamTables.ts   a table the team edits together, as it lies in its rooms: what is checked, how much fits, where a row stands. Pure
src/useTeamTables.ts, useTeamRows.ts   the list of them, sharing and taking off; the rows of the open one, who is on which cell, every change
src/appsModel.ts   a view over several apps the team made in Builder: which fields are its status, person and date, the groups. Pure; AppsView.tsx is the
                   list, AppsViewSetup.tsx its dialog, appsSource.ts and useAppsRecords.ts the records, which stay in their apps (`mini.appRecords`)
src/ShareTable.tsx, TeamTable.tsx, told.ts   "Share with …", the open table, and what teammates are told: that something was changed, not what
src/worker.ts, launcherScreen.ts             "Open a table" in the launcher
src/widget.ts   the names of recent files in the sidebar and on the Dashboard, the ones with changes to save first; never what is in one
src/views/calendar/ the rows on their days: months.ts which row is where, index.tsx the view, carry.ts and keys.ts moving a card by pointer and keyboard
src/views/board/  the rows as cards under the values of a column; views/lanes.ts which values, their order and their rows, for every view that groups
src/views/cards/  every row as a card of one height, under headings or without; layout.ts counts where each stands, so only those near the screen are drawn
src/views/cardParts.tsx, useCards.tsx   a row as a card, its menu and choices; moving, adding, duplicating and removing one through the desk
src/views/saved.ts what a saved view holds, whether it still fits and what is changed since; shelf.ts the lists of the open files and their writing,
                  SavedMenu.tsx the rows, the page of one and the box for its name, tiles.ts the arrow keys over the tiles
src/row/          one row as a form beside the table: Panel.tsx the form, Fields.tsx a cell in it, useOpenRow.ts which row it is
src/ticks.ts      a yes or a no the way its column writes it
src/cells/        columns drawn as choices, ticks, stars, ...: kinds.ts what fits and how it is written, Marks.tsx the drawings, useCells.tsx the table
src/views/charts/ a page of charts: model.ts what a chart is and which ones fit, figures.ts its figures, turns.ts one after the other, draw.tsx the pictures,
                  Plot.tsx reading and pressing them, Card.tsx and Settings.tsx one card and its choices, back.tsx the way back from its rows
src/views/summary/ figures two ways: asked.ts what it is of and in what order, Lines.tsx the table, Pills.tsx its choices. The reckoning is ui/tables/src/ask/cross.ts
src/out/          "Export or print…": sheets.ts what goes (the rows on screen, or the summary), files.ts each kind of file, paper.ts the pages, Out.tsx the dialog
src/hues.ts       the colour of each value of a column, the same in every view; views/Chip.tsx is a value drawn in it
src/dateText.ts   a new day written into a cell the way its column writes days, for every view that moves a row to another day
src/parts.ts      the one place the shared package's working parts come in
```

**A save never leaves half a file and never takes someone else's work.** The bytes on disk must be exactly the ones that were
opened (or last saved); the new file is written beside it under a hidden name, in parts, and one rename puts it in place. If the
file changed, nothing is written: the person looks at the new one, with their changes set aside, or saves a copy. The toast's Undo
puts the earlier bytes back under the same rule.

**Rows and columns go by numbers they keep** (`SheetChanges` in `ui/tables/src/types.ts`): the file's own, and new ones past them. What the
person sees by place, `edits.ts` holds by number, so taking a row out, Undo and a save in between never mix two rows up. A draft is told in
the numbers of the file on disk, and rows taken out come back only into a file that is still the same.

**A CSV can lose and gain anything. A workbook only what can be followed** (`ui/tables/src/file/xlsxShape.ts`). Formulas on every sheet, names,
Excel tables, filters, joined cells, rules, links and charts are moved along. It refuses, in one sentence and before anything changes on screen,
when a formula or chart uses what would go, when a formula finds its cells by itself (INDIRECT, OFFSET), and on a sheet with comments, pivot
tables, array formulas or protection. Then the person is offered a CSV copy. `TableFile.refuses` runs the same code as the save, so the two cannot disagree.

**A table that is no file yet** (New table, Paste cells, the `open.table` intent) lives under a key on this device (`keep.ts`, `tables:new:`) until it is saved
as CSV or .xlsx in the workspace folder, and then goes on as that file. What another app hands over is text: cut to size, no hidden characters, never a formula
in the file that is written, and the address it came from is shown and never opened. The Browser sends one from "Get a table from this page".

**A log only adds.** `tables.append.v1` puts rows at the end of a CSV file for a log the person set up in the Browser ("Keep a log" on a watched
page). It appends to the file, so it cannot write over what anybody else saved, and it reads only the two ends, so a long log costs no more than a
short one. A cell goes to the column of its name, wherever the person moved it; one they renamed is found by its old place; one that is missing comes
at the right (files up to 1 MB). While the file has changes here that are not saved, or Excel or LibreOffice has it open, nothing is written and the
answer says `wait`. With `once`, a row that is at the end already is left out, so a call that is made again adds nothing twice. Text of a page is one
line and never a formula. Not into .xlsx: Mini's workers cannot open a zip.

**A table that follows a page never undoes the person.** `tables.page.start.v1` makes a CSV file with the table of a web page, and
`tables.page.update.v1` puts in what changed there since ([page-tables.md](../../docs/design/page-tables.md)). `src/pageMerge.ts` compares the
page as it was, the page now and the file: a cell is written only while it still says what the page had said, the person's columns, rows and
order are left alone, and rows that are gone from the page are marked, not removed. When the page is not laid out as before it writes nothing
and says why. `src/pageLink.ts` keeps the link in `tables:page:<id>`, with the page's last table beside it.

**Tidy up** (`ui/tables/src/tidy/`, no model) looks a table over in short turns: figures that are read as words or that a workbook keeps as text, rows
that are there twice, one word written in several ways, dates written in several ways, stray spaces, empty rows and columns. Certain things start
ticked, look-alikes ("Travell") never do, and what can be read two ways (3/4/2026, 1,200 beside 12,50) is told about and left. Codes with noughts in
front, ids, units, shares, signs that differ, joiners of Tamil and Persian and spaces that set a line in are not touched. A fix is one step of `edits.ts`.
In a workbook a figure kept as text reads the same as the number it should be, so `asNumber` (`file/typed.ts`) marks the typed text; the cell keeps its look.

**A second table** (More › "Add columns from another table…", "Compare with another table…") is matched by a column of each (`ui/tables/src/match/`). Capital
letters, spaces at the ends and the way a number or a date is written do not count, and the dialog says when that mattered. Nothing else is
forgiven: "00731" is not 731, and it says so. An empty cell matches nothing, a key that stands several times takes the first row, and a row here never
becomes two. Two lists without a column that names their rows are compared whole. Both are worked through in steps of 12 ms, and closing the
dialog stops them. Added columns are one step in `edits.ts`: their cells are held as the column's own (`fills`), so 200,000 of them are one change and typing on stays quick.

**A table the team edits together** (More › "Share with …", in a team workspace or project only) is a copy in the team's rooms and no file. Only the
press of Share sends one, after a dialog that says what goes and who can open it; later edits of the file are not shared. The room `tables` lists
them, and each has a room of its own (`table-<id>`): one entry to a row, one field to a column, both with ids that never change, and the row's place as
a key in it. So people in different rows never meet, and two in one row only in the same cell (the room merges by field). There the first one's words
stay, and the second one gets theirs back in the line over the table, to put in, add as a row or copy; so do words that were refused after being offline,
or typed into a row that was removed. One starts with at most 1,500 rows, 50 columns and 3 MB, and can grow to 1,900 rows (a room holds 2,000 entries
and 4 MB). The columns are fixed. The rows go to the grid under numbers this page gives them, and the grid keeps the person on their row while
others come and go (`live` in `ui/tables/src/view/Grid.tsx`). Undo takes back only one's own, and only where nobody wrote since. A viewer looks and copies.
Rows that anybody removed are kept for 30 days in a room beside the table's own (`@mini/past`): More › "Recently deleted…" brings them back for everyone.
Whoever shared it, or runs the place, takes it off, with Undo. No question, no model and no action reads one, also not the two that answer the Agent below: they open files only.

**A column that works itself out** ("+" after the headings, or a column's menu) is kept as what it says, never as cells: `Work` in
`ui/tables/src/types.ts`, on the column, naming others by the numbers they keep. `ui/tables/src/work/` reads the plain words, says the sentence, reckons a row
and writes the Excel formula. A result is worked out when it is looked at, so it follows every change and a table of 200,000 rows stays quick.
A CSV gets the results. A workbook gets a formula with its result in every row, unless Excel would come to another one in any row
(`whyValues`: a number kept as text, a day before March 1900): then it gets the results, and the dialog says why. Rounding is part of the formula,
so the two agree to the last figure. When a workbook is opened, a column is taken for one of these only if every row has exactly our formula and result.
Renaming a column it comes from changes nothing. Taking one out leaves the results as they read, which is said, and it is no formula from then on.

**How the table is laid out is the person's, and never the file's.** Which columns are on screen and in what order, those that stay in sight, widths,
row height, the figure under a column, groups and colour rules are kept with the sheet's place on this device (`view.look`, id `table`; `src/gridLook.ts`
goes between the names that are kept and the sheet's columns). Inside the grid a column is its place on screen: `Grid` in `ui/tables/src/view/Grid.tsx`
hands the sheet over with its columns turned round (`seenAs`) and turns every callback back, so copy, paste, the keys and the screen reader go by what is
seen while the app and the file hear only of the sheet's own columns. A new prop of the grid that speaks of a column needs its line there.
Figures and subtotals come from `total()` beside `answer()`, over the rows on screen; in a table of more than 20,000 rows they wait until it is left alone
for a moment (`gridReckon.ts`), so typing stays quick. The headings of groups are numbers below 0 in the list of rows; like the order, the groups stand while
someone types. A colour rule (`gridRules.ts`) judges a cell when it is drawn, the first that fits wins, and each also shows without its colour.
Rows can go by up to three columns: Shift and a press on a heading, or its menu (`RowSort.also`).
A row put in beside another in groups starts with what that row says in the grouped columns (`desk.insertRow(place, below, like)`), in the same
Undo step, and so does one added from a group's heading with its + button or the + key. A group that is worked out can't be filled, and that is said.

**Moving a row to another day changes one cell, and only the day in it.** `writeDate` keeps the order, the separators, the names, the noughts and the
time of day of the cell; an empty one gets what most of its column has. Which of 03/04 is the month is what the column was read as, never a
guess, and what is written is read back before it is used. A day of a workbook is typed as 2026-04-03, which the cell shows in its own look.

An open row (`src/row/`) is known by the number it keeps, never by its place, so it stays the same row while others come, go or are put in
another order; taken out of the table, it closes. What is typed in a field is one step through the desk when the field is left. One thing
stands beside the table at a time: the answer steps aside for the row, and a new question or "Tidy up" takes its place.
Before another file or sheet comes to the front the desk asks for what is still being typed (`desk.leaving`), so words never go with the file or into
the next one. `test/meets.ui.test.tsx` goes through the places where the grid, its layout, the open row and the types of columns meet.
What stands in one of its fields and is not in the table yet is kept by `desk.finish` before another file or sheet comes to the front, or the
file is read anew. When it closes, the keyboard goes back to the card or the table, not to what the kit finds near.

How a column is drawn (`src/cells/`) is a way of looking, kept with the sheet's place under the id "cells" and never in the file: a tick writes
the "Yes" or "TRUE" its column has, stars write 4 and a bar "60%". A cell that does not read as its column is drawn stays its words. The heading's
menu says what a column looks like it holds, and nothing is drawn another way until the person chooses it. A colour given to a choice goes through
`giveHues`, so every view has it. Links, mail and phone are plain links with `target="_blank"`: http, https, mailto and tel, never anything else.

The calendar goes by the fullest column of dates until the person picks one, and keeps to it from the first change on, so that emptying its
last cell does not take the calendar away. Dates that a formula or a worked-out column gives are not moved, which is said once.

**A board changes a cell and never the order of the rows.** Moving a card types the value of the column it comes to, so Undo and Save know of it; cards
stand in the order the table is in. The columns are the values of the best text or yes/no column until the person picks one (`bestLanes`), in the order of
well known words, of numbered steps, or as they come. From the first change on, the order is kept with the view (`per` in its choices), so a value that was
emptied keeps its column, and a new column is in the table only once a card is in it. With more than 30 values the most common have a column and the rest
are together under "Everything else". Sums come from `figure()`, the code of every answer. A heading is carried by `carry.ts` as a card with a number below 0.
The cards (`views/cards/`) are all of one height, which `layout.ts` counts from what stands on them: whoever changes a line height in `gallery.css`
changes it there too.
**A saved view is a name for how one sheet is seen**: the view in front with its choices, the order, the conditions and the words in Find. It lies on
this device under a key for each file (`tables:views:`), never in the file, 30 at most. Columns are named in it, so it follows a new name and Undo
of that. A column that is gone, or that holds something else by now, is left out when the view opens and said in one line; the saved view
itself keeps it for when the column is back, and that is no change of the person's. Every change is made on the list as storage has it by then, so two
windows add to one list. Views go along when a new table becomes a file and when the person goes on in a copy. "Changed since" is worked out from
what is on screen (`differs`), never noted by whoever changes it, so a new kind of view needs nothing for it but to keep its choices in `look.sets`.
**A chart is a question that is counted again.** It is kept as the same data as a question (columns by name), and `figures.ts` hands it to
`answer()`: two columns at once are several answers, one for each value of the second. No chart adds anything up by itself, so a bar and the
answer to the same question can't differ. `mend()` keeps only choices that go together: no line between things that do not follow each other, no
ring of averages, no parts on one another that do not add up. A press turns the part into conditions (`filterOf`) and narrows the table only when
they leave exactly its rows (`narrowed`). A chart counts the rows that Find and the conditions leave, unless it is set to "All rows". The first
one comes from the columns and is kept once the person changes the page. Over a long table the charts take turns, an answer at a time.
The five colours of a split are the kit's `--peer-1, 0, 2, 6, 4` in an order in which neighbours stay apart for people who see fewer colours;
texture, dash or shape says the same. They follow how common a value is in the whole table, so conditions do not repaint what is left.
**A figure of the summary is an answer.** `cross()` puts the rows into groups with the `split` of answers and adds them with the same `figures`, in one
going over of `view.rows` for all cells, and its test holds every cell, total and part against `answer()`. A total is worked out from the rows, never from the
cells beside it. Pressing a figure turns its cell into conditions (`filters`) that keep exactly its rows, and the table shows them. What was found
for a table nobody chose for stays while its file is open, and the first change keeps all of it, columns as `Ref`.

**What leaves Tables is one sheet, whichever way it goes.** `out/sheets.ts` makes it from the rows on screen, or from the lines of the summary, and every
writer reads that. In .xlsx figures and dates are such, and text is always text. In CSV and on the clipboard a text that a spreadsheet would run
gets an apostrophe in front (`plainCell`). Files go through `desk.writeBeside`: a taken name gets a number, and nothing is written over.

**The pages in the dialog are the pages that are printed.** `out/paper.ts` breaks the words into lines and the rows into pages itself, from the measured width
of the words, so nothing is left to the print engine. Type gets smaller down to 7 px so that all columns fit; after that they go on side by side, each page
with the first column again. At most 200 pages are laid out, in short turns, and the dialog says how many rows are on them.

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
| "which item sells best" | that item: Sourdough loaf | what it comes to, of the whole, and every item in that order; those that come to the same are all named |
| "March against April" | $924.69 less | both months side by side; says so when one of them is not over yet |
| "average spend per month" | the average, and over how many months | each month, with the average as a line across them |
| "orders per day of the week", "newest first" | the figure for all of it | a list: days of the week do not run on, and time turned round is no chart |

Every one of these is made of words of the sentence, and each word opens its own choices (`view/Sentence.tsx`, `view/further.ts`). "Show as…"
offers shares, the average and the last two months to whoever does not know that they can be asked for. After any press the question goes
through `mended()`, which drops what no longer fits. While "the 5 biggest" are shown the table has their order; the order the person had
chosen waits and comes back.

**No model ever gives a figure, and a question typed here shows no model a row.** `read()` runs on this device first. Only when it is not sure, and the setting
"Use my model when a question is not clear" is on, `modelRequest()` goes to the person's model with the question, the headings, how far
numbers and dates run and a few common values. What comes back counts only if `modelAnswer()` finds a question this very sheet can be
asked. The view says so every time a model was asked.

Slow work on a long table (questions to start with, the first reading, counting again after a change) waits until the table is drawn
and nobody is typing in a cell (`calmly` in `desk.ts`).

**Mini's Agent may answer from a table when the person asks it, and nobody else may** (the person's words, 24 December 2026: "Yes, when I
ask"). `tables.look.v1` tells the shape of a table, `tables.answer.v1` counts an answer with the same `answer()` as the view and gives at
most 10 of the rows behind it. When the words are not clear it says which it could not place and never guesses. `mustBeAsked()` in
`agentAnswers.ts` runs before anything is read. It wants all three:

- the caller is a run of Mini's Agent: not another app, not an outside agent, not the person's own command line;
- `asked` is true. The Agent takes that word out of everything a model writes and puts it in only for the person's own message in their own
  chat (`apps/agent/src/core/tableAsks.ts`), so bots, schedules, mail, board tasks, playbooks, helpers and resumed runs have none;
- "Let the Agent answer from my tables when I ask" is on.

A file the person did not name in that message or earlier in the chat gets a card first. Nothing is written and nothing is kept here. The
chat keeps the answer and its step. `private: true` on both keeps the run out of the Agent's memory, background summaries and other
chats, and the rows go to the model for that one question only (`apps/agent/src/core/one-question.ts`). The file as saved is what counts, up to 4 MB, and at most as many cells as
a worker's memory holds. `open` in the answer is what `desk.openAt()` takes, so a press under the Agent's answer shows it here with its rows.

**The Agent may make a new table, and never change one** (the person's words, 25 December 2026: "Yes, new tables only"). `tables.make.v1` (`makeTable.ts`)
writes one new CSV file with all its rows, for Mini's Agent alone; a taken name gets a number. Do not add an action that changes, adds to or removes a
table for an agent, or give the two above a wider door, without the person's word.
`tables.append.v1`, `tables.create.v1`, `tables.files.v1` and the `tables.page.*` actions refuse an agent, a run and every app but the Browser (`forLog` in `worker.ts`).
