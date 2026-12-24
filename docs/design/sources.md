# Sources: the way back to where words came from

Browser, Reader, Notes, Canvas and the Agent all keep words that started somewhere else. A quote that cannot be opened again
at its passage has to be searched for by hand, so the apps share one shape for the place, `SourceRef` in `sdk/js/src/source.ts`:

| Kind | Fields | Opens |
|---|---|---|
| `page` | `url`, `title?`, `quote?` | the Browser at the page; at the passage when `quote` is given (`{ url, quote }`) |
| `document` | `path` (in the workspace), `page?`, `title?`, `quote?` | the Reader at the page, with the words lit (`{ path, page, quote }`) |
| `note` | `id`, `title?` | the note |
| `chat` | `id`, `title?` | the chat |

* **Read it with `parseSource`, always.** It is the boundary between apps: only these fields, cut to size, and an address loses
  its user name, password, fragment, and the query fields that can carry a session or a campaign.
* **Open it with `sourceView`**, on the person's own press, and name it with `sourceLabel` and `sourceOpenLabel`.
* **A private tab has no source.** The Browser refuses before it reads the tab (cross-app-flow.md).
* **A PDF's path is about this computer.** It never goes onto a board, a session or a page other people can see. A page's
  address may.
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
* `> [Title · site](https://…)` as the last line of a quote, after an empty quoted line (a quote taken from the pane beside it);
* `## Title` with the page's address under it, for the highlights the Browser gathers from several pages. Highlights carry their
  colour mark, which is taken off the words that are looked for.

A line that names no place (`Source: Voice`, a chat, a page number without a file) stays plain text. What a person gets:

* **In the preview** the source line has one chip, "Open github.com" or "Open in Reader · p. 3". Quotes that share one source line
  each have a small button that opens it at their own words. A note in Trash and an earlier version have neither.
* **In the write view** the same button shows by the quote while the caret is in it or on its source line; Alt+F10 goes to it and
  Escape puts it away. Cmd- or Ctrl-click on the source line opens it too.
* **Sources in this note**, in More from two sources on, lists each page and PDF once with its quotes. It can add a "Sources" list at
  the end of the note, and update it there: lines Notes did not write are kept. The list and "Copy sources" name a PDF by its
  file, never by its folders.
* **Your sources** (`apps/notes/src/gather/`), "Add from your sources…" in More, "Quote from a source" in the `/` menu, or
  Ctrl- or Cmd-Shift-9, lists beside the text what the person kept: the rows of every `kept.items` app, a page's highlights one
  by one, and the quotes already in other notes. A press writes the quote and its source line at the caret, as a block of its
  own; Shift+Enter opens the place instead. What goes with the note comes first: the pages and PDFs it cites, then rows that
  share unusual words with it. Notes asks the apps only while the list is open and stores nothing of what they answer but the
  row that was pressed. Words an app cut short are asked for in full with `<ns>.kept.item.v1`; without it the quote ends in "…".
  In a note other people can open, a PDF is named by its title and page, never its path, and what an app keeps for the person
  alone with no page or PDF behind it (Agent memory) is not offered. The same quote can start a note, or go into one the person
  picks, from a row opened in the sources list.
* **A quote added to a note** whose last quote is from the same place (the same citation to the letter) joins it above that one
  line, so the citation stays the last line, where Stream reads it (`apps/notes/src/capture/add.ts`).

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
  person wrote stands for the whole until "Use what the PDF says".
* **Kept** by workspace and path in the Reader's storage (`mini.reader.cite.v1:`): what was found, and the person's own beside it.
  A renamed PDF takes the person's own along, and its old path leads to the new one.
* **References** in Notes, the other side of "Sources in this note" (`apps/notes/src/sources/references.ts`), writes "References" at
  the end of the note: one line for each work, in order of author. It asks the Reader for the note's PDFs
  (`reader.cite.details.v1`) while it is open and makes do with the source line when there is no answer. An update writes only
  lines Notes wrote (known by a mark kept on this device, or because Notes would write the same line now). A line the person
  corrected stays and stands for its source, and so does anything else in the section. BibTeX is copied, not written in a note.

## Where each app keeps one

* **Reader** (`apps/reader/src/home/`): the page of the web a PDF was downloaded from, as `open.file` names it, by workspace and
  path (`mini.reader.home.v1:<workspace>`, at most 400 PDFs). With it, a fingerprint of the file and the paths it had before: a
  source that names the old path of a renamed PDF opens it where it is now, and says so. Notes and Canvas keep the path they have.
* **Canvas** (`apps/canvas/src/shapeSource.ts`): the optional field `source` on a shape. On a board other people can open only a page
  is written there; every other kind is taken off each edit before it is written and kept on this device, by board and shape
  (`mini.canvas.sources.v1`, the newest 500). Reading follows the same rule, so a path another build wrote on a shared board is never
  offered. A shape whose source does not read stands without one.
* **Stickies** put on a board from the Browser, the Reader, Notes and the Agent each carry the place they came from
  (cross-app-flow.md, "Put on a board from research apps").
