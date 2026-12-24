# Boards out and back

A frame, or a whole board, can become something else: a note in Notes, a table, a picture, slides. Until now that was a copy, and from the
next edit on the two went their own ways. With the Labs switch "Boards as notes, tables and files" (Canvas, `labsOutAndBack`, off by
default) Canvas remembers what a frame became, and a person can bring either side up to date later without losing what they changed on
the other. This page is about the note, the first of them, and about the parts the others use.

With the switch off nothing on the screen changes, and nothing is read or written.

## What a person does

1. Select a frame, or nothing for the whole board. **Export, "Keep as a note"** (also in the command menu) makes the note at once and says
   "“Launch plan” is a note now", with Open. When it has a note already the row reads "Open its note". A selection of other shapes keeps
   "Save to Notes", which opens Notes' own sheet as before.
2. A small mark under the frame says **"In Notes"**, and "In Notes · 3 changes" when the two differ. The whole board has no corner to stand
   at: it has the board's quiet notice line, "The board’s note has 3 changes · See them", only while there are any.
3. Pressing the mark says when both were last the same, with one main button: "See the changes" when there are any, else "Open the note".
   A note that was deleted or is in Trash says so there, and offers a new one. "Stop keeping in step" forgets the pair; the note stays.
4. **"Bring both up to date"** lists what would come to the board and what would go to the note, each line with a tick. New, changed and
   moved lines are ticked. A line that is gone from one side is not, and says what ticking it does. A line changed on both sides asks whose
   words to keep. One button does it, and one Undo takes it back on both sides.

## What is remembered

One record for each pair (`apps/canvas/src/copies.ts`, `mini.canvas.copies.v1`): the board and the frame, the workspace, the note's id,
its title, when both were last the same, and the words both had then, line by line, each with its shape and its frame. A frame is a line of
its own, whose frame is itself. The newest 60 are kept.

It is kept **on this device only**. A note is a person's own and its id is about this computer, so neither goes onto a shape or into the
board's room: other people on the board see no mark. A copy of a frame, or of a board, does not carry the record. A frame that is deleted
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

## When it looks, and how it writes

The note is read when a board with one opens, when the person comes back to the view, and after a change made here. Never on a timer. The
board's side follows the board.

"Bring up to date" reads the note once more. If either side now says something other than what is on the sheet, the sheet shows that and
nothing is written. Then the note is written, and only if nobody changed it since it was read (`expectedUpdatedAt`); then the board, as one
step of its Undo; then the record. If the note cannot be written the board is left alone; if the board does not take it, the note is put
back. Someone who may only look at the board can bring the note up to date and not the board. On a board other people can open, the sheet
says that everyone will see the words before they go there.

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

Who wrote what, comments, votes and speaker notes are not in the note. The note's id, title and words from the note that nobody ticked never go
to the board. No agent action reads the records.
