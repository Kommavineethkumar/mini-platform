# Boards out and back

A frame, or a whole board, can become something else: a note in Notes, a table, a picture, slides. Until now that was a copy, and from the
next edit on the two went their own ways. With the Labs switch "Boards as notes, tables and files" (Canvas, `labsOutAndBack`, off by
default) Canvas remembers what a frame became, and a person can bring either side up to date later without losing what they changed on
the other. This page is about the note and the table, and about the parts the others use.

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
its title, when both were last the same, and the words both had then, line by line, each with its shape and its frame. A frame is a line of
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

The file is made, read and written through Files' own actions. Files answers a CSV as its first 250 rows and not as its text, so the text is
read with the Editor's `editor.read.v1`, after Files said which revision it has: a file saved in between is newer than that revision, and
Files refuses the change. Without the Editor the panel says that it is needed. `docs/CHANGE_REQUESTS.md` (`files-csv-text`) asks Files for the
text; Canvas takes it from there as soon as it is answered. Files keeps its own copy of the file before each write.

## A note laid out on a board

"Lay out a note…" (More, and the command menu) starts from the other end. A small dialog lists the newest notes, or those with the words
typed; choosing one shows what would come, and one button puts it on the board (`useLayNote.tsx`, `LayNote.tsx`, `noteList.ts`).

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

## What never leaves

Who wrote what, comments, votes and speaker notes are in neither. The note's id, the file's path, their titles and what is written there that
nobody ticked never go to the board. No agent action reads the records.
