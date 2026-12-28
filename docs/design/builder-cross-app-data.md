# Reading other apps' data (Builder)

An app made from a sentence started empty. A person who keeps notes or tasks in Mini could not ask for "my notes at a
glance". Now a generated app can read what another app offers, with the person's say-so, and it can only read. Handing one
thing to another app is a separate call, `mini.send` ([builder-app-sends.md](builder-app-sends.md)), and so is opening one where it
lives, `mini.show` ([builder-app-opens.md](builder-app-opens.md)).

## What the platform gives (checked, not changed)

- **The route.** One app invokes another app's action: capability `actions.invoke`. A view's own token may call
  `POST /api/v1/actions/invoke` for another app's action when the app's grant covers it (docs/HOST_API.md).
- **Scoping.** The manifest entry takes `actions: [...]`, 1 to 32 exact ids or `*.` tail patterns
  (`crates/mini-contract/src/invoke_scope.rs`). The host checks the declaration and the grant on every call; anything
  else is `forbidden`, `detail.reason: "action_not_declared"`.
- **What the person is asked.** Mini's install review reads "Can use only these actions of other apps: …". An update
  that adds an id is a wider permission and is reviewed again. An action that returns private content
  (`reads: "sealed"`) is further gated by the person's `privacy.release` setting. The other app's own rules apply.
- **The listing.** `GET /api/v1/actions?context=current` gives `id, appId, title, description, input, output,
  sideEffect, handler` for every invocable action. Builder already holds `actions.invoke` and already fetches this list.

Nothing in Rust was changed.

## What Builder does

- **In the app:** `const out = await mini.use("notes.list.v1", { limit: 5 })`. `mini.use` is there only when the app's
  script calls it.
- **The catalog** (`readCatalog`): from the host's list, only actions with `sideEffect: "none"` and
  `handler: "worker"`, of a real app (not an MCP tool, not Builder's own). Left out by general rules: what Mini's own
  surfaces ask for (`*.launcher.*`, widgets, kept items), and what an action's own description closes to other apps
  (Labs, diagnosis, "only for the person", "another app is refused", an answer for one app in particular). All of People,
  Articles and Tests goes this way: their workers refuse, or give nothing to, any other app. An app that already reads
  one of these keeps it.
- **The planner** is shown the catalog (`catalogText`): how `mini.use` is called and one line per action with its input
  fields and the shape it returns, inside 1,500 tokens and 24 actions. So the model names only actions that exist on
  this Mini. Which ones, and in what order, is `rankFor` (`core/app/crossRank.ts`):
  - Words are matched without their endings and without the words every request has ("show", "app", "list"). A word many
    apps use counts less. The app's name and the id's words count most, then the title; the description and the answer's
    fields never call an action up by one word alone, and neither do times and vague nouns ("today", "date", "text").
  - A small lexicon of everyday words for each kind of data (task: to-do, board, kanban, overdue, …) finds whichever
    installed app carries that kind in its name or ids. No app is assumed to be there.
  - An app's plain way in (`*.list.v1` with nothing required) goes up; a read that needs an id, copies, Trash and
    earlier versions go down. Each further action of one app counts less, so one app leaves room for the next.
  - What scores far under the best match is left out, so most requests get two to seven lines.
  - **A request that names nothing** ("a tip calculator") gives a new app's planner four plain ways in (Notes, Board,
    Schedule, Files) in under 900 tokens. They are kept, not dropped, because the request may be in another language or in
    words the lexicon lacks, and the planner reads those; the text says to use one only when the request is about what the
    person keeps there. A change to an app gets no list then.
- **Each line is bounded:** required inputs always stay, days are written as `YYYY-MM-DD`, and a long answer keeps its
  lists and its useful fields (Schedule's was the longest).
- **What an app uses** comes from the string literals in its script (`usedActions`), never from the model's header.
- **Refused at build time** (`useProblems`, a repair turn, and the app is never kept while one remains): an id built
  from variables, an action that is not in the catalog (not installed, changes something, or needs a view open), more
  than 16 ids, and any use at all when no catalog is known.
- **Asked before it is kept:** the engine's `approveUses` hook, for a new app too. The thread shows "This lets the app
  read "List notes" from Notes. It can only read, never change anything there." with Allow and Not now.
- **The manifest** gets `{ id: "actions.invoke", actions: [exact ids], reason }` (`invokeCapability`), which is what
  the host enforces and the install review shows.
- **Installed:** the page's runtime sends only the ids the manifest names to `/api/v1/actions/invoke`; any other id
  fails in the page and never reaches Mini.
- **How much of an app** (Labs, `labsSources`): in the installed app the person narrows each app it reads, or switches it off
  ([builder-app-sources.md](builder-app-sources.md)). Builder's runtime keeps to it, in the page and the worker; the host's grant stays
  for the whole action.
- **Preview and smoke run:** no other app is reached. `mini.use` answers with the sample the app brings for the id, or rejects
  with "Other apps' data shows once this app is installed in Mini.", which the app is told to catch and show as its empty state.

## Ideas on Start

Nobody knows from an empty box that an app can use what they keep in Mini. So up to three of Start's six cards are ideas made from
the apps that are there (`core/appIdeas.ts`): "My day", with the quiet line "Uses Schedule and Board". They come first and take the
place of the last starters, so Start has no more on it than before. There are 14, written by hand, each with the actions it reads,
and one is offered only when all of them are in the catalog. Two put two apps together and one is of a single app; the next day has
others. A press fills the box with a full request that names the data, as a starter does, and nothing is built until it is sent.

Only the list of actions is read for this, nothing the person keeps, and the drawing on a card has bars for rows. The ideas are
shown like the starters, so there is no switch. With no model Start shows its ready-made apps, and none of these.
`apps/builder/test/app-ideas.test.ts` holds every id against the shipped manifests, and that the planner is shown each one for the
idea's own words.

## Staying up to date

`mini.use` reads once, so a page showed old data until someone pressed Refresh. For what the page shows an app now calls

```js
const stop = mini.watch("notes.list.v1", { limit: 5 }, function (answer, problem) { … });
```

- **When it calls back:** with the first answer, and then only when the answer has really changed (its JSON differs). When a read
  fails, once with `problem`, a plain sentence, and the last answer there was (or `null`); and again when it works again.
- **When it reads:** the app comes to the front (at most every 5 seconds), `mini.send` or `mini.show` is done, Mini can be reached
  again, and on a timer while it is on screen: after 60 seconds, then 2, 4 and at most every 5 minutes while nothing changes or it
  fails. Never while it is hidden. One read at a time for each, and at most 6 of them in one app (`WATCH_LIMITS`).
- **Why a timer:** Mini's event stream tells an app about its own storage only (CONTRACT § 7, "Visibility"). No event says that
  another app's data changed, and telling apps would be a wider right than reading a named action.
- **The same permission.** The first argument is a plain quoted id. `usedActions` finds both calls, so what is refused, asked in the
  thread, put in the manifest and shown in the review is the same. A job or a tool may not use it (`mini.use` is there for them).
- **The preview** calls back once, with the sample answer the app brings, and never again.
- **What the model is told:** the list of actions says to use `mini.watch` for what the page shows and `mini.use` for one read. The
  builder of a new app gets the call only when its brief names it, and a change only when the app has it (`watchText`).

Code: `core/app/watch.ts`, `apps/builder/test/app-watch.test.ts`. On the real host: `tools/e2e/builder-shows-apps.api.e2e.mjs`.

## Changing records in another app you made

`const out = await mini.change("local.crm.clients.add.v1", { name: "Ada" })` adds, changes or removes one record in another app the
person made. It is for made apps only: Mini's own apps are handed things with `mini.send`.

- **What is offered** (`changeCatalog`): the add, change and remove actions that Builder gives every app with records, of other apps here.
  The models see them, at most 700 tokens, only when the request is about such an app and about changing something.
- **Refused when built** (`changeProblems`): an id that is worked out, one that is not in the list, more than 6, and any use in a job,
  which runs with nobody there.
- **The person is asked twice at most.** Builder says it before the version is kept ("It lets the app do "Add a client to CRM". Mini asks
  you the first time."). Mini then asks at the first change of each kind of record. Settings, "Shared between apps", holds the choice:
  nothing, only see, or see and change (`made_access.rs`).
- **A team's records.** When the other app's records are shared with a team, its worker does not hold them. The page then calls the shared
  form of the same action, which the other app's own open page carries out with that person's rights in that team. Someone who may only
  look there changes nothing this way either.
- **When it cannot be done** the promise rejects with a sentence that can be shown as it is: the app is off, gone or changed, or the person
  said no.
- **The preview** changes nothing and answers as the other app would.

Code: `core/app/crossChange.ts`, `apps/builder/test/app-crosschange.test.ts`; `crates/mini-host/tests/integration/made_access.rs`.

## Verified on the real host

`tools/e2e/builder-reads-apps.api.e2e.mjs` (no browser): an app is made by Builder's own modules from the actions
`mini serve` lists, reviewed and installed, and its installed page runs in happy-dom with the token Mini gives a view.

- It reads Notes, Board, Schedule and Files (also a csv file's rows) with no question after the install review, which
  names exactly its actions.
- The host refuses it a write, and a read its manifest does not name (`action_not_declared`).
- When an app it reads is removed, that read fails in words and the other lists stand.
- **Private events.** In a workspace of the person's own every event counts as "Only me", so a made app reads its time and
  the title "A private event". Schedule's setting "Let Chat read my Only me events" is what opens the words, for other
  apps too, though it speaks only of Chat.

## Not done, and what is not verified

- **In Mini's window.** `tools/e2e/builder-reads-apps.e2e.mjs` (the sentence, Allow in the thread, Add to my Mini, the app
  opened in light and dark) is written but has not been run: there was no browser on the machine it was written on.
- **Changes to an app** are shown the actions the change's own words name (`catalogText(…, matchingOnly)`), and none when
  they name none, so "add my notes to this" can be made but "make it green" carries no list.
- **The preview shows a sample** the app brings, not the person's real data. With a Labs switch the person can put their own in it
  for a moment, in a page that is closed off first ([builder-real-preview.md](builder-real-preview.md)).
- **Output shapes** are only as good as each action's `output` schema. Files' reads and the Board's report say theirs now;
  Capital, Check-ins and Focus still say little.
- **The check is made when the app is built.** The ids in the code become the manifest. A draft whose html is changed
  by another path than the engine is not checked again by Builder; the host's own review and rules still apply.
- **`core/app/platform.ts`** did not exist in this branch. The row for it is `CROSS_APP_PLATFORM_ROW` in
  `core/app/crossApp.ts`; the planner's "Not there: … other apps' data" line is corrected by the catalog text itself.

## What would make it better in the platform

- An `output` schema with real fields on the reads that still have none (Capital, Check-ins, Focus), since that is all the
  model knows of the answer.
- A field in the manifest that says an action refuses other apps, in place of Builder reading that from its description.
- Schedule's "Let Chat read my Only me events" named for what it does (other apps too), or a setting of its own for apps.
- A `sample` the listing could carry per action (a few made-up rows in the right shape), so Builder's preview could
  show an app with data without reading anyone's.

## Code

- `apps/builder/src/core/app/sources.ts` (what the person chose) and `sourcesPanel.ts`, with `apps/builder/test/app-sources.test.ts`.
- `apps/builder/src/core/app/crossApp.ts` and `apps/builder/test/app-crossapp.test.ts`; the order in
  `core/app/crossRank.ts`, held against the shipped manifests by `apps/builder/test/app-crossapp-catalog.test.ts`.
- Small additions in `core/app/runtime.ts`, `core/installedRuntime.ts`, `core/preview.ts`, `core/package.ts`,
  `core/generate.ts`, `core/app/engine.ts`, `core/app/prompt.ts` (`briefMessages`), `ui/App.tsx`, `ui/Thread.tsx`,
  `main.tsx`, `core/visual.ts` (`InstalledAction`).
