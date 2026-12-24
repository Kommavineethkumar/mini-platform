# Sources: the way back to where words came from

Browser, Reader, Notes, Canvas and the Agent all keep words that started somewhere else. A quote that cannot be opened again
at its passage has to be searched for by hand, so the apps share one shape for the place, `SourceRef` in `sdk/js/src/source.ts`:

| Kind | Fields | Opens |
|---|---|---|
| `page` | `url`, `title?`, `quote?` | the Browser at the page; at the passage when `quote` is given (`{ url, quote }`) |
| `document` | `path` (in the workspace), `page?`, `title?`, `quote?` | the Reader at the page, with the words lit (`{ path, page, quote }`) |
| `file` | `path` (in the workspace), `line?`, `to?` (at most 2,000 lines on), `title?` | Files, at the file: a picture, a table, plain text; the Editor, at the line or lines, lit for a moment, when there are any. An app older than this kind reads it as no source |
| `note` | `id`, `title?` | the note |
| `chat` | `id`, `title?` | the chat |
| `task` | `id`, `title?` | the task on its board |
| `event` | `id`, `day` (`YYYY-MM-DD`, the day it starts on), `title?` | Schedule at the event on that day |
| `board` | `id?` (a copy board of this device), `go?` (the shapes, as a Canvas link names them), `title?` | Canvas, at those shapes |
| `session` | `id`, `title?` | the session in Creative |
| `app` | `id` (its project in Builder), `title?` | the app in Builder |

Every kind but `page` may also say where the thing is: `place`, `{ workspace, project? }`, ids as `mini.context` has them. It is what
lets a chip in one project open a task of another: `sourceView(from, mini.context)` adds `context` when the thing is somewhere else, and
Mini goes there first (it checks that the place is one of the person's). A chat, a file, a PDF and an app belong to the whole workspace, so
they never move the person out of a project. A sender may leave `place` out; whoever keeps the source adds where it was read
(`placedSource`). It is ids about this person's workspaces, so it is never written where other people can read it.

* **Read it with `parseSource`, always.** It is the boundary between apps: only these fields, cut to size, and an address loses
  its user name, password, fragment, and the query fields that can carry a session or a campaign.
* **Open it with `sourceView(from, mini.context)`**, on the person's own press, and name it with `sourceLabel` and `sourceOpenLabel`.
* **A view's own params are a way back too.** An intent may carry `back` (`{ view, params }`, `parseIntentBack`): `sourceOfView(app, params)`
  turns it into a source, with the app the host named as the sender. A view that shows no one thing gives none.
* **A private tab has no source.** The Browser refuses before it reads the tab (cross-app-flow.md).
* **A file's path is about this computer**, a PDF's, a picture's and a file of code's alike. It never goes onto a board, a session or a page
  other people can see. A page's address may.
* **A quote is a hint, not a promise.** The page may have changed. The app that opens it looks for the words, and when they
  are not there it says so and shows the page anyway.

## In Notes

A note keeps a source as readable Markdown and nothing else, so its text is all there is to read back
(`apps/notes/src/sources/parse.ts`, pure). A source is one of these lines, with the quotes right above it as its words:

* `> — Source: [Title](https://…) · via Browser`, for a page;
* `> — Source: Title · papers/a.pdf, page 3 · via Reader`, for a PDF of the workspace. A PDF name with no page, folder or title
  beside it is the title of a file picked from the computer, which has no path, so it is not a source. A PDF that came from the web
  has its address before the file, `> — Source: Title · https://… · papers/a.pdf, page 3 · via Reader`: still one source, the file,
  and "Kept about this" for that page finds the note too;
* `> — Source: march.pdf · Bills/march.pdf, page 2 · via Files`, for any file of the workspace: a PDF opens in the Reader, another file
  in Files. The agent writes these when it sums up a folder ([folder-facts.md](folder-facts.md));
* `> — Source: priceOf · src/prices.ts, lines 12–18 · via Editor`, for lines of a file; one line is `, line 12`. The path has a folder
  or an ending, or the line says `via Editor`, so "The Waste Land, lines 12–18" stays what it is;
* `> [Title · site](https://…)` as the last line of a quote, after an empty quoted line (a quote taken from the pane beside it);
* `> — Source: Title, by Author · page 12, location 170-172 · via Kindle`, for a book (`sources/books.ts`). Nothing here opens it, so
  it has no chip and is no `SourceRef`. Its quotes still show in Your sources under the book, opening the note, and the book is in "Sources
  in this note", the source list and the references. An author after ", by", or a page or location in a part of its own, is what makes it one;
* `## Title` with the page's address under it, for the highlights the Browser gathers from several pages. Highlights carry their
  colour mark, which is taken off the words that are looked for.

A line that names no place (`Source: Voice`, a chat, a page number without a file) stays plain text. What a person gets:

* **In the preview** the source line has one chip, "Open github.com" or "Open in Reader · p. 3". Quotes that share one source line
  each have a small button that opens it at their own words. A note in Trash and an earlier version have neither.
* **In the write view** the same button shows by the quote while the caret is in it or on its source line; Alt+F10 goes to it and
  Escape puts it away. Cmd- or Ctrl-click on the source line opens it too.
* **Sources in this note**, in More from two sources on and for one web page, lists each page and PDF once with its quotes. It can add a "Sources" list at
  the end of the note, and update it there: lines Notes did not write are kept. The list and "Copy sources" name a PDF by its
  file, never by its folders.
* **Open them all** (`apps/notes/src/sources/openAll.ts`), at the top of that panel, says what there is first ("Open 7 pages and 2 PDFs").
  The pages open in the background, asleep, as one tab group named after the note (`browser.tabs.sources.v1`); a page an ordinary tab shows
  already gets no second one, and the same press later goes on in the same group. One PDF opens with them, at its first quote; several
  wait behind "Open PDF 1 of 2", since Reader shows one at a time. Above twelve sources the person picks.
* **Keep copies** (`apps/notes/src/sources/useCopies.ts`) saves the words of the quoted pages, so that a quote can be checked when its page
  has changed or gone. The copies are saved pages of **Articles**: that is where a page is kept to be read again without its site, with a
  list, a size and "Remove", and where the Browser's Read later puts its own copies, so a page is never kept twice. (Read later itself is
  a list to work through, and its saved words need a tab that shows the page.) Each page says "Copy kept 3 March" or "No copy", or why there
  is none. Only a press keeps or replaces one. An older copy stays as it is; when a quote is not in it, "Keep a newer copy" is offered. A page
  that needs a sign-in is kept from the Browser, with Read later, as the person sees it. Copies are the person's own, on this
  device, also for a note others can open, and the panel says so there. Under Saved they read "Kept for a note" and are no unread pages for a recipe.
* **Check the quotes** reads the pages again and looks for the words (`apps/articles/src/core/copies.ts`): letters and figures count, marks and
  spaces do not. Where a quote is not there, or the page cannot be read, it looks in the copy and says so. Notes is told which quotes were
  found and where, never the text of the page. It is not asked of PDFs: those are the person's own files. A PDF quoted by its web address has
  "Get the PDF", which asks Reader to save it.
* **Your sources** (`apps/notes/src/gather/`), "Add from your sources…" in More, "Quote from a source" in the `/` menu, or
  Ctrl- or Cmd-Shift-9, lists beside the text what the person kept: the rows of every `kept.items` app, a page's highlights one
  by one, and the quotes already in other notes. A press writes the quote and its source line at the caret, as a block of its
  own; Shift+Enter opens the place instead, in the app that keeps it (a saved article opens in Articles, at the highlight). What
  goes with the note comes first: the pages and PDFs it cites, then rows that share unusual words with it. Then the rest, newest
  first. What came from one page or PDF stands together under its name (`gather/groups.ts`), a PDF by its pages, and a bookmark or
  saved copy of a page is not drawn again beside its highlights. The boxes there tick several, or all of one page, and "Add to note"
  writes them in one edit over the one source line (a PDF has one line for each page). The kinds to choose between show only when
  there is more than one. Notes asks the apps only while the list is open and stores nothing of what they answer but the rows
  that were added. Words an app cut short are asked for in full with `<ns>.kept.item.v1`, which the Browser, the Reader,
  Articles and the Agent answer; without it, or past its 4000 characters, the quote ends in "…".
  **A search looks inside** what is kept: whole highlights and excerpts, the person's own notes on them, and the saved copies of
  Read later and Articles. The apps look, and answer the line where the words stand (`match`); the row shows that line with the
  words marked, and "Your note:" before the person's own. The Browser reads saved copies for about a second for each search, the
  newest first, so with hundreds of long ones an old one can be missed.
  In a note other people can open, a PDF is named by its title and page, never its path, and what an app keeps for the person
  alone with no page or PDF behind it (Agent memory) is not offered. The same quote can start a note, or go into one the person
  picks, from a row opened in the sources list.
* **Find support for this** (`apps/notes/src/support/`), in More while words are chosen or the caret is in a sentence, beside
  Reword in the bar at chosen words, or Ctrl- or Cmd-Shift-6, lists passages the person already has that say something close to that
  sentence, the closest first: from their PDFs, the pages they highlighted, Read later and saved articles, and their other notes. The
  panel does not say that a passage backs the sentence; the person judges. A press opens the passage at its place. "Add under the
  sentence" writes the quote and its source line right after the paragraph, under what was added there before, with Undo; another note
  is named by a link to it. The sentence is followed while the note is written on.
  **No model.** `@mini/sdk/passages` takes the words of the sentence that say something (small words go by its language, numbers and
  names weigh more) and finds them in their other everyday forms. A passage counts by how much of the sentence it says, and how close
  together; it needs two of the words and about a third of their weight. The words stand in the panel's search field, to change.
  **From what is kept.** The Reader answers from the text "Find in all PDFs" kept (`reader.passages.find.v1`, a part every half
  second) and says how many PDFs that is; it opens no file. The `kept.items` apps are asked for two of the words at a time, since they
  find a thing only when every word is in it, so a passage without two of the four weightiest words is missed there. An app that is
  slow or refuses is named. In a note other people can open, a PDF is named by its title and page, and what an app keeps for the
  person alone is never listed.
* **Ask about these**, in Sources in this note and under ticked rows of Your sources, opens the Agent beside the note with exactly those
  sources attached and the question left to the person. "Put in the note" under the answer brings it back as text with a source line for
  each place, where the person was writing (`apps/notes/src/askset/`; cross-app-flow.md, "Ask about these sources").
* **A quote added to a note** whose last quote is from the same place (the same citation to the letter) joins it above that one
  line, so the citation stays the last line, where Stream reads it (`apps/notes/src/capture/add.ts`).
* **On the PDF itself** (Labs, the Reader's `labsEchoes`): the Reader asks Notes which notes quote the open PDF and marks those
  passages in its margin. `apps/notes/src/about/echoes.ts` reads the same source lines back and answers the Reader alone
  ([cross-app-flow.md](cross-app-flow.md), "What the Reader sends out").

## The note beside what you read

"Take notes beside this" (under More… in the page's menus and in the Reader's More menu; "Take notes beside this page" or "this PDF" in
the command bar) opens Notes beside the page or PDF, view `beside`. Words selected there then go into that note with one press, "Add to
“Harbour notes”": in the right-click menu on a page and in Reader mode, on Mini's selection card and in More for a PDF. No sheet
opens. A toast says which note they went to, with Undo add and Open note.

* **Which note.** With no note that quotes the place yet, one named after it is made at once. When some do, they are offered first,
  then a new note, then any other. "Change note" chooses again and "Stop" forgets the choice; a note that was made for it and is
  still empty goes to Trash. The choice is one record for each page or PDF in Notes' own storage on this device
  (`beside:notes`, `apps/notes/src/beside/model.ts`), so it is there after a restart, also with the pane closed.
* **Notes does the writing**, with the rules of "Save to Notes" (`capture/add.ts`): the same quote and source line, and a quote from
  the same place joins the one before it over one source line. The same words from the same place are added once. Undo takes out
  exactly what was put in, also when the note went on, and leaves words that were changed.
* **The apps only hand over** (`@mini/sdk/readingNote`). They ask Notes which places have a note, and ask for one by its key only when it
  is among them, so Notes does not hear of the other pages someone selects words in. `notes.beside.find.v1`, `.add.v1` and
  `.undo.v1` answer the person, the Browser (pages) and the Reader (PDFs); an agent's run and any other app hear that nothing is chosen.
* **A team's note** lives in the team's room, which only a view of Notes can write. The worker answers `view`, and the words are added by
  the pane beside, which opens for it. The strip and the choice say "Shared with everyone in …", the row says "(shared)", and a
  PDF is named by its title and page, never its path. Someone who may only view the notes is offered nothing.
* A note marked so that other apps only read it is left alone, and the toast says so. A private tab and a PDF picked from the
  computer are never offered.

## A reading table

Labs, Notes' `labsReadingTable`, off. Comparing several papers or pages in one note: a row for each, a column for each question, and in
each cell a short answer with the number of the passage it rests on (`apps/notes/src/readtable/`; the text it writes is at the top of
`model.ts`).

* **Why a note, and not a file in Tables.** A cell needs a way back to its passage. A note has that already as readable text, while a CSV
  cell holds only words. So the passages stand under the table, under "Passages", as numbered quotes over the same source lines as
  everywhere else, and Sources in this note, References and "Where you used this" read them with nothing added. A row with no
  passage yet is only in the table, so those lists do not name it. "Save as CSV" takes the answers to a spreadsheet.
* **Starting one:** "Compare in a table" on the Reader's start screen (the person ticks the PDFs), under ticked excerpts in Study, in a
  Browser collection's More, and in Sources in this note. Rows get title, authors and year from what the Reader knows of a PDF
  (`reader.cite.details.v1`). One it never opened starts with its file's name, and gets the rest with its first answer. The same step adds rows
  to a table that is there.
* **Filling it in:** words selected in a PDF or on a page that has a row offer "Add to “Reading table”". The table opens beside, the
  words can be shortened, and the column pressed is where they go, with Undo. The words themselves stay whole under the table. With a
  note chosen by "Take notes beside this" as well, Mini's card names that note, and the More menu has both.
* **In Preview** an empty cell says "Empty" and opens its paper, a number opens its passage, and the count of filled cells stands under the
  table. In Write it is plain Markdown.
* **Which places have a row** is kept in Notes' storage on this device (`readtable:notes`), written again from the note each time the
  table is on screen, and checked against the note before a table is named. `notes.beside.find.v1` answers it as `tables` and `table`,
  only while the switch is on and to the same callers as before. `tables` being there is how the other apps know that tables can be made.
* **In a note other people read** a PDF's row ends in "PDF", never its path. Which PDF it is stays on the device that made the row, so
  only there does the row open it, and only there is it offered for its words. A page's row works for everyone.

## Where you used it

"Where you used this page" (the page's menus in the Browser) and "Where you used this PDF" (More in the Reader) open Notes' panel
beside it. The panel lists, each with a name, a short excerpt and a press that opens it exactly there:

* the notes that quote or cite it, Notes' own and the team's;
* the boards with a shape or link card from it, opening at those shapes with them selected (`apps/canvas/src/usedIn.ts`);
* the chats with an answer that rests on it, opening at that answer (`apps/agent/src/core/usedIn.ts`, view param `answer`). Resting on
  it means what the answer shows under Sources as read or attached, not a page that was only found or linked.

When more than notes used it the panel is called "Used in 6 places"; otherwise it keeps the name "Kept about this". What is only kept
beside the page (bookmarks, highlights, memory, notes from the same site) follows and is not counted.

* **One contract.** Canvas and the Agent answer `kept.items`, asked with the place as a `sourceKey` (`source`, `developer/kept-items.md`
  part 4). They answer only Notes' own call for the person, never an agent's run or another app.
* **Only here.** The board of this workspace or project, the person's own boards, their chats' boards, and this workspace's chats. A
  team's board is read from this device's copy of it, and not at all once the person was taken off it. A PDF on a shared board is
  known only by what this device kept beside the board.
* **Quick first.** Everything is answered from storage, five rows an app, with limits on how much is read. Rows show as each app
  answers. An app that is slow, off, or held by a rule, or that looked at the newest things only, is named in one line under the list.
* **Never for a private tab.** The Browser refuses before it reads the tab, and nothing is asked until the person opens the panel.

## Citations

`sdk/js/src/cite.ts` (`@mini/sdk`, or `@mini/sdk/cite` for a worker) turns a source and what is known of the work (title, authors,
year, publisher or site, DOI, arXiv id, address, page, day seen) into APA (7), MLA (9), Chicago (author and date) or BibTeX. It is
pure, and `parseCiteDetails` is its boundary.

* **Nothing is made up.** With no author the title comes first; with no year APA and Chicago say "n.d." and MLA leaves it out. A
  name that may be an organisation's is written whole. BibTeX entries are `@misc`, because the kind of work is not known. Titles
  keep the capitals they have.
* **Reader finds the details in the PDF** (`apps/reader/src/cite/find.ts`), with no look-up: authors from the metadata only (never
  the file name, the text or a computer's user name), the DOI from the metadata or the one DOI the first page is about, the arXiv
  stamp, and a year that is printed. The year the file was made counts only when the page has it too; otherwise the form names it
  as a hint. *Properties* shows the citation, the style and "Edit details"; *Copy citation* there and in More uses the same. What a
  person wrote stands for the whole until "Use what the PDF says". Between the two stands what a file of references the person brought in
  says of the PDF (`given`, [bring-and-keep.md](bring-and-keep.md), "What a person read"), part by part over what was found.
* **Kept** by workspace and path in the Reader's storage (`mini.reader.cite.v1:`): what was found, and the person's own beside it.
  A renamed PDF takes the person's own along, and its old path leads to the new one.
* **The papers a PDF points to** (`apps/reader/src/refs/`): *More › References* lists the entries of the PDF's own reference
  section. `parse.ts` reads the authors, title, year and ids of an entry only where its style marks them off; otherwise the entry is
  shown, and saved, as printed. An entry is one of the person's PDFs by DOI or arXiv id, or else by its whole title, and the list
  says which. *Save to Notes* writes the ticked ones in the same style as *Copy citation*, each with a to-do box.
* **References** in Notes, the other side of "Sources in this note" (`apps/notes/src/sources/references.ts`), writes "References" at
  the end of the note: one line for each work, in order of author. It asks the Reader for the note's PDFs
  (`reader.cite.details.v1`) while it is open and makes do with the source line when there is no answer. An update writes only
  lines Notes wrote (known by a mark kept on this device, or because Notes would write the same line now). A line the person
  corrected stays and stands for its source, and so does anything else in the section. BibTeX is copied, not written in a note.
### Code

Lines saved from the Editor (Labs there, `labsCodeNotes`: `apps/editor/src/codenotes/`) are one quote, a block of code and its source
line, and nothing else (`apps/notes/src/code/block.ts`):

```
> ```ts
> export function priceOf(stall: Stall): number {
> }
> ```
>
> — Source: priceOf · src/prices.ts, lines 12–13 · via Editor
```

* The fence is longer than any run of backquotes in the code. Whole lines are kept with their indent, without the space at their
  ends. Nothing in the code counts as a tag, a link or a to-do of the note. One written by hand in this form is the same thing; with
  anything else in the quote it is an ordinary quote.
* **In the preview it is a card**, beside its file. When the preview shows, and each time the person comes back, Notes asks the Editor
  about at most 20 pieces in one go (`editor.code.look.v1`), and keeps no answer. While the note stands beside a pane that has the
  keyboard it asks again every 4 seconds, slowing to 30 while nothing changes, so "Up to date" does not outlive the code. The card says "Up to date" (with the
  lines as they are now, when the code moved), "Changed since you kept it", "No longer in the file" or "The file is gone". It says
  nothing until there is an answer, without one, and in a team's note of a file that is not on this computer.
* **"Changed since you kept it"** unfolds the changes in the code's place. "Take the new version" writes the block and its line numbers,
  every other word of the note stays, and one Undo takes it back. A version of more than 400 lines is not taken: the answer holds only
  its start.
* **The Editor finds the lines** (`apps/editor/src/codenotes/find.ts`) where they were, then as they are elsewhere in the file, then as
  the stretch that still holds the most of them near the old place or in the part of the same name. With too little left it says they
  are gone. It answers the person and Mini's own apps, never an agent run or a guest, and a file that may hold passwords is as if it
  were not there. It looks at the file as it is saved: edits not saved yet are not seen.

* **"Why is this line here?"** in the Editor (Labs there, `labsLineStory`) names the notes that keep the line. `notes.about.v1` asked with
  `code: true` says which lines of the file each note names (`apps/notes/src/about/codeLines.ts`): the code it keeps, and places written
  as `src/prices.ts:12` or `src/prices.ts, line 12`. The Editor then finds the code where it is now, as above.

## When a note leaves Notes

A source line is for reading in Notes. When a note with sources is printed or saved as PDF, exported (Markdown, web page, Word) or
copied (with formatting, as Markdown), one small window first asks how its **Sources** are written and shows the page as it will be
(`apps/notes/src/leave/`). "Publish to your organisation…" asks the same in its own dialog. A note without sources leaves at once.

* **As footnotes**, the first choice: a raised number after each quote, and one numbered note for each work, with its pages. **In the
  text**: "(Lee, 2020, p. 3)" after the quote, or the title when no author is known, and a reference list. **As they are**: the source
  lines stay. The choice is kept on this device (`sourcesOut`); the citation style is the one of References, and the Reader is asked
  for a PDF's details in the same way.
* **Nothing says where a PDF is on this computer**, whichever choice: its title, its page and its web address are all that leaves.
* **`turn.ts` does the turning**, pure: the note's Markdown and the details in, a neutral structure out (the text with a place for each
  mark, the notes, the list). `render.ts` writes it as Markdown (`[^1]`), HTML, plain words (`[1]`) and a Portal page (raised figures);
  `word.ts` as a Word document with Word's own footnotes, packed by the slides' ZIP writer.
* **What the person wrote counts.** The note's own `[^1]` notes are numbered with the sources. A "Sources" or "References" list that
  Notes wrote is not repeated, a reference the person corrected is used as they wrote it, and one for another work stays. A source line
  written by hand ("> — Source: My grandmother's diary, page 4") is a note in those words. A line that names only an app stays.
* The note itself never changes. "Export all notes" and the action `notes.export.v1` give the text exactly as it is, so it can come
  back: a PDF's path is in those. Several picked notes are exported with their source lines as they are, without paths, and so are slides.

## Where each app keeps one

* **Articles** (`apps/articles/src/core/keptHighlights.ts`): the address of the article a highlight is in, kept as long as the
  highlight. Its view opens at one with `{ article, highlight }`, the ids Articles gave them: in the saved copy, else in the post
  while its site keeps it, else the page in the Browser, and it says so.
* **Reader** (`apps/reader/src/home/`): the page of the web a PDF was downloaded from, as `open.file` names it, by workspace and
  path (`mini.reader.home.v1:<workspace>`, at most 400 PDFs). With it, a fingerprint of the file and the paths it had before: a
  source that names the old path of a renamed PDF opens it where it is now, and says so. Notes and Canvas keep the path they have.
* **Canvas** (`apps/canvas/src/shapeSource.ts`): the optional field `source` on a shape. On a board other people can open only a page
  is written there; every other kind is taken off each edit before it is written and kept on this device, by board and shape
  (`mini.canvas.sources.v1`, the newest 500). Reading follows the same rule, so a path another build wrote on a shared board is never
  offered. A shape whose source does not read stands without one.
* **Code on a canvas** (`apps/canvas/src/codemap/`, Labs in the Editor): a card of a file or of some lines is a rectangle with the optional
  field `code` (`{ as, main?, now? }`) and an ordinary `source` of kind `code`, held by the rule above. Its words are the shape's text, so
  a build that does not know the field shows them plainly. A card of lines says "Changed since", "No longer in the file" or "The file is
  gone" as the Editor answers `editor.code.look.v1`; the answer is never written on the board.
* **Creative** (`apps/creative/src/cardSource.ts`): the optional field `source` on a card, `{ app, title?, ref?, back? }`: the sending
  app, a `SourceRef` when the place is one, else the view params that open it there (`parseIntentBack`). In a session other people can
  open only two are written on the card: a `page`, and a task of the team's Board, exactly
  `{ app: "dev.mini.teamboard", back: { view: "main", params: { task } } }`. Every other is kept on this device, by workspace, person and
  card (`mini.creative.sources.v1`, the newest 500). Reading follows the same rule. A card whose source does not read stands without one.
* **Stickies** put on a board from the Browser, the Reader, Notes and the Agent each carry the place they came from
  (cross-app-flow.md, "Put on a board from research apps").
* **Flashcards** (`apps/flashcards/src/source.ts`): the optional field `source` on a card, a `SourceRef` with the words the card rests on,
  and `made`, the two sides as they came from there, which tell a card the person changed from one they did not. Making cards from the same
  place again (`sourceKey`) updates them. A card never takes its source into a deck that teammates share.
