# Reading other apps' data (Builder)

An app made from a sentence started empty. A person who keeps notes or tasks in Mini could not ask for "my notes at a
glance". Now a generated app can read what another app offers, with the person's say-so, and it can only read. Handing one
thing to another app is a separate call, `mini.send` ([builder-app-sends.md](builder-app-sends.md)).

## What the platform gives (checked, not changed)

- **The route.** One app invokes another app's action: capability `actions.invoke`. A view's own token may call
  `POST /api/v1/actions/invoke` for another app's action when the app's grant covers it (docs/HOST_API.md).
- **Scoping.** The manifest entry takes `actions: [...]`, 1 to 24 exact ids or `*.` tail patterns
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
  `handler: "worker"`, of a real app (not an MCP tool, not Builder's own), and not widget or kept-items plumbing.
- **The planner** is shown the catalog (`catalogText`): how `mini.use` is called and one line per action with its input
  fields and the shape it returns, the ones that match the request first, inside 1,200 tokens and 24 actions. So the
  model names only actions that exist on this Mini.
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
- **Preview and smoke run:** no other app is reached. `mini.use` rejects at once with "Other apps' data shows once
  this app is installed in Mini.", which the app is told to catch and show as its empty state.

## Not done, and what is not verified

- **Not run against a real host.** Everything is tested with a stubbed Mini. That an app actor's call to another app's
  `sideEffect: "none"` action is allowed without a further question, once the install is approved, is read from the
  docs and `dispatch.rs`, not exercised.
- **Changes to an app** are shown the actions the change's own words name (`catalogText(…, matchingOnly)`), and none when
  they name none, so "add my notes to this" can be made but "make it green" carries no list.
- **The preview shows the empty state**, never the person's real data. Builder could read the data itself to fill the
  preview, but that would put the person's notes into unreviewed generated code, so it does not.
- **Output shapes** are only as good as each action's `output` schema; many say just `{type: "object"}`.
- **The check is made when the app is built.** The ids in the code become the manifest. A draft whose html is changed
  by another path than the engine is not checked again by Builder; the host's own review and rules still apply.
- **`core/app/platform.ts`** did not exist in this branch. The row for it is `CROSS_APP_PLATFORM_ROW` in
  `core/app/crossApp.ts`; the planner's "Not there: … other apps' data" line is corrected by the catalog text itself.

## What would make it better in the platform

- An `output` schema with real fields on the read actions people will want first (`notes.list.v1`,
  `teamboard.tasks.list.v1`, schedule and files), since that is all the model knows of the answer.
- A `sample` the listing could carry per action (a few made-up rows in the right shape), so Builder's preview could
  show an app with data without reading anyone's.

## Code

- `apps/builder/src/core/app/crossApp.ts` and `apps/builder/test/app-crossapp.test.ts`.
- Small additions in `core/app/runtime.ts`, `core/installedRuntime.ts`, `core/preview.ts`, `core/package.ts`,
  `core/generate.ts`, `core/app/engine.ts`, `core/app/prompt.ts` (`briefMessages`), `ui/App.tsx`, `ui/Thread.tsx`,
  `main.tsx`, `core/visual.ts` (`InstalledAction`).
