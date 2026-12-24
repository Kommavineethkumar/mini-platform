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
* **A quote added to a note** whose last quote is from the same place (the same citation to the letter) joins it above that one
  line, so the citation stays the last line, where Stream reads it (`apps/notes/src/capture/add.ts`).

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
* **Stickies** put on a board from the Browser, the Reader, Notes and the Agent each carry the place they came from
  (cross-app-flow.md, "Put on a board from research apps").
