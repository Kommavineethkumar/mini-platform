# Reader (`dev.mini.reader`)

A PDF reader for Mini, built from the `pdfjs_clone` prototype: pdf.js canvas pages with a selectable text layer, a Liquid Glass
toolbar, Light / Dark / Sepia reading modes with an Extra contrast switch, and a reading view (text only, reflowed) (Apple Books / Safari Reader style) for narrow panes
and phones. The Agent can read, search and cite the open PDF.

## Why a separate app (and not a bigger Files)

| | Files | Reader |
| --- | --- | --- |
| package today | ~55 KB | 566 KiB (pdf.js is 1.6 MB minified, ~490 KB deflated) |
| job | browse, edit, checkpoint text | read long documents |

pdf.js would multiply Files' package size by ten and put a document engine in an app people open for `README.md`. The Reader is
optional, installs and updates on its own (INTEGRATION.md rule: apps are installed, updated and disabled independently), and Files
only knows a *named intent*, not the Reader: a PDF in Files shows **Open in Reader**, which sends the standard `open.file` intent (`{ path, mime: "application/pdf" }`) through the shell, falling back to `open.pdf` when the host has no handler for it. The Reader answers both. (`open.file` carries any file type and the manifest cannot filter by type yet, so the Reader checks for `.pdf` itself and says so when it is handed something else.) With
no Reader installed Files says so and loses nothing else.

## How it is put together

```
manifest.json        24 actions, widget, topbar, intents open.file + open.pdf + open.review, capabilities host.fs (read only) + web.pdf (saves one PDF into the PDFs folder) + storage.kv + actions.invoke (exact ids of other apps, for the tools that ask them) + portal.api (optional, reviews)
src/pdf.ts           the ONLY file that touches vendored pdf.js (blob worker, password errors, typed surface)
src/session.ts       one open document: bytes -> pdf.js -> reading model, position, resume
src/reading/model.ts the reflow engine: text runs -> typed blocks (pure, no DOM, no pdf.js import)
src/reading/extract.ts pdf.js pages -> model input, outline resolution, metadata
src/reading/queries.ts outline / text slice / search / citation over a model (UI and agent share them)
src/refs/            the PDF's own reference list, and what to do next with each entry
src/cite/            the PDF as a reference: details found in it, the person's own, the style (docs/design/sources.md, "Citations")
src/findall/         find in all PDFs from the start screen, and the text kept for it
src/bookmarks.ts     the person's own bookmarks (pure); useBookmarks.tsx keeps them and lists them over the Contents
src/ownView.ts       the size and view each PDF was left in (pure); useOwnView.ts shows and keeps them
src/openPdfs.ts      which PDFs have a row in Mini's sidebar (pure); useOpenPdfs.ts says them and answers a press, a close and the plus
src/sample/          the sample document (written by sample/make.mjs) and the workspace folder's PDFs on the start screen
src/handlers.ts      the `handler: "ui"` actions (what the Agent calls)
src/review.ts        document reviews: share plan, anchors, links, Portal client (ReviewPanel.tsx is its panel)
src/shelf/           the reading shelf (Labs: Projects): a project's PDFs as books on the start screen (model.ts is the rules, useShelf.ts reads the pages, keep.ts keeps them past the 30 recents, marks.ts is the flags and words for what Study has marked)
src/library/         the library: every PDF read or put aside, as covers or a list, with statuses, collections and work on several (below)
src/log/             the reading log: what counts as reading (track.ts), the week, the goal, what was finished (below)
src/live/            live reviews: who else is reading, comments that arrive by themselves, following a teammate, the review as a shared item
src/aloud/           read aloud (Labs): what is said, the voice, the bar and the mark on the words
src/team/            team highlights (Labs): Study's excerpts shared with a team workspace, their marks, cards and replies
src/passon/          words turned into a task, event or card (Labs), and the pen marks that show what came of them
src/neighbours/      which of Mini's other apps' actions are here, and one time-boxed read of one
src/sitting/         Read to here (Labs): the ribbon at the page to stop at, its ruler, and a time for it
src/paper/           put a PDF where it belongs (Labs): a tag on a bill, receipt, booking or recipe that adds it to another app
src/fill/            fill in and sign (Labs): finding lines and boxes, the drafts, the signature, and the writer of the filled copy (fill/pdf/)
src/learn/           a PDF's own words learned with Flashcards (Labs), and the lines under them that go as they are known
src/echoes/          where your notes quote this PDF (Labs): pencil brackets in the margin, and the slip that opens from one
src/reviewMarks/     review notes on the page (Labs): underlined passages and their numbered markers
src/cutout/          cut out a figure (Labs): the cut line, finding figures, the picture, the slips and where they go
src/stage/           present from your phone (Labs): the pad on the paired phone, and the black screen
src/tablemath/       work with a table on the page (Labs): figures pencilled under a column, and the way to the Tables app
src/tasks/           a comment of a review becomes a task (the same switch), and the comments for an agent
src/reviewwork/      see a review through (Labs): how those tasks stand, how much is settled, going over the rest together
src/worker.ts        library, progress, preferences, widget (QuickJS worker, no pdf.js)
src/App.tsx          view, Chrome.tsx glass toolbar + sidebar, PageList.tsx canvases, Reflow.tsx article
vendor/pdfjs/        pdf.js 4.5.136 (Apache-2.0), minified; see its README
```

* **Sandbox.** The frame is an opaque origin, so pdf.js's worker starts from a `blob:` URL (CSP allows it); if that is refused the
  parser falls back to the main thread. `isEvalSupported: false`, no URL fetching, no network capability.
* **Agent actions are `handler: "ui"`.** The worker runtime (QuickJS, 64 MB heap) is the wrong place for pdf.js, so the view
  answers `reader.text.v1` and friends. When the Reader is not open the shell mounts it hidden to answer (CONTRACT § 4), so an
  agent run needs nothing from the person.
* **Reflow is data, not HTML.** The model emits blocks (`heading | paragraph | small | list | code | table | quote | equation`) with
  inline `b`/`i` spans; Preact renders them. Heuristics ported from the prototype: line grouping, column ordering with spanning
  titles, running head/foot removal by cross-page repetition, hyphen rejoining, relative heading sizes from the document's own body
  height, code indentation from x offsets, list continuation, simple tables.
* **Modes are CSS filters on the finished canvas** (Light = no filter, so pdf.js keeps its crisp native path). Switching never
  re-renders a page. `Auto` follows Mini's theme (`mini.on("theme")`); an explicit mode wins.
* **Auto view.** Narrower than 640 px (a phone, a thin pane) shows the reading view; wider draws pages. An explicit Pages or
  Reading view choice (Appearance › More options › Show as) wins.

## The library and the reading log (`src/library/`, `src/log/`)

Two quiet buttons under Continue reading, there once something was read. The start screen stays short until one is pressed; the library then
stands in its place until the person goes back (`mini.reader.library.view.v1`). Everything stays in `storage.kv` on this device, by workspace.

* **What is on the shelf** (`model.ts`). Every PDF with a kept page: opening one keeps its record past the 30 recents (`shelf/keep.ts`, 600), and
  every one the person put aside. `statusOf` says To read, Reading or Finished: from the page, unless the person said otherwise, and their word
  holds until the reading goes past it. Collections are lists of paths. A PDF that was renamed is found by `home/`'s old paths, so nothing is moved.
* **Changes** go on top of what is stored now (`swapped`), show at once and have an Undo that puts back only what they touched (`restored`).
* **Covers** (`covers.ts`): the first page as a small JPEG, drawn while the PDF is open or, for a card in sight, one PDF after another while the
  start screen shows; opening a PDF ends that at once. Without one, a sheet of paper with the title.
* **What counts as reading** (`track.ts`, pure). A page in front for under 8 s is leafing. Without a key, a scroll or the pointer a page counts for
  what its words usually take, and up to the slowest reader's time once there is a sign of somebody. A page is read after the time its words take at
  600 a minute. Nothing counts while the view is hidden or presents, or for a PDF from the computer, which has no path.
* **Finished** is written when the last page was read and at least half of the others were, or when the person says so.
* **No nagging**: no streaks, no reminders, nothing said about a day without reading. A goal is a line in the picture. The log can be turned off
  and cleared. No action, widget or tool reads any of it.

## Labs tools beside the page (`src/labs/`)

Each is off until its switch in the app's settings (or Settings › Advanced › Labs) is on, opens from *More*, and runs on this device. Only
one shows at a time, and never with Study or a review (`useReaderLabs.ts`). Going to a row lights its passage: `passage.ts`
matches the reading model's words to the page's text items on letters and figures alone, so hyphens, ligatures and line breaks
do not matter, and `MarksLayer` draws it where Find's marks go.

* **What changed between two PDFs** (`labsCompare`, `diff.ts`). The other file is read by `session.readAside`: its own pdf.js
  document, closed after its text is in, taking its turn with opening because the two share one worker. Passages are lined up
  first (identical ones wherever they went, then edited ones with the passage they grew from), then the words inside a pair.
  Layout is never a change. It yields every 12 ms and says when it left pages or changes out. Pictures are not compared.
* **Dates, amounts and duties** (`labsKeyFacts`, `facts.ts`). Rules, no model, and strict on purpose: a wrong row costs more
  trust than a missed one. A numeric date that could be read two ways is shown as written and not sorted as certain. Repeats
  fold into one row with their pages. Copies as tab-separated rows, or goes to Notes through `share.text`. Duties are English only.
* **Terms explained** (`labsTerms`, `terms.ts`, `TermLayer.tsx`). `“Term” means …`, names given in brackets, glossaries, and short
  forms checked letter by letter against the words before them. A card with the PDF's own sentence comes when the pointer rests
  on a term, or one is pressed; the reading view marks the first use on each page, which takes focus. More › Terms in this PDF
  is the keyboard's way there from the page view. Going to a definition keeps a way back.
* **Keep a page beside** (`labsPageBeside`, `useBeside.ts`, `BesidePanel.tsx`). More › Keep this page beside holds the page being
  read at the right of the pages, or under them at 760 px and below, while the pages move on. The page view's own `PageView`
  draws it through the shared `RenderQueue` under its own name (`slot`), so the same page can be on both sides and its words
  can be selected. Swap trades the two places; the divider takes drags and arrow keys. Nothing of it is stored.
* **Copy a table as cells** (`labsCopyTable`, `tables.ts`, `tableReader.ts`). Tables are found from where a page's words stand,
  not from its lines: rows that leave the same upright gaps free. It never changes the reading model, and reads a page only when
  that page is near the view, a table in the reading view is pressed, or More › Tables in this PDF is open. Strict on purpose:
  text in columns, contents pages, numbered clauses, forms, addresses and indexes are refused, and so are some real tables of
  two or three rows. Columns that are a guess are said to be. The cells open in a dialog first, then go to the clipboard (text
  and an HTML table) or a CSV file, with formulas made inert. Known limits: names set over several columns go to the first of
  them, and cells closer together than about half a letter's height are read as one. A page of tens of thousands
  of words, such as a drawing, is given up on rather than hold the window.
* **Work with a table on the page** (`labsTableMath`, `src/tablemath/`). The same tables, with either switch on; this one adds figures.
  Rest on a column, or bring the keyboard to it, and its total is pencilled under it in the page; a drag down it, or Shift with the
  arrow keys, adds up only those cells; a press on the figure turns it (average, highest, lowest, how many).
  `figures.ts` reads a cell and adds exactly (whole numbers of the smallest unit, never floats): marks and groups of either kind,
  negatives in brackets, note marks, dashes for nothing. A column whose decimal mark could be either is not offered, a cell that
  cannot be read is left out and counted, two currencies are never added, percentages only averaged. `columns.ts` picks the columns
  and checks the PDF's own total: "adds up" needs the sum, within one in the last place; "the total here is 10.00 more" is said only
  when nothing else could explain it (no subtotals, deductions, rows set under others, unread cells, or a table that may go on from
  the page before). Add to `test/tablemath-columns.test.ts` whenever it speaks wrongly. `Pencil.tsx` draws it, laid out straight and
  turned with the page. **Open in Tables** (`desk.ts`) saves the cells as a new file in `Tables from PDFs/` with Files' actions, after
  the name was shown, and opens it by Tables' view; it is not there without both apps. `store.ts` remembers the file, so the table's
  "In Tables" mark opens the same one again.
* **Blanks in a form** (`labsFormBlanks`, `formFields.ts`, `formReader.ts`, `BlanksPanel.tsx`). More › Blanks in this form reads each
  page's form fields from pdf.js, from the page on screen outward, and lists the empty ones, required first. Read-only, hidden and
  button fields never count; tick boxes and groups of choices count as one each, and an unticked box is a blank only when it is
  required. A field goes by its own alternative text, or else the words beside it. What a field holds is looked at only to tell
  whether it is empty, and is never kept. pdf.js does not say whether a signature is there, so one with something drawn in it is
  listed apart, to check; so is an answer the same as the form's own default, which pdf.js also gives for a field that holds
  nothing. A press lights the field's box (`FieldLight.tsx`), leaving the reading view for the pages. Known limits:
  the Reader fills nothing in, XFA forms are only named as such, and printed lines to write on are not found.
* **See what a reference points to** (`labsReferences`, `references.ts`). `Table 3`, `Section 4.2`, `Appendix B`, `footnote 7`, `[12]`
  and their like, matched to the one caption, heading, note or reference entry that carries the label. Nothing is offered for a
  label that is missing or found twice, or that names another document (`section 12 of the Act`). It has no panel and no More
  row: it shares the card, the marks and the way back of Terms explained, so the two never open two cards. English words only.
  A part headed with a number alone is also a chapter, unless the document reads as a contract; a Chapter 11 case, filing or
  plan is the bankruptcy code's and never points to part 11 (`chapters.ts`).
* **Time left in this chapter** (`labsChapterTime`, `chapterTime.ts`). The reading progress also says what is left of the chapter
  being read, and Contents how long each chapter takes, at the same 230 words a minute. Chapters are the outline the Reader
  already shows: the PDF's bookmarks, or else the headings in its text. The level that calls its items chapters is counted, or the
  first that splits the PDF into fair parts. A chapter starts at its heading where that is found on its page, or else with the
  page. Nothing is added before the first chapter or in the last, where what is left is the PDF's own. Known limit: a chapter
  whose bookmark points nowhere is counted with the one before it.
* **Review notes on the page** (`labsReviewMarks`, `src/reviewMarks/`). With a review open, each passage with a comment is underlined and has
  a numbered marker in the margin, in the pages and in the reading view; a marker opens its comment, a comment shows its mark. No panel
  of its own: it belongs to the review panel. In a team it also has who has looked (`src/looks/`), *Make a task…* under a comment, which puts a
  task on the project's board, and *Resolve*, with how many are still open above them and `.` and `,` to go through those (`src/tasks/`, [docs/design/review-tasks.md](../../docs/design/review-tasks.md)). See
  [docs/design/document-review.md](../../docs/design/document-review.md).
* **See a review through** (`labsReviewWork`, `src/reviewwork/`). The tasks made from a review's comments (`src/tasks/`, which this switch
  brings too) say how they stand: the line under the comment, a tick on its marker, and one segment for each comment at the top of the panel.
  More beside the title opens Schedule's new event form with the open comments in its notes. `seam.tsx` is all that loads with it off. See
  [docs/design/review-tasks.md](../../docs/design/review-tasks.md), "Seen through".
* **Team highlights** (`labsTeamMarks`, `src/team/`). In a team workspace or project, More › **Share highlights with …** shares the
  passages the person keeps in Study, and their notes, with teammates who have the same file. Theirs show on the pages, in the
  reading view and in the Study panel, with replies, and what came since the person last looked is marked New. PDFs only. Loaded only with the switch on and in a team; Study's own tools come with it. See
  [docs/design/reader-team-highlights.md](../../docs/design/reader-team-highlights.md).
* **Fill in and sign** (`labsFillSign`, `src/fill/`). More › **Fill in and sign**, or the one line shown on a PDF with form fields or
  that looks like a form. Real fields are typed in; on a page with only drawn lines, boxes and little squares (`drawn.ts`, `blanks.ts`)
  a press lands on them. The original is never changed: `save.ts` appends to its bytes (field values by pdf.js, page content and
  letters Helvetica lacks by `pdf/write.ts`) and Files keeps the result as a new file beside it (`files.pdf.keep.v1`). Drafts, details
  from earlier forms and a signature the person chose to keep live in `storage.kv`; a draft never holds a signature, card, bank, ID,
  health and password fields are never kept, and no action, tool or context reaches any of it. Scripts in fields are never run.
* **Cover details in a PDF** (`labsCoverPdf`, `src/cover/`). More › **Cover details…** covers names, numbers, addresses or a part of a page
  and saves a copy they are gone from. `glyphs.ts` takes every letter and its place from pdf.js's drawing steps (the same ones the page's
  picture is drawn from), `page.ts` puts words together from where letters stand, `match.ts` and `finders.ts` find names and the usual kinds.
  `make.ts` makes the copy: a page with something covered is a 200 dpi picture with the bars drawn in and an unseen text layer of the words
  that touch no bar and can be seen; another page is written out again (`pdf/copy.ts`) with only what its own program uses, or becomes a picture
  too when anything in it is not understood, when it shares a picture with a covered part, or when a font it shares numbers its letters by use
  (`pdf/fonts.ts`). Nothing else of the file comes along. Before it can be saved, `pdf/check.ts` looks through the finished bytes for every
  covered word (strings, names, every stream, every font's table, older versions), pdf.js opens the copy and reads it, and each bar is checked
  to be one flat colour. If anything is found nothing is saved. The desk is kept in memory only. No action, tool or permission.
  What it cannot do: read words in a picture (it says which pages), or hide how long a covered word was.
* **Read a PDF aloud** (`labsReadAloud`, `src/aloud/`). More › Read aloud starts at the page being read, or at the selection. A bar at
  the foot holds Pause, back and forward one sentence, speed and voice, and Stop.
  * **The words stay on this device.** Only the browser's own `speechSynthesis`, and only a voice with `localService === true`. The list
    is read again before every sentence, the voice is set on the utterance and read back from it, and with none nothing is handed to
    the engine. A local voice that shares its name or `voiceURI` with one that is not is never used, and a list that changes
    while it speaks is checked again (`engine.ts`, `voices.ts`, `speaker.ts`; `test/aloud-speaker.test.ts` holds the rule). Never `model/speak` or
    `voice.speak.v1`, which may be set to a provider. The Reader has the engine's word for what is local, and no other.
  * **What is said** (`passages.ts`) comes from the reading model, a page at a time, in sentences of at most 200 letters. A page with
    no words is passed over and named; when reading is started on one, it says so and stops. A sentence that runs over a page is said in two parts.
  * **Engines are not trusted** (`speaker.ts`): voices that come late, an end that is never reported, an engine that drops the words.
    Pause stops the voice, and Resume says the sentence again, because `pause()` is not dependable.
  * **The page keeps up** (`useKeepUp.ts`) only when the words are out of sight, and never pulls back someone who scrolled away.
  * It goes on while the view is hidden, and ends with the PDF, the switch, a presentation, a review of excerpts or the view.
* **Present from your phone** (`labsPhonePresent`, `src/stage/`). While a PDF is presented, the paired phone has a pad (`mini.phone`): the
  title, page and chapter, Back, Next, Black screen, First page and End, and as notes the person's own Study notes on this page, or the
  next page's heading. The minutes since the start are read when the page changes; nothing ticks. None of it is drawn on the computer,
  except the black itself, which B also turns on; any key or a click brings the page back, and Escape ends. The pad goes with the
  presentation, and while the view is hidden. With no phone paired, only B is new.
* **Turn words into a task, event or card** (`labsPassOn`, `src/passon/`). Words selected in a workspace PDF, on the pages or in the
  reading view, rise to a pill with Task, Event and Card, for whichever of Board, Schedule and Flashcards is here (Study's
  Excerpt joins it). One turns into a slip in the pill's place: a title from the words, the one thing its kind needs, and a
  button that says where it goes and, on a team's board, that everyone there can see it. The page then shows what came of the
  words: a pen loop round them (`pen.ts`; a loose line under each line of a longer passage), and a margin note such as
  "Task · To do" that is asked of Board or Schedule when the PDF opens and when the Reader comes back into sight, never on a
  timer. A note or its words open a card: go to it in its app, or take the mark off the page. More › Made from this PDF goes
  from one to the next. The marks stay on this device, 200 a PDF (`model.ts`), and are found again by their words
  (`passageSeek.ts`); one whose words are gone keeps its note at the top of the page. A day is filled in only when the words
  name one certain date (`facts.ts`). `switch.ts` is all that is loaded with the switch off. View params `{ task: "pass:<id>" }`,
  which Schedule sends from such an event, open the PDF at the words; `openTask` there takes one entry for each kind of id.
* **Learn a PDF's words** (`labsLearnWords`, `src/learn/`). Brings Terms explained with it. More › Terms in this PDF gets one
  button, "Learn these 18 words": the list becomes boxes to tick, each with the card it would make, and Add sends them to one deck
  in Flashcards named after the PDF; a term's card has "Learn it" for that one. Each word then has a dotted line on the pages and
  in the reading view, as long as it is unknown: 100, 66, 30 and 0 percent for new, learning, nearly known (its card came back
  after 6 days or more) and known (14 or more), read from Flashcards' own spacing (`steps.ts`). A line that got shorter since the
  person last looked is rubbed back once it is in sight. The card says the same in words ("Learning, back on Friday"). The deck
  is read when the PDF opens and when the person comes back, never on a timer; until it answers, the lines stand as they were.
  Kept on this device: the deck's id and each term's card id, so a changed card or a renamed deck is still found. A deck of the
  same name that is the person's own, or shared, is left alone and "(2)" is used. A PDF that was renamed or moved finds its deck
  again on the next press of the button, and sends nothing twice. Answers are given in Flashcards only.
* **Where your notes quote this PDF** (`labsEchoes`, `src/echoes/`). When a PDF of the workspace opens, and when the Reader comes
  back into sight, Notes is asked once which notes quote it (`notes.about.v1`, with the path alone; `useQuotes.ts`). Its answer
  stays in memory. The quotes are found again by their words (`passageSeek.ts`), and each has a pencil bracket (`pencil.ts`) in the
  white space left of its lines: the page's margin, or the gutter for a right column. Under 28 px of margin it is a tick on the
  page's edge (`place.ts`). Words that are gone, and a note about a page as a whole, have theirs at the top of the page the note
  names. Resting on a bracket or pressing it opens a slip with what the person wrote beside the quote and *Open the note*; notes on
  the same words share a bracket and the slip turns through them. More › *Quoted in 3 notes* steps through the passages. The slip
  stands outside the document and `reader.selection.v1` never takes its words for the PDF's (`switch.ts` `slipSelected`). Nothing
  shows while presenting. In the reading view the brackets stand before each page's section (`Reflow`'s `beside`), not in it. A
  PDF that was renamed is asked about by its path now, so notes that name the old one are not found.

* **Keep a PDF's dates** (`labsKeepDates`, `src/dates/`). It brings Dates, amounts and duties along (`labs/settings.ts`) and puts a leaf of a
  tear-off calendar beside each date in the list that is one certain day, today or ahead (`Fact.day`; never a month, a stretch of time or
  `03/04/2026`). The leaf is the control: a press draws the pen's ring round its number, and the same ring round the date's words on the
  page (`Pen.bare`, drawn by `passon/`). Under a date that is kept: the person's words for it, taken from its sentence without amounts
  or contacts (`label.ts`) and changed in place, *Also a week before*, and *Done*, which adds the pen's tick.
  * **Where it shows.** On Reader's start screen, one line for the next date of the week ahead that is not done. In Schedule through
    `dates.items` (`reader.dates.list.v1`), once the person picks Reader there; said once, after the first date kept. Schedule gets the
    words, the PDF's title, the day and an id; a press opens `{ task: "date:<id>" }`. *Mark done* there runs `reader.dates.done.v1`.
    Both answer Schedule and the person only, and nothing with the switch off. There are no reminders: the Reader cannot notify.
  * **Kept** on this device, one record a workspace (`model.ts`), 200 dates; when it is full the longest past goes first. A passed date stays in the list.
  * **Make it a task**, under each duty, opens passon's slip by the row and leaves passon's mark. It works with this switch alone:
    `PassOn` is loaded for either, and its pill comes only with its own (`words`).

* **Cut out a figure** (`labsCutOut`, `src/cutout/`). X, or More › Cut out a figure, on the drawn pages. The words step back under a thin
  veil of the page's own paper, and each figure found has a dashed cut line. A press takes it; a drag draws a line of one's own, which
  can be moved, or stretched by its edges, before Cut out. Tab goes from figure to figure, Enter takes one, *Place a frame* and the
  arrow keys (Shift for size) do without a pointer, two fingers move the page, Escape leaves. The piece lands as a slip at the foot of
  the view with its caption, or else `From “Title”, p. 3`. Eight at most, in memory, while the PDF is open.
  * **Finding figures** (`figures.ts`, `look.ts`). From where the words stand: a caption, and the space beside it that holds no running
    text and no other caption, on the side its kind is usually on. The page's picture on screen then draws each guess in to its ink, turns
    down a blank side, and is needed for a space without a caption. Tables also ask `labs/tables.ts`. Captions in English and the
    commonest words of a few other languages. Known limits: a scan without text offers nothing, a figure among short lines may be missed or
    cut with a line of text, and what is not found can always be drawn round.
  * **The picture** (`box.ts`, `picture.ts`). A box is a part of the page as the PDF has it, so zoom and turning leave it on its figure. It is drawn
    again from the PDF at three times the page's size through the shared `RenderQueue`, turned as the person has the page, without the dark or
    sepia look; at most 2,400 px a side and 2 MB, drawn smaller until it fits. PNG. What is typed in Fill in and sign, Study's marks and
    other overlays are not in it.
  * **From the slip** (`sends.ts`). *Notes*: Files keeps the picture first (`files.picture.keep.v1`), and the slip says so, then Notes' own "Save to
    Notes" opens on it with the caption and the PDF's title, path and page; nothing is in a note before Save there. *All 3 to Notes* sends them as
    one note, which cites the first one's page as its source and says each page under its picture. *Copy* puts a PNG on the clipboard. *Save picture*
    keeps it with Files, or downloads it without Files or a folder. Not offered: Canvas, whose "Put on a board" takes words only, and *Send to…*, as no app takes a
    picture through `share.file` today.

### Together

* **Buttons on messages.** Mini hands back only the label that was pressed, and shows several messages at once, so every message with
  a button goes through `toastActions.ts`, which gives each its own label: a press never runs another message's step.
* **Other apps.** What the Labs tools may ask for is one list of exact ids in the manifest. None of them deletes (`test/worker.test.ts`
  checks each against its app): where an app has no other way back, the message opens the thing there. Files is only ever asked to
  make something new: a filled copy (`files.pdf.keep.v1`), and a table's cells and their folder (`files.create.v1`, `files.folder.create.v1`).
  Notes alone is told a PDF's path (`notes.about.v1`), and its answer stays in memory.
* **The margins of a page.** Review markers and Study's dots stand where their passage is. The paper tag looks for a place clear of
  them, and the notes of made things go under all of these (`view/onPage.ts`), the brackets of your notes' quotes among them. A word a
  pen line runs under on a page gets no dotted line of Learn's too. The ribbon of Read to here stands back while a slip or
  the back of a tag is open, and a press beside its silk goes to what is under it. While a form is filled in, the pages are the form's: the tag, the ribbon,
  the notes of made things and the pill wait.
* **Words selected.** One pill: with Turn words into… on, Study's Excerpt is a button in it.

## Read to here (Labs: `labsReadTo`, `src/sitting/`)

A PDF of five pages or more has a ribbon end at the top right. Pulled down (drag it, or press it and use the arrow keys, Page Up
and Page Down; Enter keeps it, Escape leaves it as it was) it runs along a ruler of the reading ahead, two hours of it at most, and
stays at the page to stop at. *More › Read to here…* does the same. Pushed back up to the top, it comes off.

* `seam.tsx` is all that loads with the switch off: the switch, what `App` is given, and `openSitting`, which `openTask` (`passon/switch.ts`) calls for view params
  `{ task: "sit:<id>" }` (Schedule's way back to a planned sitting). `Sitting.tsx` and the rest are fetched with the switch on.
* `model.ts` (pure): the ruler goes by the words of each page, so equal distance is equal reading time; the ribbon catches within
  8 px of a chapter's end. Chapters are the outline's top level, and the levels under it while there are fewer than three. A
  chapter that begins part of the way down a page leaves that page to the one before it.
* `pace.ts` (pure): the person's own words a minute, from how long each page was in front of them before the next one, once 3,000
  words have been read that way. Leafing, breaks and pages of pictures do not count. Kept on this device, sent nowhere. While it
  is on, the time left in the whole PDF goes by the same pace.
* `time.ts`: what Focus and Schedule are asked, and the words for a time. Both are optional, and each is asked on a press, save for
  "when is it now" of a sitting that has a time, asked as its PDF opens and as the Reader comes back into sight.
* `store.ts`: one ribbon a PDF, 40 PDFs a workspace, on this device. A PDF from the computer has one while it is open.
* The stop is reached when the end of its page has been on screen for a good part of that page's reading time, or on turning past
  it. Jumping ahead to look at something is neither. A scan has no words to time, so it has pages and no minutes, Focus or plan.

The ribbon hangs in the 12 px beside a page and in the reading view's margin, clear of a scrollbar that takes room, and waits while
a panel is open beside the page, a review is open, or the PDF is presented or printed.

## Open at a passage

Notes, the Agent and Canvas keep words quoted from a PDF with where they came from ([sources](../../docs/design/sources.md)). They
open the Reader with view params `{ path, page?, quote? }`: the PDF opens at the page and the words are lit, on the drawn page
and in the reading view. `passageSeek.ts` looks on the page named, then the pages beside it, then outward through the rest of
the PDF as its text arrives, and stops when another PDF opens or the person reads on elsewhere. Words that moved are lit where
they are now, and a line names the page. Words that are gone, or a scan with no text, leave the page as it is and say so. The
light goes with the next press on the page, or Escape. A pane that has the PDF open already does the same.

A selection may run from one page to the next: *Save selection to Notes*, *Ask the Agent* and *Copy citation* use the words of
both pages (`selectionPages.ts`). The citation says "pp. 3–4"; the source kept with the words names the first.

## References

*More › References* is there when the PDF has a reference section (`src/refs/`). It is no lab: it adds one row to a menu, and only
for a PDF that has a list.

* **Finding it.** `heading.ts` looks for "References" (or its name in a few other languages) on a line of its own in text the Reader
  has read already. Only then is the rest fetched: `read.ts` lays those pages out as lines again, `entries.ts` cuts them into entries
  (by number, by the hanging line, by the gap, or by what a line says), and `cited.ts` finds the first place each is cited. A section
  whose entries do not look like references gives no list. A book with a list for each chapter has them one after another.
* **Reading an entry.** `parse.ts` takes the authors, title and year only where they are marked off for sure. Otherwise the row shows
  the entry as printed. The web addresses the PDF itself links on an entry count before the printed ones, which a line's end may cut.
* **A press** goes to where the PDF cites the entry first, or to its place in the list when no citation is sure (raised figures are
  not read as citations, nor are two works by one name in one year). The row opens with what applies (`next.ts`): *Open* for a PDF
  the Reader knows (`mini.reader.cite.v1:`, the kept texts of Find in all PDFs, or where on the web a PDF came from), *Get this PDF*
  for an arXiv id, *Open its web page* for a DOI or an address, else *Search the web for it*. Nothing goes to the web before that.
* **Ticking** some gives *Save to Notes*: a note with a to-do box for each, in the citation style chosen.
* With *See what a reference points to* on (Labs), the card over "[12]" has the same next step.

## Find in all PDFs

The start screen has one search field. It lists the PDFs whose name has the words, and the PDFs that have them inside, each with up
to three passages; a passage opens as above: at its page with its words lit. No model is asked and nothing leaves the device.
`src/findall/`:

* **What is found** (`match.ts`). Every word on one page, as the start of a word, or in quotes in that order. Case, accents, line breaks
  and a word cut at a line's end do not matter. Of a page the place where the words stand closest is shown; of a PDF the best three.
* **How** (`run.ts`, `read.ts`). PDFs whose text is kept first, then the others three at a time, through `session.aside`, so opening a
  PDF never waits for a search: it ends the search, which goes on when the start screen is back. A new question ends the one before.
  The line under the list says how many PDFs were looked in, and names the scans, the locked and the damaged ones.
* **What is kept** (`saved.ts`). The words of each page in the Reader's own storage on this device, by workspace, for as long as the file
  has the same size and time; the text of a PDF that is gone goes at the next search. At most 4 million letters of one PDF and 60
  million in all: past that a PDF is still searched, but read again each time. Nothing of a locked PDF is kept but that it is locked.
* **In Mini's launcher** (`launcherFind.ts`, "Find words in your PDFs"): from what is kept only, so it is quick. Each file is asked for
  first, and one that is gone, changed or taken back shows no word. For the person; an agent or another app gets an empty screen.

## Draw on the pages (`src/draw/`)

More › **Draw on the pages**, or `D`, puts a bar at the foot of the pages: a pen whose line follows how hard it is pressed (or how fast a
mouse goes), a highlighter, an eraser, and one button for colour and width. **More for drawing** has the rest: select and move, a typed
note, a line, an arrow, a box, a circle, Redo, the list of marked pages, **Save a marked copy…** and Erase all marks. A tool taken from
there stays in the bar. It is no Lab: every PDF has the row, a scan too, and nothing but `useDraw.tsx` is loaded until it is pressed or
the PDF has marks.

* **Where a mark is.** In points from the left and top of the page as the file means it to be seen, whatever the zoom or the turn on
  screen (`turn.ts`). `marks.ts` has what a mark is, what a press means, moving, and undo; `ink.ts` the pen: points that add nothing are
  dropped, and what is kept is drawn as a curve again. `fill/look.ts` makes the outline of the ink, as for a signature.
* **By hand.** One finger draws and two move the page; once a pen has been used a finger only moves the page. The wheel and the middle
  button move it as always. Shift makes a square, a round circle or a line at an eighth of a turn. A highlighter drawn nearly straight
  is straight.
* **By keyboard.** `P` pen, `H` highlighter, `E` eraser, `V` select, `N` note, `L` line, `A` arrow, `B` box, `C` circle, while drawing. Enter puts a
  note, a shape or a highlight in the middle of what is seen. With Select, Tab goes from mark to mark; the arrow keys move what is picked
  up, with Shift they change its size, Delete takes it off. `Ctrl/⌘ Z` and `Shift+Ctrl/⌘ Z` undo and redo, `Esc` lets go, then ends.
* **What is kept** (`store.ts`): one value in `storage.kv` for each PDF, by its path, written on top of what is there (two windows add up),
  up to 5,000 marks or 900 KB. Past that, and when storage refuses, the bar says so and nothing drawn is lost while the PDF is open.
  For a PDF from the computer they go by its bytes, so they are
  there again under any name; on a review's PDF they last while it is open. A PDF that is renamed takes them along (`home/carryMarks.ts`). No action or
  tool of the agent reads them.
* **The marked copy** (`copy.ts`) is a new file beside the original, by `files.pdf.keep.v1`; the original is never changed. Ink and shapes are
  drawn in the page, the highlighter blended with the words under it, a note as real words. A file whose maker allows no changes says so.
* While presenting, the marks show and the tools do not. Print and Save a copy give the file as it is: save a marked copy to print the
  marks. They are not in the page thumbnails, the reading view or Find.
* Tests: `test/draw-model.test.ts` (places at four turns and four zooms, ink, storage), `test/draw-copy.test.ts` (the copy, read back with
  pdf.js), `test/draw.ui.test.tsx` (the whole Reader).

## Bookmarks

`B` or More › *Bookmark this page* keeps a page of the PDF, and does the same again to let it go. The bookmarks are at the top of
Contents, each with the heading or first words of its page, and the corner says *Bookmarked* on a page that has one. They are kept
on this device for the signed-in person and workspace as page numbers under a fingerprint (`src/bookmarks.ts`): no name, title or
words, and no action or widget lists them. A review has none. They come along when the file is
renamed or moved (`home/`). They are not the PDF's own outline, which stays under them.

## Where a PDF is from, and where it is now

`src/home/` keeps, by workspace and path, the page of the web a PDF was downloaded from (the Browser's `source` on `open.file`), a
fingerprint of the file (its size and a hash of its first and last 64 KiB) and the paths it had before.

* The address shows in Properties, where it can be opened, copied or removed; *Open the web page* is in More only when there is
  one. *Copy citation*, *Save to Notes* and *Ask the Agent* take it along.
* What the Reader keeps is keyed by path. When a file opens with a known fingerprint, nothing kept at its path and nothing at the
  old one, `carry.ts` brings the excerpts, reviews, pin and page over, with Undo, and so do the details a person wrote for its citation (`cite/kept.ts`), and what the Labs tools that are on keep: the marks of what words became, the ribbon, the stamp of the paper tag and the kept dates (`carryMarks.ts`; for a tool that was off, the next time the PDF opens with it on). Two copies are never put together, and nothing
  kept at the new path is replaced.
* Links to the old path (Notes, Canvas, the Agent) open the file where it is now (`session.renamedTo`), and a line says so. A file
  that is at the old path again is the one that opens.
* *Find it*, in All PDFs and where a PDF could not be opened, lists the folder's PDFs with the same file first (`folderPdfs.ts`).
  A PDF last opened before this was added has no fingerprint, so there the person chooses.
* Another document saved under the name of one that was marked (`another.ts`: its own id differs, and its first words do too) is said
  to be one. "Start clean" puts every tool's marks away under a path no file can have (`aside.ts`); they come back by themselves to
  the document they were made on, wherever it is opened, or by "Show your earlier marks" in More. Nothing is put away unasked.
* A file another app names by its full path on this computer opens when it is inside the workspace folder.
## Put a PDF where it belongs (Labs: `labsPaperTag`, `src/paper/`)

A bill, a receipt, a booking or a recipe gets a small paper tag at the top of its first page: what it is, the one or two facts that
matter, and the app it can go to. Pressed, it turns over: each thing that will be sent is one line to look over and change, and the
line with the focus lights the words it was read from. **Add to Bills** (Spending, Belongings, Trips, Cookbook) sends those lines and
stamps the tag; the stamp stays on that PDF and opens the thing in its app. *Not this one* puts the tag away for that file.

* `kinds.ts` with `look.ts` and `names.ts`: the rules, on this device, in English, for PDFs of up to 12 pages (`limits.ts`), of which
  the first four are read. They say nothing unless sure: the paper names itself at its head, several signs stand apart, and each fact
  it needs is found once. A numeric date that can be read two ways is not used, unless another date of the same paper shows its
  order. A flight there and back, two invoices in one file, or a bill with no day to pay by get no tag. `test/paper-nothing.test.ts`
  lists the papers that must get none: add to it whenever a wrong tag is seen.
* `places.ts`: which apps fit, the lines on the back, exactly what is sent, and how an answer and its way back are checked. The test
  runs the real workers of the five apps on it. A payment that may come only once cannot be kept in Bills, so it is offered to Spending,
  on the day the person paid it. Nothing is converted: when the app keeps another currency, the amount is left to the person.
* `hang.ts`, `PageTag.tsx`: the tag hangs beside the page, in the page's empty top corner, or is one slim line at its top edge. It
  is measured against the drawn words and picture, and is not drawn on the pages at all where none of these is free. `TagBack.tsx`
  is its back, `desk.ts` the add and the button on its message (Undo, or Open where the app could only delete), `store.ts` what is remembered (per workspace, by path or by fingerprint, 200 PDFs).

## Study (Labs: `labsStudy`)

Excerpts of a PDF as cards beside its pages: [Study](../../docs/design/reader-study.md). They go to Notes, the Agent and the
clipboard (`study/share.ts`), are listed across every PDF of the workspace (`study/library.ts`), or of the project the person is in, and show in Notes
(`keptExcerpts.ts`).

## Agent and cross-app surface

| action | side effect | what it gives |
| --- | --- | --- |
| `reader.open.v1` `{path, page?}` | none | opens a workspace PDF; title, pages, text length, reading time |
| `reader.info.v1` | none | title, author, page, chapter, mode/view, whether text exists (scans have none) |
| `reader.outline.v1` | none | the PDF's bookmarks, else the inferred headings, with pages |
| `reader.text.v1` `{fromPage, toPage, maxChars}` | none | text in reading order, labelled pages, `nextPage` to continue |
| `reader.search.v1` `{query}` | none | hits with page, block id, snippet |
| `reader.selection.v1` | none | current page text, chapter, the person's selection |
| `reader.cite.v1` `{page, quote?}` | none | `[Title, p. 12] “quote”` + a deep link back |
| `reader.review.comments.v1` `{from?, limit?, open?}` | none | the comments of the review open here (with `labsReviewMarks`): page, passage, words, who, replies, which are open or resolved (`open: true` lists only the open ones), which have a task and whether it is done; teammates' words marked `untrusted` |
| `reader.goto.v1` `{page \| blockId}` | none | scroll the person to what the agent refers to |
| `reader.dates.list.v1` `{from, to}`, `reader.dates.done.v1` `{id, done?}` | none / local | the dates kept from PDFs, for Schedule and the person only; an agent or another app is refused |
| `reader.library.list.v1`, `reader.progress.save.v1`, `reader.forget.v1`, `reader.prefs.*`, `reader.widget.continue.v1` | none / local | recents, resume position, preferences, "Continue reading" widget |

**Reviewing with teammates (Prompt 32, optional, needs `portal.api`).** *More → Share for review…* lists what leaves this
device (this one file under its name, its page text, the project) before sending it as a new review or the next revision. A
review link (`open.review` intent, or view params `{review: {reviewId, revision, page, quote?}}`; never a path) opens that
revision, its bytes checked against the recorded SHA-256, at the passage; when the passage cannot be marked (no text layer,
not on that page) the review panel shows the page's text. Notes stay on the revision they were written on and say where
they are in the latest one. While a review is open, teammates' comments show by themselves and are marked New, *Reading now* says who else has it
open and on what page, and *Follow* keeps you on a person's page until you scroll, turn a page or press `Esc` (`src/live/`; only in
the project the review was shared in). See [docs/design/document-review.md](../../docs/design/document-review.md).

Outgoing, through standard intents (the sender never learns who handles them): **Ask the Agent about this page/selection**
(`ask.agent` with the text attached, and for a workspace PDF where it is from: path, page and the words) , **Take notes beside this** (`src/notebook/`: Notes opens beside the PDF, and words selected on its pages go into that note with "Add to “…”", in More and on Mini's selection card; not for a PDF picked from the computer) and **Save page/selection to Notes** (`share.text`, which opens Notes' Save to Notes sheet with the path and page as the source), **Save PDF to Notes** and **Where you used this PDF** (under More › More…).

## Several PDFs at once

Every workspace PDF you have open is a row in Mini's sidebar, with its title and folder. Each row has a Reader view of its own:

* **Pressing a row** opens that PDF at the page it was left at. It never takes the place of the PDF a view shows.
* **Opening another PDF in the same view** leaves the first one in the list, ready to be opened again.
* **Closing a row** goes back to the start screen, as Close PDF does. With a comment not sent yet, the PDF stays open and Reader says why.
* **The plus** opens a Reader with nothing open, or uses this one when nothing is open in it.

A pinned PDF keeps its pin's row and has no second one. *Back to where you were* in that row's menu never takes
the place of another PDF either: while the view shows one, the pinned PDF opens in a view of its own, on the kept spot. A PDF chosen from the computer and a review have no row, because they have
no place in the workspace to open again. Rows belong to the workspace they were made in.

## Keyboard

`N`/`→`/`]` next page · `P`/`←`/`[` previous · `Home`/`End` · `G` go to page · `R` reading view · `T` next colour mode · `H` Extra contrast ·
`B` bookmark this page · `+`/`-` zoom (pages) or text size (reading view) · `L` line spacing · `S` sidebar · `D` draw on the pages · `Ctrl/⌘ F` find (`Enter`/`Shift+Enter` next/previous) · `Esc` closes the innermost layer, or stops following a teammate.

## Where things moved

The toolbar keeps the everyday controls; the rest moved, and stays reachable by its key and by the shortcuts sheet:

* **View menu → Appearance.** Scroll, Side by side (was `Spreads`), Rotate, and under More options the Hand tool and Show as.
* **HDR → Appearance › More options › Extra contrast** (was `HDR contrast`; `H` still turns it on and off).
* **Zoom percents → Zoom › Other sizes…** The zoom menu opens on Fit width, Fit page and Actual size.
* **Rare More rows → More › More…** Print, Present, saved places, Save PDF to Notes, Where you used this PDF (was
  `Kept about this PDF`), Properties and Keyboard shortcuts.
* **Find options** show once the field has text. **Results** shows once there is a query.
* **Start screen:** the workspace path field and Keyboard shortcuts are under More options.

## Accessibility

Toolbar is `role=toolbar` with labelled, `aria-pressed` buttons and `aria-keyshortcuts`; mode and view pickers are radiogroups;
page changes, match counts and size/mode changes are announced in a polite live region; the reading view is an `<article>` with
real headings, lists, a labelled table region and focusable code blocks; the page view offers a first-tab "Switch to the reading
view" link for screen-reader users; `prefers-reduced-motion`, `prefers-reduced-transparency` and forced-colors are honoured.

## Known limits (deliberate for this version)

* **Big workspace files** are read in 2 MiB slices through `host.fs` `read { path, offset, length }` (a pdf.js range transport,
  `src/ranged.ts`; over the capability channel, so no token in a URL and the same on desktop and a future mobile IPC). Files up to 4 MiB
  are read whole. A host that ignores `offset`/`length` answers with the whole file, which is used as is; a host that also refuses
  files over 10 MB still shows the old "larger than 10 MB" message, and *Open file…* (no limit but memory) is the way around it. Such
  a file has no workspace path, so the Agent reaches it only while it is open. The page it was left at is kept by a fingerprint of
  its bytes (`src/filePlace.ts`), with no name or title, so opening the same file again goes back there.
* **Long books show text early.** The pages around the one you are on are read first and the reading view appears after the first 10
  (`extractionOrder`, `previewModel`); search and the Agent's text actions wait for the whole book, as before.
* **No OCR.** A scanned PDF opens in page view; reflow, search and the agent actions say plainly that there is no text.
* No cMaps or standard-font data are shipped, so a few CJK or non-embedded-font PDFs draw with fallback fonts.
* Figures are not extracted into the reading view (the prototype's second pass); tables are detected only for simple aligned rows.
* Text colour is not read (needs the slow operator-list pass), so accent-coloured headings rely on size, weight and numbering.
* In page view, Find lists matches and jumps to the page; it does not paint highlights on the canvas (the reading view does).
* Running heads that are roman numerals on front matter ("xviii About this book") survive; they only differ page to page.

## Tests

```
pnpm --filter @mini-app/reader test           # unit tests: model on real PDFs (fixtures/), queries, handlers, worker, session, pdf glue, UI
pnpm --filter @mini-app/reader test:browser   # real Chrome + real pdf.js + the real UI, mock shell: render, modes, reflow, find, phone width
node tools/e2e/reader.e2e.mjs                 # the packed package on the dev host: real CSP + sandbox, SDK, worker.js, agent actions
```
