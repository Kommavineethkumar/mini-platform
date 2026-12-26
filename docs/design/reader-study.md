# Study

Labs, off by default: Reader `labsStudy` ("Study"), in Settings › Labs. The Reader holds the excerpts
(`apps/reader/src/study/`), and Canvas takes the map (`apps/canvas/src/studyArrival.ts`, `StudyWays.tsx`). Canvas has no
switch of its own: a map reaches it only when the Reader's switch is on and the person presses "Map it in Canvas".

## The reference

MarginNote, a study app for PDFs and EPUBs. You select a passage, it becomes an excerpt card, the cards gather into an
outline and a mind map beside the book, each card links back to its passage, and the cards can be reviewed as
flashcards on a spaced schedule.

## What Mini does with it

Mini already has the two halves of that: a Reader that knows a PDF's pages, chapters and rotation, and a Canvas that
draws, edits and shares mind maps. MarginNote has to build its own mind map inside the reader. Study instead makes the
two apps one study space, so the map is a real board: you can draw on it, link it to other boards, comment, review it
with a team or send it on to Builder or Creative.

- **Excerpt, not highlight.** Select words on a page, or in the reading view, and press **Excerpt** beside them, or `E`. The passage stays
  softly lit on its page and becomes a card in the Study panel, under the PDF's own chapter (the outline the PDF ships
  with). One gesture, and nothing to file.
- **Cards you can shape.** Each card holds the passage, your own words under it, and a colour. `Alt →` hangs a card
  under the one above it, `Alt ←` moves it back out, so the panel becomes an outline in your terms while the chapters
  stay the PDF's. `Enter` goes to the passage, `↑ ↓` move between cards, `Delete` removes one and **Undo** puts it
  back with the cards that were under it.
- **The page remembers.** Every excerpt keeps a small dot in the page margin. Press the dot and its card opens in the
  panel; focus a card and its passage brightens on the page; press its page number and the PDF goes there.
- **Map it in Canvas.** One press opens Canvas beside the PDF with the study as a two-sided mind map: the PDF at the
  root, a colour per chapter, a node per card with your words first and the passage in quotes. It lands as one step of
  the board's Undo, to the right of what is already there, as Creative's and Builder's hand-offs do.
- **The way back.** Select a node from the map and "Open in Reader · p. 12" appears under it. It opens the PDF at that
  page with the passage lit. The way back is kept on this device, never on the board: a teammate on a shared board sees
  the map, not a button to a PDF that is on your computer.

- **Excerpts leave the Reader.** More in the panel's foot sends the study to Notes, asks the Agent about it or copies it; More
  on a card copies or sends that one. A note has the PDF's title, its chapters as headings, your own words first and each
  passage as a quote with its own source line (`> — Source: Title · papers/a.pdf, page 3 · via Reader`), so Notes can open it
  again. It goes through Notes' "Save to Notes" sheet, and nothing is saved until you press Save there. The Agent gets one
  attachment for each PDF, with the way back to it, and a first question you can change. Copies name the PDF and page, never
  the file's path.
- **All PDFs.** Once a second PDF of the workspace has excerpts, the panel offers *This PDF* and *All PDFs*. All PDFs lists every
  excerpt by PDF, with a search over the passages and your own words. Press one and its PDF opens there; tick some, or
  everything found, and send them on as one set. A PDF that is not where it was says so. *Find it* looks through the
  workspace folder, offers the very same file first, and puts the excerpts with the one you choose; until then they can still be
  copied and sent.
- **In a project** (Labs: Projects). The project's excerpts are a choice of their own, "In Trip", and open from the Reader's start screen;
  the whole of it goes to Notes as one note, or is copied. See [projects](projects.md).
- **In Notes.** Notes lists them under Excerpts, and "Kept about this" shows a PDF's own, each opening at its passage.

## Choices

- **Excerpts live with the PDF, on this device.** Stored in the Reader's own storage, keyed by workspace and file path
  (`mini.reader.study.v1:<workspace>:<path>`). A PDF outside the workspace cannot keep excerpts, and the panel says so.
  A PDF renamed or moved in Files keeps them: the Reader knows the file again by its fingerprint (`src/home/`) when it opens at
  its new path and nothing is at the old one, brings the excerpts, their reviews, the pin and the page along, and says so once
  with Undo. A copy, with the first file still there, starts with none.
  Nothing goes to a server or another person until you send it yourself: onto a board, into a note, or to the Agent.
- **Private to you and Notes.** `kept.items` gives excerpts to the Notes app acting for you, and to nobody else: no agent run,
  no other app, and nothing while Study is off. A search there looks in all of an excerpt and in your words on it, and an
  excerpt goes into a note whole.
- **Positions are page fractions.** An excerpt keeps its lines as fractions of the page, plus the rotation they were
  taken at, so it lands in the same place at any zoom, in any pane size and after the page is turned.
- **Calm by default.** The Excerpt button shows only while words are selected on a page. On the board, only selected
  nodes show their way back, so a map of a hundred cards stays a map.
- **Limits that say what happened.** 400 excerpts a PDF, 150 nodes a map. Past the map's limit the later cards are
  left out and the notice in Canvas says how many.
- **No new permissions.** The Reader opens Canvas the way every Mini app opens another (`mini.ui.openView`), and Canvas
  opens the Reader the same way. Agents gain nothing.

## Study review (Labs: `labsRecall`)

MarginNote turns excerpts into flashcards and reviews them in a separate card deck. Mini reviews them **where you read
them**. Start a review from Review in the Study panel; the Reader turns to each due excerpt's page and covers the passage
with its card's colour. The bar at the bottom gives the cue (your own words on the card, else its chapter, else its page)
and asks what the covered passage says. Space shows it; 1 to 4 say how well you recalled it (Again, Hard, Good, Easy),
and each button says when the excerpt comes back. The page around the cover is the hint, the way a book remembers where
a sentence was on the page.

- **A short, gentle schedule.** A small SM-2 style rule (`src/study/recall.ts`): Again brings the passage back in ten
  minutes and up to twice more in the same review; Good brings a new one back tomorrow, then further each time. At most
  20 new excerpts join one review, in reading order, after the ones that are overdue.
- **The page shows what you hold.** With the lab on, each margin dot says how well its passage is held: hollow when it
  has not been reviewed, ringed when it is due, faint when it is fading, solid when it is held. You see the shape of
  your memory of the book while you read it.
- **Kept with the study, on this device** (`mini.reader.recall.v1:<workspace>:<path>`), separate from the excerpts, so
  turning the lab off leaves the cards as they were.
- **Keys.** Space or Enter shows, 1 to 4 rate, Escape ends. Screen readers hear the cue, then the passage when shown;
  the covered dot's label never names the passage.

## Where it still differs from MarginNote

- **Review is of whole excerpts.** MarginNote can cloze single words inside a card; Mini covers the whole passage.
- **No review across PDFs.** Each PDF has its own review; there is no daily queue across every book yet.
- **One way, Reader to Canvas.** Editing the map in Canvas does not change the cards in the Reader. Mapping again adds
  a new map rather than updating the old one.
- **PDF only.** No EPUB, and no excerpts of pictures or regions, only selected text.
- **No cross-book map.** Each PDF has its own study and map. Excerpts of several books can be searched and sent together, but
  MarginNote can also arrange them in one notebook.
