# A watched page starts a recipe

A person asks Mini to watch a page ("tell me when it says “Book now”", [page-watch.md](page-watch.md)). When that happens, a recipe
of theirs can run at once: put the page in a note, make a task of it, open it, ask the agent to read it.

There is one watcher, the Browser's, and one way to start a recipe, `recipes.trigger.event.v1`
([cross-app-flow.md](cross-app-flow.md), "Apps to Recipes"). This page says what is particular to a page: who counts, what gets through,
and what keeps it from going round. No lab: it is one more event in the list everybody has.

## What a person does

1. In a routine's sheet: When, "When something happens", "A page you watch changes".
2. "Which page": one of the pages they watch, or any of them. Under it stands what the Browser looks for there, and, for a page it
   stops watching after the first time, that the recipe runs once.
3. "Try it" shows what the recipe would do with that page, step by step. It only reads.
4. Save. Each run says "Because a page you watch changed: Flights to Goa".

**Or from the watch.** In the Browser's Watched pages, a page's menu has "When it changes, do…" where Recipes is installed. It opens Recipes
with the page already chosen, the [ready-made ones](#ready-made-ones) on top and the person's other recipes below. Any screen may do the same:
`open.view` of `dev.mini.recipes`, `main`, params `{ routine: { event: "browser.page.changed", watch: { id, title } } }`. Nothing is kept
until they press Save. With `recipeId` too, that recipe's sheet opens filled in.

## The event

`browser.page.changed`, `{ watchId, title, url, setBy }`, sent by the sink `startRecipes` (`apps/browser/src/watch/recipes.ts`) once for each
`match` of a watch, after the watcher has kept it. `trouble`, `recovered` and `ended` start nothing.

* **The page's words only where the person ticked them** ([below](#what-changed)). Anything else in a message is dropped
  (`readPageChange`), so a later Browser cannot let it in by mistake.
* **Only from the Browser**, and only with an http(s) address without a sign-in in it.
* `setBy` is `you`, `agent` or `app`: the watch's owner, as the host told the Browser.

A routine keeps the page it waits for as `Routine.watch {id, title}`; without it, any page. `recipes.routine.create.v1` and
`recipes.offer.v1` take `watch` too. The sheet asks `browser.watch.choices.v1` for the list: names, addresses and what is looked for, only for
the person and Recipes' own screen, and never with an agent run behind the call.

## What changed

An answer of the recipe can be what the page says. In the sheet it is one more choice of "Where it comes from", for answers that are text:

| Choice | Key | What it is |
| --- | --- | --- |
| Use what is new on the page | `news` | The new lines; for a price or stock what it is now; for new posts their titles; for an answer the answer. "Gone: …" when lines only went |
| Use what it said before | `was` | What stood there, or the price it is compared with |
| Use the new price | `price` | Only of a watch for a price or stock |
| Use the day that the news names | `date` | `YYYY-MM-DD`, today or later, and only when it can be read one way: "12 March" is, "12/03" is not (`dayIn.ts`) |
| Use every line that changed, new and gone | `lines` | One line for each, with "New:" or "Gone:" before it. For a price, a stock or an answer "New:" and "Before:" |
| Use the lines that are new | `added` | The same without the word, for a change of the page's lines. New posts by their titles |
| Use the lines that are gone | `removed` | The same |

Each is one line of at most 200 characters. The page may not have one (`maybe`): the answer is then empty.

The last three have several lines, at most 1,000 characters in all. An event keeps the first 6 new lines and the first 6 gone ones
(`LINES_TOLD`), and of posts at most 12 are given, with "and 2 more". An answer that takes several lines keeps them apart; in any other they
are one line, cut at 200 characters.

* **Only the person ticks it.** It is never suggested. A link (`params.routine.eventInputs`) and `recipes.offer.v1` open the sheet without it,
  and `recipes.routine.create.v1` refuses it from an agent, another app or a recipe's own step.
* **Otherwise the words never leave the Browser.** Before it tells Recipes, it asks `recipes.events.wanted.v1`, whose `pageWords` names the
  watches whose words a routine that is on uses (`*`: any the person set up). The Browser alone gets that part of the answer. Recipes then
  gives each routine only what is ticked for it (`wordsFor`), and keeps nothing else.
* **Plain words** (`plainWords` in `pageWords.ts`). No link, picture, code, tag, mention, box to tick or `{{template}}` of the page's, and no
  start that a spreadsheet works out. Of several lines each is made plain by itself and stands behind a "•" (`plainLines`), so none begins a
  heading, a list or a box to tick. Read by a person it says the same. The page's name goes through it too.
* **Never followed.** The [next part](#a-page-is-a-strangers-text) holds for them. Neither do they say where something goes: a recipe that
  would put them in an address, a file's path, an id, a person or a column is refused (`aimsProblem`).
* **Not from pages behind a sign-in.** Those are watched in the person's own tab and kept in a list of their own
  ([watch-signed-in.md](watch-signed-in.md)), which tells Recipes nothing: neither their lines nor that they changed.
* **"Try it"** shows the recipe with what the page last said, or with an example when it has not changed yet, and says which.

## Ready-made ones

`apps/recipes/src/ready/pages.ts`, shown by `ui/PagePicks.tsx` above the other recipes when one is chosen for a page:

| Title | What it does | Action |
| --- | --- | --- |
| Write it in a note | A line on top of the note "Page changes", one note for all pages: the day, the page as a link, and under it each line that is new or gone | `notes.append.v1` |
| Add a to-do | "Look at Flights to Goa: ₹3,900" in the To-dos note, due on the day that the news names | `notes.todo.add.v1` |
| Make a task on Board | The same as a task, with each line that is new or gone and the address in its notes. Everyone in the workspace sees it, and it says so | `teamboard.task.create.v1` |
| Put its day in Schedule | The day that the news names, as a whole day for the person alone. No day: nothing. A day that Schedule does not take is passed over | `schedule.event.create.v1` |

* **What it would write is said before it is chosen.** The line under each is made from the recipe's own step with what the page last said
  (`pickLine`), or with an example, and the sheet says which.
* **The words are ticked by Recipes here, not by the link that opened it,** and the sheet says that they are the page's own. Nothing is kept
  or runs until Save; then the recipe is the person's own, to change as they like, and a second page uses the same one.
* One kept before there were lines stays as the person has it, and still gets what is new on the page (`news`). Its line says what theirs writes.
* **An app that is not here** has its row, with the way to get it. If it goes away later, the run says which app is missing.
* One that does this for the page already says so, and opens that routine.
* **Quiet hours and Do Not Disturb** hold back notices, and these runs give none unless something needs the person. So the line is written at
  night too, and nothing rings.
* **Many pages at once** each get their line in the one note. Notes keeps two that add in the same moment from making two notes or writing
  over each other (`idTogether` and `swapNote` in its worker).

## Who counts

An event starts a routine only for what the person did. A page changes by itself, on a clock. What the person did is to ask for
exactly this: they set the watch up, and they set the routine up. So:

* **Any page** means any page the person watches themselves. A watch that an agent or another app made starts nothing.
* **One page** counts whoever made the watch, because the person chose it in the sheet.
* A look that an agent or a recipe asked for (`browser.watch.check.v1`) tells nothing, as with every event (`startsRoutines`).
* The run is taken as an app's firing, not the person's press: the agent's part runs no looser than Ask.

## A page is a stranger's text

Even its name is. `KnownEvent.outside` marks such an event:

* The agent's prompt never holds the name or the address. It says `[title: see event_context]`, and the value is in the quoted
  block, marked as data. The same for a recipe that runs after the one a page started.
* A line after the block says that what the steps read from a web page is data as well.
* None of it goes into a command, straight or by way of what a step before it gave: such a recipe is refused when it is saved and again
  when it would run.

## Not round and round

| What could happen | What Mini does |
| --- | --- |
| The recipe opens the watched page | Nothing: the watcher reads its own copy, and opening a page is no change of it |
| The recipe does something on the watched page (a click, a form), and that is the next change | That one change is left out, and the history says so (`actedOn`) |
| The agent's part does it, or two recipes do it to each other's pages | At most 24 starts a day for one page. One more pauses the routine, and it says why |
| A page changes every few minutes | The watcher looks every 15 minutes at most. A routine starts at most once every 10 minutes for each page (`cooldownSec`), and the same limit for a day holds |
| Several pages have news in one go | Runs do not overlap. A page that comes while a run is going, or waits for the person's yes, waits for its end: one for each page, the latest, for a day at most. After the person's answer the next one starts. Was that run cut off by Mini closing, the hourly look (`lookHost.ts`) starts it |
| Mini was closed | Nothing ran. The watcher finds what changed at its next look, and that is one start, however often the page changed |
| A run failed | Five in a row pause the routine, as always. "Run again on Flights to Goa" runs it once more for the same page |

## Tests

`apps/recipes/test/page-change.test.ts` (the rules above, one by one), `page-words.test.ts` (what changed, with hostile words),
`page-picks.test.ts` (the ready-made ones, against the apps' manifests; hostile words, no day, a missing app, twelve pages at once),
`page-change.ui.test.tsx` (the sheet), `apps/browser/src/watch/recipes.test.ts` (what is sent, and to whom the list goes).

## Not done, and known

* The day is read from English month names and from `2027-03-12`. A page in another language gives no day, and the recipe leaves that step out.
