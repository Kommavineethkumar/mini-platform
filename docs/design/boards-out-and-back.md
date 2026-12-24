# Boards out and back

A frame, or a whole board, can become something else: a note in Notes, a table, a picture, slides. Until now that was a copy, and from the
next edit on the two went their own ways. With the Labs switch "Boards as notes, tables and files" (Canvas, `labsOutAndBack`, off by
default) Canvas remembers what a frame became, and a person can bring either side up to date later without losing what they changed on
the other. This page is about the note and the table first, then about a picture or slides, and about the parts they share.

With the switch off nothing on the screen changes, and nothing is read or written.

## What a person does

1. Select a frame, or nothing for the whole board. **Export, "Keep as a note"** (also in the command menu) makes the note at once and says
   "“Launch plan” is a note now", with Open. When it has a note already the row reads "Open its note". A selection of other shapes keeps
   "Save to Notes", which opens Notes' own sheet as before. **"Keep as a table"** stands beside it and makes a CSV file in the workspace
   folder at the first free name ("Launch plan.csv", then "Launch plan 2.csv"), which opens in Tables, or in Files where Tables is not there.
2. A small mark under the frame says **"In Notes"**, and "In Notes · 3 changes" when the two differ. The whole board has no corner to stand
   at: it has the board's quiet notice line, "The board’s note has 3 changes · See them", only while there are any. A frame that is both has
   one mark, "In Notes and Tables", with the changes of both counted together; the whole board's line tells of the note first, then the table.
3. Pressing the mark says when both were last the same, with one main button: "See the changes" when there are any, else "Open the note".
   A note that was deleted or is in Trash says so there, and offers a new one, and so does a table that was moved, renamed or deleted.
   "Stop keeping in step" forgets the pair; the note or the file stays. With both, the panel has a short section for each and still one
   main button, on the first that has something waiting.
4. **"Bring both up to date"** lists what would come to the board and what would go to the note, each line with a tick. New, changed and
   moved lines are ticked. A line that is gone from one side is not, and says what ticking it does. A line changed on both sides asks whose
   words to keep. One button does it, and one Undo takes it back on both sides.

## What is remembered

One record for each pair (`apps/canvas/src/copies.ts`, `mini.canvas.copies.v1`): the board and the frame, the workspace, the note's id,
its title, the board's name then, when both were last the same, and the words both had then, line by line, each with its shape and its frame. A frame is a line of
its own, whose frame is itself. For a table `ref` is the file's path, and `table` says which columns are the board's. The newest 60 are kept.

It is kept **on this device only**. A note is a person's own, and its id and a file's path are about this computer, so none of it goes onto a
shape or into the board's room: other people on the board see no mark. A copy of a frame, or of a board, does not carry the record. A frame that is deleted
keeps its record for a while, so the board's Undo brings the mark back too; meanwhile its note is not read.

## What counts as a change

`apps/canvas/src/inStep.ts` compares three things line by line: what both sides had, the board now, the other side now. It knows nothing
of notes, so a table can use it too.

* On the board a line is its shape. On the other side it is found again by its words: the same words in the same order under the same
  heading, the same words anywhere (it moved), then the most alike of what is left (it was edited). What is left over is new, or gone.
* Changed on one side: it goes to the other. Changed to the same on both: nothing to do. Changed on both and different: the person chooses,
  and until then it stays as it is on both.
* A frame and its heading are renamed together. A new heading with lines under it is a new frame, and a new frame a new heading; an empty
  one is not a change. A frame that holds a picture or a drawing is never offered to be removed.
* A heading taken away while its lines stay is a change to how the note looks. The moves it would mean are listed, not ticked and not counted.
* The order of lines under one heading is each side's own.
* What was not chosen is left, is found again the next time, and is still counted, except long texts, tables and code (below).

## The note

`apps/canvas/src/copyNote.ts` writes the note once and from then on only edits it.

* A frame is the title and its lines; a whole board is what stands outside the frames, then a heading for each frame. A sticky or a shape is
  a list item, with its further lines indented under it, a text box a paragraph, a passage a quote with its source line, as "Save to
  Notes" writes one. A text box that would read as a list or a heading is written as an item.
* Read back, an item is one line with everything indented under it. A tick, the kind of bullet, bold words and a link's address are not
  part of the words, so changing those is not a change to the board.
* An edit replaces the words of one line. Its mark, its tick, its place and every other character of the note stay as they are. A new line
  goes after the one it follows on the board, with the same kind of mark, or to the end of its group.
* A paragraph a person wrote in the note is offered as a sticky in that frame. A long one (over 400 characters), a table, a picture and code
  are offered without a tick and are not counted, so a note that grew into an article does not nag.

## The table

`apps/canvas/src/copyTable.ts` writes the file once and from then on only edits it: it knows where each cell stands in the text.

```
Group,Note,Owner,Due
Shortlist,Book the venue,Ann,Friday
```

* One row for each line of the board, in reading order. **Group** is the frame, and is left out while nothing stands in a frame below the one
  that is kept; the first frame that comes later gives the file the column, after every other. An empty frame has no row and is not a change.
  Two frames of one name are "Later" and "Later (2)" there. Where a passage came from is not in the table.
* When at least three stickies, and at least half of them, have further lines like "Owner: Ann" with names that come back, those names are
  columns of their own, at most 12, in the order they are first seen. This is decided once, when the table is made. What does not fit
  stays in the words' cell with its line breaks. Read back, a row is the sticky's words again, so a round trip changes nothing; a sticky that
  names Due before Owner keeps doing so.
* **An edit replaces only the cells it is about.** The separator, quotes, line ends, the mark at the start, columns and rows a person added,
  blank lines and a missing break at the end stay as they were, byte for byte. A new row goes after its neighbour, with their columns empty.
  A row that is removed takes their cells in it too, which the sheet says; it is never ticked by itself.
* **Rows are found again by their words**, so sorting the file is no change, and the board's order is not told to it. A row with no words is
  no line. A Group no frame has is a new frame. A column of theirs is not put on the board.
* **A heading that was renamed** is known by what stands under it, and keeps its new name. A column of the board's that was taken away (Group,
  Owner) is a change to how the table looks: nothing on the board changes, and it is not made again. Without the column of the words, or
  the headings, the two cannot be compared; the panel says so and offers the table, or a new one.
* **Words a spreadsheet would work out** ("=", "+", "-" or "@" first, a plain number aside) get an apostrophe in front, as Tables does for the
  answers it saves, and lose it again when they are read.
* Over 900 KB, over 2,000 rows, or no longer UTF-8 text: the panel says which, and nothing is guessed.
* A sticky that is reworded from the table is written as it stands there, without the note's reading of Markdown.

The CSV is read by Canvas itself and not with `ui/tables`. That package would add 62 KB (25 KB zipped) with its Excel reader, and it saves
typed cells and rows at the end, but takes no row out and puts none between. A test opens what Canvas writes with it, and the other way round.

A frame that is a note and a table is compared with each by itself. Bringing the note up to date changes the board, which is then a change
for the table: that is told, and not done by itself.

What a kind of copy has to bring (how it is written, read, compared, changed and opened, and its words) is `apps/canvas/src/copyWay.ts`;
`notesLink.ts` and `tableLink.ts` are each one, and the hook, the mark and the sheet know no more of them than that.

## When it looks, and how it writes

The note or the file is read when a board with one opens, when the person comes back to the view, and after a change made here. Never on a timer. The
board's side follows the board.

"Bring up to date" reads it once more. If either side now says something other than what is on the sheet, the sheet shows that and
nothing is written. Then the note or the file is written, and only if nobody changed it since it was read (`expectedUpdatedAt`; for a file
`expectedRevision`); then the board, as one
step of its Undo; then the record. If it cannot be written the board is left alone; if the board does not take it, the note or the file is put
back. Someone who may only look at the board can bring the note or the table up to date and not the board. On a board other people can open, the sheet
says that everyone will see the words before they go there.

The file is made, read and written through Files' own actions. Files answers a CSV as its first 250 rows, and with `source: true` its whole
text and revision too, which is what Canvas asks for. A Files from before it could is asked for the revision, and then the Editor for the
text (`editor.read.v1`): a file saved in between is newer than that revision, and Files refuses the change. Without the Editor the panel
says that it is needed there. Files keeps its own copy of the file before each write.

## A note laid out on a board

"Lay out a note or table…" (More, and the command menu) starts from the other end. A small dialog lists the newest notes and tables, or those
with the words typed; choosing one shows what would come, and one button puts it on the board (`useLayOut.tsx`, `LayOut.tsx`, `layList.ts`,
`laySource.ts`). How it stands there is the same for both (`layPlan.ts`).

* **One frame around the rest.** The note becomes one frame with its name. In it stands a frame for each heading, whatever its level, and a
  sticky for each line; what comes before the first heading is in the outer frame itself. So the pair is one frame and one note, and the
  mark, the sheet and the comparison are the ones above. There is no title text beside it: the frame's name says it.
* **The same reading as the comparison** (`apps/canvas/src/noteToBoard.ts` uses `readNote` and `noteSide`), so right after it nothing
  differs. A long text, a table, code and a picture stay in the note, as the sheet leaves them unticked. Ticks stay there too.
* **A part of a note.** One heading can be laid out alone, with the headings inside it, and past 150 stickies or 40 headings the rest stays.
  The record then names the frames that hold all of their heading (`part`). A new line anywhere else in the note is offered in the sheet, not
  ticked and not counted, or the mark would tell of everything the person chose to leave.
* **Once on a board.** A note whose frame is on this board, or that is the whole board's note, is shown there and not put on it again. After
  an Undo its record finds no frame, so nothing is shown or read and it can be laid out again; Redo brings the frame and the mark back.
* The board is written first, then the record. If this device cannot keep the record, the notice says that the two are not in step.

A frame inside another that grows for a new line moves what stands under it down and grows the frame around it (`copyBoard.ts` `makeRoom`).
When two headings have one name and only one of them has a frame, the one that has the frame's lines is taken for it. Two that are both empty
cannot be told apart.

## A table laid out on a board

The same dialog lists the CSV and TSV files of the workspace (`tableList.ts`), by name and without opening one. An Excel file is not listed;
one that is searched for by name says "Save it as CSV in Tables first" and opens there.

* **Two choices, both filled in** (`apps/canvas/src/tableToBoard.ts` `firstChoice`). "Words from" is the first column that is mostly words and
  mostly different: not a number, a date or a code. "Frames from" is a column of 2 to 8 short values that come back; one called Status, Group,
  Stage or the like is taken first. It can be "No frames".
* **A sticky for each row**, in a frame for its value, in one frame with the file's name. A row with nothing in that column stands in the
  outer frame itself. The next four columns with something in them stand under the words as "Owner: Ann"; a column with a value over 120
  characters is passed over, or its rows would be too long for a sticky.
* **From then on it is a table like any other**, with the columns that were chosen in its record. So a sticky moved to another frame is a new
  Status in the file, one cell, and a Status changed in the file moves the sticky. Every other column stays byte for byte as it was.
* **At most 150 rows and 40 frames**, down the file. The dialog says how many rows stay, and `part` works as for a note. With only the first
  rows on the board an edited row is looked for right where it was and nowhere else (`inStep.ts` `crowd`): of 1,000 rows one is always more
  alike than the row itself. If it cannot be found it is told as gone, not ticked.
* Rows with no words, or over 400 characters with their columns, stay in the file and are said. A file of over 2,000 rows, over 900 KB, or
  without headings is not laid out, and it says why.

## The way back

A person who stands in the note or the table sees which board it is on, gets to its frame in one press, and can start a board from there.

* **Notes**: the bar under a note says "On the board Launch plan", or "On 2 boards" with a small list, beside the Board tasks it is on. More has one
  row, "Lay out on a board…", or "Open its board" once it is on one. It stands in for "Put on a board", which copies the same words once, so the
  two never stand together; with the switch off that row is back. Only a person's own notes, and no notebooks.
* **Tables**: the menu of the file's name has "On the board Launch plan" under the file, and More the same one row, for a saved CSV or TSV of the
  workspace. With changes that are not saved it says "As it was last saved", since that is what Canvas reads.
* **Files**: the same row behind "More…" in the menu of an open CSV or TSV. It is not in the menu of a row in the list, which is full.
* **An Excel file** has no row anywhere: Canvas keeps none in step.

`canvas.copies.where.v1` answers it (`apps/canvas/src/copiesWhere.ts`): `{ kind, ref }` gives `{ on, boards }`, at most 8 boards, the newest first, each with its
name, its frame's name and the params that open Canvas there. `on` is the switch: with it off, or without Canvas, the other apps show
nothing. Notes may ask about a note, Tables and Files about a file, and the person about either; every other app, every agent's run and every
guest is refused. The apps ask when the note or the file opens and when the person comes back, never on a timer, and keep nothing of the answer
(`sdk/js/src/onBoards.ts`, which all three share).

* A frame that is gone from its board is left out (the copy of the board on this device says so), and so is a deleted board, one the person was taken off, and one of
  another project. When a frame goes between the look and the press, Canvas says that what the link was for was deleted, and opens the board as usual.
* A person's own boards are named as they are now. The workspace's board has the name it had when the two were last brought together, which the record keeps (`boardTitle`).

"Lay out on a board…" opens Canvas with `{ layOut: { kind, id, at } }` (`layAsk.ts`), and Canvas shows "Lay out a note or table" at the preview of it. Nothing
goes on a board before "Put on the board". The board is the one that is open in Canvas, and the preview names it when the person came from another app and has more
than one. A press counts once and for ten minutes, so a restored window does not bring it back. While the board is presented, or an earlier version of it is up, Canvas
says to close that first. Someone who may only look is told so in the preview.

Notes opens Canvas itself. Tables and Files may not open other apps' views, and need not for this: they send the same params as the data of the `canvas.open` intent.

## Files: a picture or slides

"Save to Files…" (Export, and the command menu; `useSaveToFiles.tsx`, `saveFiles.ts`, `SaveToFiles.tsx`) keeps the board, a frame or a
selection as a PNG in Pictures or as PowerPoint slides in Presentations, through `files.made.keep.v1`.

* It goes one way: nothing is read back from a picture. The record holds a fingerprint of what the board showed (`drawn`) and the file's
  revision, so the dialog says "This is up to date", or that the board changed since, with "Update the file".
* The file is written over only while it is exactly the one Canvas wrote. One that was changed, moved or deleted is left alone, and a new
  one is offered. A selection has no name on the board, so it always makes a new file.
* The record is in the same book, written the same way (`copiesStore.ts`), so two panes cannot lose one another's.

## The Export menu

With the switch on the menu is the scope, then "Keep as a note", "Keep as a table" and "Save to Files…", then "Download PNG" and "Download
PowerPoint", then "More…" for the rest in place: "Transparent background", "Download SVG", "Copy as PNG", "Copy as text" and "Copy as Mermaid".
"Transparent background" changes what the downloads hold, so while it is on it stands above them each time the menu opens. With the switch off
the menu is the one from before.

## What never leaves

Who wrote what, comments, votes and speaker notes are in neither. The note's id, the file's path, their titles and what is written there that
nobody ticked never go to the board. No agent action reads the records: `canvas.copies.where.v1` refuses every agent.
