# Where a file is used

Labs, off by default: Files' `labsUsedIn` (lab `fileused`). A file does not know who points at it. A picture sits in a note, a
folder is what a routine runs on, and renaming either breaks something somewhere else, silently. With the switch on, Files shows
what points at the open file, and the links follow when the person moves it.

## What a person meets

* **Index tabs on the sheet.** One tab for each app that points at the open file, at the foot of the preview: the app's icon, its
  name and a count. The strip is the desk and a tab is the sheet's own paper, joined to the page, like the paper tabs people stick
  on a document. They arrive fanned and close up against the page (the idea is from vibrant.design's Document Merge Interaction,
  where two sheets fan into one). They sit under the page so that nothing on it moves when they come. No tab when nothing points
  here: no empty state, no spinner. Five tabs, then "More".
* **The slip.** Pressing a tab draws up a short list: the title, and the line that names the file or "Shown as a picture". A press on
  a row opens that place in its app. Escape puts it away and leaves the keyboard on its tab.
* **One more sentence.** The line that says a rename, move or tidy is done ends with "2 notes still point to it." Undo takes the
  links back and says so. After Trash it says what is left without its file. It waits at most 1.5 s for that sentence and never adds
  a dialog.
* **Files somebody else moved.** One line under the list: "An agent or another app moved a file. 2 notes still name the old place."
  with **Update links**, or a cross to leave them.

## Who may cause what

| Who renames the file | What happens to the links |
| --- | --- |
| The person, in Files (one, many, a tidy, a drag, an Undo) | They follow at once. Files' view tells the apps |
| The person, from Mini's bar | They follow the next time Files is open |
| An agent, a recipe, another app | Nothing until the person presses Update links in Files |

Files' worker never calls another app: it may be running for an agent, and an agent that may rename a file may not change the
person's notes, nor learn which of them name it. It writes the move down (`files:moved-elsewhere`, paths only, the newest 100, for
30 days, on this device, only with the switch on) and the view goes on from there (`apps/files/src/usedin/later.ts`). Such a move
is followed only while the file is still where it went and nothing has its old name; a note may mean the new file by then.

`<ns>.file.used.v1` and `<ns>.file.moved.v1` ([INTEGRATION](../INTEGRATION.md#fileuses-what-points-at-a-file)) answer only the Files app with no agent run behind it, by
the actor the host vouches for. Anyone else gets an empty answer from the first and a refusal from the second.

## What counts as pointing at a file

**Notes** (`apps/notes/src/fileuses/refs.ts`): a picture, a link, a source line, and the path itself as a word of its own or in a code
span. Not what is in a code block, on the web, or part of a longer path. Two rules keep a person's words their own:

* A name without a folder ("README.md", "Node.js") in running words is listed but never rewritten. It may be just a word.
* When a folder moves, a path in running words follows only when it ends like a file, so "client/server" stays when `client` is
  renamed.

Only the path changes; the rest of an address keeps the letters it was written with. A note is saved by `notes.update.v1`, so an
earlier version is kept and a note saved meanwhile is read again, never written over. A note open in Notes makes the same change in its own text
(`useMovedFiles.ts`), so what is typed and not saved yet stays and the next save does not bring the old path back.

**Shared notes are left alone.** A team's notes live in the team's room, which no worker reads. They are neither listed nor changed,
so a path of the person's workspace cannot reach a team this way. Notes in Trash are left as they are too.

**Recipes** (`apps/recipes/src/fileUses.ts`): routines whose saved answers to a file or folder question name it, and the ones that wait for a file
to arrive in it: Mini is told to watch the folder where it is now. Words that only look like a path stay. The time it runs at is not
touched.

**Canvas** is not among them. What it keeps of a file is spread over a board's own document, which only an open board can
change, and two lists on the device that an open board also writes, and it has no way yet to open a board at a shape from outside.

## Limits

50 paths a question, 200 moves a call, 100 rows an answer. Each app has 2.5 s to say what it knows and 30 s to follow a move; one that
is slow, fails or says nonsense shows nothing. A call sent twice changes nothing the second time: moves that touch each other go in
separate calls (`fileMoveBatches`).

## Checked by

`sdk/js/test/fileUses.test.ts`, `apps/notes/test/fileuses.test.ts` and `fileuses.ui.test.tsx` (typing while a file moves),
`apps/recipes/test/file-uses.test.ts`, `apps/files/test/usedin.test.ts` and `usedin.ui.test.tsx` (the three real workers together), and
`tools/e2e/file-uses.e2e.mjs` (the real host, no browser).
