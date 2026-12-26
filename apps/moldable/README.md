# Moldable

A lightweight take on [Glamorous Toolkit](https://gtoolkit.com) for Mini: make a system explainable by building small
contextual tools. Everything is an **object**; every object has **views** (tabs); when no view answers your question, **write a
small one** in a script. It is saved as a tool and appears wherever it fits.

Design and accessibility spec: [DESIGN.md](DESIGN.md). Agent skill: `static/skills/moldable/SKILL.md`.

## Parity with Glamorous Toolkit

| Glamorous Toolkit | Moldable | Status |
| --- | --- | --- |
| Inspector with custom views (`gtView`), Miller columns | Inspector dock, panes, pin, `defineView({title, when, build, priority})`, views are data (`text code list table tree graph bars treemap`) | Done |
| Playground (bindings, do-it / print-it / inspect-it) | Play: persistent variables, Run, Run and inspect; Run and print and Clear result in the toolbar's More (Mod+P prints), step budget, Stop | Done |
| Lepiter notebooks (pages, snippets, links, backlinks) | Notebook: text, script and example snippets, `[[links]]`, backlinks, search, markdown import/export | Done (one database, no embedded Wardley maps or slides) |
| Examples (tests that build objects and document them) | `example(name, fn, {after})`, results reused by dependants, Run all, runnable from notebook pages and by the Agent | Done |
| Spotter (search everything) | Mod+K: pages, examples, views, files, symbols, actions; fuzzy, grouped | Done |
| Moldable debugger | Error frames with locals and the marked source line, every local inspectable | Partial: no stepping or edit-and-resume |
| Coder / code browser | Files, outline, import graph, Size map (Code → More), symbol search (JS/TS, Rust, Python, Go, Markdown) | Partial: regex outlines, read-only, no refactorings |
| Phlow / Mondrian visualisations | Layered graph, treemap, bars, each with an accessible table twin | Partial: no force, radial or custom shapes |
| AI harness ("objects, not text") | Six Agent actions: `moldable.eval.v1` returns the object's views; pages read/write/search; examples run | Done |
| Other-language importers | Mini's own host data sources (`fs`, `actions()`) instead of importers | Different by design |
| Live Smalltalk image, Bloc/Brick UI, Pharo refactoring engine | Not applicable: Mini apps are sandboxed web apps | Not applicable |

## Decisions worth knowing

- **No `eval`.** Mini forbids string evaluation (the worker prelude deletes `eval`, the CSP has no `unsafe-eval`), so scripts run
  in **MoldScript**, a JavaScript subset (no classes, getters, labels, generators, modules) with its own interpreter in
  `ui/moldscript` (the Agent's scripts run on it too). It is generator-based: `await`, a step budget (5 M steps), cancellation and debugger frames come from the same
  evaluator. A stop stays a stop, also where something of the app's caught it, and what promises or an opened drawing call after a run
  shares one budget for each turn of the event loop, so no script can keep the window from its turn for good. Property access to `constructor`, `__proto__` and `prototype` is refused, `Object` is a facade, and scripts see no
  `Function`, `Reflect`, `Symbol` or timers.
- **Tools cannot reach anything.** Every saved view runs in an interpreter of its own with only the standard globals and the
  view builders: no `fs` or `actions()`, and no variables of other tools. A view defined in Play is saved and loaded the
  same way, so it behaves the same now and after a restart. `fs` exists in Play and for the Agent; `actions()` in Play only.
- **A result shows itself.** Under a script the last value is its own view, small (`src/core/peek.ts`): a view the person wrote, a
  drawing the script returned (`bars(...)` as the last line), the table of a list of records or the chart of named numbers.
- **A data file is a value, not a permission.** A CSV, JSON or JSON lines file the person picks or drops on Play is read in the
  view (`src/core/dataFile.ts`), opens in the inspector and becomes a variable named after the file until Moldable closes. A CSV
  cell is a number only when nothing is lost by it: "00501" and "+44 20" stay text. Cells copied from a spreadsheet and a JSON list of records open the same way when
  pasted, with "Paste as text instead"; JSON pasted where the script waits for a value (`const rows = `) stays in the script.
- **Built-ins are frozen copies.** Scripts run in the host's JS realm, so `Array`, `JSON`, `Error`... are sealed stand-ins:
  a script cannot change what host code sees. A function it did not make itself (`[].slice`) takes no properties either, whichever way
  they are put there: host code calls `slice.call(...)` on its own objects, and every script shares them.
- **A script's output is words.** Every drawing is copied part by part with each word made a string (`asSpec` in
  `src/core/views.ts`), and so are error messages and example names. An object shaped like an element of the page would
  otherwise be drawn as one and hand the script the window.
- **`git` is off for now.** Moldable does not ask to run programs: the host cannot yet keep a repository's own settings from
  running helpers, so there is no History tab and no `git()` in scripts. The read-only filter (`checkGit`) stays as the guard
  for when a safe host path exists.
- **One engine, three places.** `src/core` has no DOM or SDK imports. The UI, the Agent worker (QuickJS) and the tests use the
  same `Session`.
- **Light.** No dependency beyond Preact and the Mini kit. See "Numbers".

- **One view per page, file and script.** Each notebook page the person opened, made or edited, each file opened in Code and the
  script in Play (once it is edited or run) has a row in Mini's sidebar and a Moldable view of its own (`src/openPages.ts`).
  Closing a file's row closes the file; closing the script's row keeps the script, saved as it is. A file whose path is over
  about 190 bytes has no row. Views share the pages: each follows the others' changes and writes a page only when it was edited there
  (`src/pageBook.ts`). When two views edit the same page at the same moment, the last one typed wins.

- **Pages a team edits together.** In a team workspace the page list has a second group for shared pages. They are kept in one room
  of the app's own (`src/teamBook.ts`, `src/core/teamPages.ts`): an entry for each page's title and one for each snippet, so two
  people in different snippets never meet, and changes to different lines of one snippet are joined. When two people change the
  same words, both stay: the other person's in the snippet, one's own in a new snippet below it, with a note. Words that no longer
  have a place (the page was removed while they waited) go into a page of the person's own. Duplicate and Undo add a snippet under
  an id of its own, so neither writes over anyone; a delete is refused when a teammate changed the snippet just before it. While a
  word is being composed (an input method) a teammate's change waits, then joins. A person's own pages never leave the device;
  "Share a copy" puts a copy there after saying what goes. The page view is the same one, over a small `PageEdits`.
- **Who is here, and talking about it, is Mini's.** The shared page on show is named to Mini (`mini.shared`, `src/ui/useShared.ts`), so
  Mini says who else has it open, keeps its discussion (Discuss, on the page) and opens it from a teammate's link. A person's own page is
  never named. The room itself says only which snippet someone is writing in.
- **A teammate's script runs only on a press.** Shared pages run in a `Session` apart from the person's own: no variables from
  Play, no examples in the Examples tab, and a view one defines is saved as a tool only by "Add to my Tools". Results stay in this
  view unless the person pins one. A result says when its script has changed since. What comes from the room is checked, bounded and
  cleaned of characters that hide or reorder text.
- **A question is a value a team fills in.** On a shared page "Question for the team…" adds a piece that asks for a number, a short text or one
  of at most 12 choices, under a name the page's scripts read (`src/core/questions.ts`, `src/ui/AskTeam.tsx`, `src/ui/QuestionView.tsx`). There is
  one answer for everybody, with who changed it last; what each person says for themselves is a view used together (Quick poll), and the
  dialog says so. The answer is a number or a line of text that a script may read and not set (`Session.run({ given })`); nothing in it is ever
  parsed as code, and `undefined` stands for no answer. It is kept as a text snippet of a few plain lines in a ```` ```moldscript question ````
  fence, in the pages' own room: a Moldable from before 0.24 shows those lines, keeps and moves them, and a copy, markdown and a note in Notes
  carry them along and can still be run. A name that two questions share, that a script on the page makes itself, that every script has
  already, or that is blocked is refused in the dialog; when it comes about later or elsewhere, the question says why and scripts get
  nothing. Saving writes only over the answer the person saw: the second of two is told and keeps what they typed. An answer of the
  wrong kind, or one that looks like a secret (also only together with the question), does not leave the device.
  "Change the question…" opens the same dialog filled in and saves words, kind, choices and name in one write over what the person saw
  (`withQuestion`, `TeamBook.change`). The answer stays while it still counts, and so does every line this Moldable does not know; the dialog
  says before the press when the answer will go, and how many snippets read it by the old name, which are left as they are. The second of
  two is told what it says now and keeps their words in the dialog; what they had not touched follows. It works in a person's own copy too.
- **A result says when an answer it was made with has changed**, also by way of another snippet's variables (`usedBy`), and has to be run again before
  it can be pinned. A run of a page uses the answers of the moment it started. Pins and "how it ran" hold a mark of the answers, not the
  answers, so they read as made with an older one too.
- **A pinned result is a plain copy.** Each person runs a shared page's scripts in their own app, so nobody sees what another one got.
  "Pin this result" shows the copy that would go and sends that on the press (`src/teamPins.ts`, `src/core/pins.ts`): the result's own
  drawing through `asSpec`, words and numbers only, cut to 50 rows, 12 columns, 200 letters a word, 4,000 letters of text and 20 KB,
  which is said in words. A tree and code go as text. Live values, a treemap's paths and a graph's ids are left out, and anything that
  looks like a secret stops it. Reading a pin draws it and does nothing else; nothing in it can be inspected. It holds a mark of the
  script it came from (`sourceMark`), to say when it is for an older version. "Compare with mine" draws the reader's last result
  beside it, cut the same way, on their device only. One for each person and snippet, under a key with the owner's id that is checked
  against the room's word, and never for a page of one's own. Pins have a room of their own: the pages' room is limited to about 2,000
  snippets, and an older Moldable that removes a page there would leave its pins in it.
- **How a page ran is told, never watched.** After Run page on a shared page, "Share how it ran…" shows and then sends how many snippets
  ran, which stopped with the first line of each error (8 at most, 200 letters each), how many examples passed, and a mark of the scripts
  that ran (`src/core/pageRuns.ts`, `src/ui/PageRuns.tsx`). Results and printed lines stay. A path in an error is cut to the name at its
  end, and an error that looks like it holds a secret stops it. Everyone reads it as one line at the top of the page, which counts the
  runs of the page as it is now, or says that they are for an older version; a changed text does not make one older, a changed or moved
  script does. One entry for each person and page, `ran/<person>/<page>`, in the pins' room: a Moldable from before 0.18 leaves out what is
  no pin when it reads that room and never writes over it (`test/page-runs.test.ts`). Nothing is told of a page of one's own.
- **What changed since you last looked stays on this device.** Each shared page the person opens is kept as they last saw it, in the
  app's own storage (`src/seenPages.ts`, `src/core/pageSeen.ts`), never in the room: 40 pages, 2 MB in all and 256 KB for one, the
  oldest dropped first. When teammates changed the page since, one line at the top says who and how much; "Show changes" marks the
  snippets, shows before and after line by line (`src/core/lineDiff.ts`, bounded, with signs and words beside the colour) and lists the
  removed ones. The first opening of a page counts as seen. After that "Mark as seen" moves the mark, or leaving once "Show changes"
  was pressed; leaving without it keeps the line for the next time. What changes in front of the person is no news; what changed while
  the view was hidden or offline is. Everything goes when the page is no longer shared or access ends. The room keeps only who changed
  a snippet last, by id, so earlier writers and whoever removed one are not named, and a teammate this device never heard in the room
  reads "Someone".
- **Putting earlier words back is an ordinary edit.** "Put this back" writes only over the words the person was shown: when a teammate
  changed the snippet again, also while the write waited for a connection, theirs stay and the page says so. It runs nothing, Undo is
  held to the same rule, and words that look like a secret are not put back. A viewer reads the changes and is not offered it.
- **"What changed" hears of finished work.** An edit is told once it has rested for 5 seconds or the page is left (`src/teamDid.ts`),
  in counts ("changed 2 snippets") and never with words of the page; pins and shared views likewise. Nothing that waits or was refused.
- **A shared view is text until you add it and turn it on.** In a team workspace Tools has a second group, the views the team shares
  (`src/teamViews.ts`, `src/core/teamViews.ts`, a room of their own). Sharing one sends its name, a line about it, its script and the
  sharer's name, as the dialog shows them, and nothing that was accepted by talking; anything in it that looks like a secret stops it. A teammate reads
  the script and presses "Add a copy": the copy is a view like one they wrote, switched off, so nothing runs until they turn it on,
  and then in an interpreter of its own with the view builders only. A newer version is offered, never taken by itself, and a script
  that changes while it is being read stays as it was until the person asks for the new one. The key of an
  entry holds who wrote it and is checked against the room's word; the name shown is the one their Mini gave.
- **Some views are used together.** `defineView({ title, together: (team) => ({ say, picks, ask, view }) })` draws a small value of the
  team's: a poll, a list of who brings what (both under New view in a team workspace). The author ticks "Use it together" when sharing;
  each teammate still adds a copy and turns it on, then presses "Open together" (`src/core/together.ts`, `src/teamValue.ts`,
  `src/ui/Together.tsx`). The script never holds the room. It is called to draw, with copies of what is there (`team.all()`,
  `team.people()`), and drawn again after a change; only while a person presses one of its buttons can it say what changes
  (`team.set(key, value)`, `team.add(value)`, `team.setMine(value)`; `null` takes away). `team` stops working when the call returns, and
  the script runs only while it is asked to draw, while a button is pressed or a branch opened: 1,000,000 steps and one second for
  each, no promise or `await` after it. So nothing listens, writes by itself or goes on after the view is closed. Each place it is
  opened over (the try beside the editor, each team's room) has a run of its own: what the script kept from one is never in another.
  Typed words that look like a secret are refused before the script has them. Lists are drawn up to 300 rows and 24 columns, words up
  to 300 letters and texts up to 10,000, and the view says when something is left out. Values are plain data: 2,000 bytes, 4 deep, 100 parts; 100
  entries a person, 300 in a view, 20 for a press, 40 changes in ten seconds. Each key is an entry of the view's own room, so changes to
  different keys are both kept, and of two to one key the second is told. What a person says for themselves counts only from that
  person. A view used together is no tab and is asked about no value, and a script cannot be both, so it cannot pass on what the person
  looks at. "Clear what the team put in" is for the author and who looks after the team; stopping sharing clears it too. A new version
  is taken only where its script can be read, so not from the open view, and a view that is shared anew opens on a press again.

- **Moldable by talking (Labs, `labsMoldTalk`, off by default).** In Tools, say how a saved table, list, bar chart or tree view
  should change (move, hide, rename, sort or group columns and rows; sort, filter, cut or mark items and bars; open a tree to a
  depth, hide or mark nodes; write a number column in a currency, with decimals or with commas); each part is proposed on its
  own with a before and after, and kept only when accepted. Kept changes are data on the tool (`Tool.changes`,
  `src/core/molds.ts`), each with its own Undo. A name that fits several columns is asked about, and a change that contradicts
  an accepted one takes its place (`src/core/moldReplace.ts`). Fixed local rules, no model and no network. A mark is always a
  word as well as a colour.

## Numbers

Measured on an M-series Mac: interpreter 14 to 21 M steps/s (a 1 M-iteration loop runs in about 0.5 s; heavy data work happens in
native array methods). UI bundle: see the build output (JS about 215 kB, 73 kB gzipped, including the shared kit).

## Known limits

- `await` is not allowed inside callbacks run by built-ins (`map`, `forEach`, `sort`); use a `for` loop.
- Work done inside built-in functions is not counted or stoppable: `"x".repeat(1e9)` or a catastrophic regular expression can
  freeze the UI tab (the Agent worker has a memory limit and timeout). Shortcut: acceptable for a person's own scripts; upgrade
  by running the playground in a Worker, all the more now that a shared page or view can hold a script someone else wrote: nothing of it
  runs before the press on Run, or before the copy is turned on, and what was typed is saved within half a second, but the tab has to
  be opened again. A view that freezes as it is turned on is off again after that.
- A view that is on is shown every value that is inspected, a shared one like one's own, and what it draws is also read by the Agent's
  `moldable.eval.v1`. It has no way to send any of it out.
- A view used together writes its own button labels, so one could say less than it does; what it can change is that view's value only,
  under the name of who pressed. A changed Mini of a teammate who may write can change or remove any entry there, under its own person.
- A new name for a question is not written into the scripts that read the old one; the dialog counts them. Which questions a result comes
  from is read from the words of the scripts, so a name that stands only in a comment counts too. A Moldable from before 0.24
  that imports markdown puts a question and the text before it into one snippet, which is then no question any more.
- Frames are exact for synchronous code and best effort after an `await`.
- A tool is the text of its `defineView` functions, so it cannot use variables of the script that made it; if it does, the
  Tools surface shows "View turned off after an error: x is not defined" and you inline it.
- Spotter, the Agent's page actions, the widget and Mini's sidebar rows cover the person's own pages, not the shared ones.
- All shared pages of a team are in one room: about 2,000 snippets and 4 MB together, 64 KB for one snippet, 300 snippets a page.
- A person has at most 50 pins in a team. Pins of a snippet or page that was removed, and how that page ran, are seen by nobody, and stay in the room
  until their owner pins or tells something again. A deleted snippet that is put back has a new id, so it comes back without its pins.
- Examples and view builders called after a run use a fresh budget, 5 M steps and ten seconds, but no Stop button. Limits are looked at
  between the script's own steps: one call of a built-in that never comes back (a regular expression that backtracks without end, a list
  of a billion things) still holds the window. That is one more reason to read a teammate's script before turning it on.
- Tools are loaded when the app opens; one the Agent saved while it is open shows up after a reload.

## Develop

```
pnpm --filter @mini-app/moldable test
pnpm --filter @mini-app/moldable build
node tools/pack-apps.mjs --apps moldable
```
