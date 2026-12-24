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

From a watch, any screen may open Recipes with the page already chosen, and the person picks the recipe there:
`open.view` of `dev.mini.recipes`, `main`, params `{ routine: { event: "browser.page.changed", watch: { id, title } } }`. Nothing is kept
until they press Save. With `recipeId` too, that recipe's sheet opens filled in.

## The event

`browser.page.changed`, `{ watchId, title, url, setBy }`, sent by the sink `startRecipes` (`apps/browser/src/watch/recipes.ts`) once for each
`match` of a watch, after the watcher has kept it. `trouble`, `recovered` and `ended` start nothing.

* **Never the page's words.** Not the line that matched, nor what was new or gone. Recipes also drops anything else it is sent
  (`readPageChange`), so a later Browser cannot let them in by mistake. A recipe that needs the page opens it (`browser.navigate.v1`,
  `browser.read.v1`) as any recipe does.
* **Only from the Browser**, and only with an http(s) address without a sign-in in it.
* `setBy` is `you`, `agent` or `app`: the watch's owner, as the host told the Browser.

A routine keeps the page it waits for as `Routine.watch {id, title}`; without it, any page. `recipes.routine.create.v1` and
`recipes.offer.v1` take `watch` too. The sheet asks `browser.watch.choices.v1` for the list: names, addresses and what is looked for, only for
the person and Recipes' own screen, and never with an agent run behind the call.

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
* None of it goes into a command: such a recipe is refused when it is saved and again when it would run.

## Not round and round

| What could happen | What Mini does |
| --- | --- |
| The recipe opens the watched page | Nothing: the watcher reads its own copy, and opening a page is no change of it |
| The recipe does something on the watched page (a click, a form), and that is the next change | That one change is left out, and the history says so (`actedOn`) |
| The agent's part does it, or two recipes do it to each other's pages | At most 24 starts a day for one page. One more pauses the routine, and it says why |
| A page changes every few minutes | The watcher looks every 15 minutes at most. A routine starts at most once every 10 minutes for each page (`cooldownSec`), and the same limit for a day holds |
| Several pages have news in one go | Runs do not overlap. A page that comes while a run is going waits for its end, at its latest, for an hour at most |
| Mini was closed | Nothing ran. The watcher finds what changed at its next look, and that is one start, however often the page changed |
| A run failed | Five in a row pause the routine, as always. "Run again on Flights to Goa" runs it once more for the same page |

## Tests

`apps/recipes/test/page-change.test.ts` (the rules above, one by one), `page-change.ui.test.tsx` (the sheet),
`apps/browser/src/watch/recipes.test.ts` (what is sent, and to whom the list goes).

## Not done, and known

* A recipe is not told which lines changed. `browser.watch.results.v1` has them, but gives another app only its own watches, and asks the
  person each time for private content. A step that reads them needs a way that is as narrow as the list of pages.
* Tapping through to "Run a recipe when it changes" belongs on the watch's own screen, which is made elsewhere; the params are above.
