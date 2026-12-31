# Tests

Send a request to a web API, read the answer, press what you see to turn it into a check, and run the whole set again with one
press. App id `dev.mini.testing`; not a starter app, added from the Library.

## Where things are

| Path | What |
| --- | --- |
| `src/core/` | Everything that decides something, with no imports from outside the folder: the request that is sent (`request.ts`, `address.ts`, `values.ts`), curl in and out (`curl.ts`), checks (`checks.ts`, `json.ts`), one request and a whole run (`run.ts`), page checks from the Browser (`pages.ts`), a Mini too old to add a saved key (`older.ts`), what is remembered (`history.ts`), files (`file.ts`), storage (`store.ts`), the practice server (`practice.ts`), the widget and the lists (`widgets.ts`) |
| `src/core/secrets.ts` | What counts as a secret, and the `scrub*` functions that take every one out |
| `src/model.ts` | The state of the view and what changes it |
| `src/ui/` | The view. `Answer.tsx` draws a JSON answer with the kit's `JsonView`; `NoAnswer.tsx` says why nothing came and what to do next; `PageView.tsx` is a page check; `RunView.tsx` a whole run |
| `src/worker.ts` | Running a collection without the view, the lists, the widget |

## Rules this app keeps

- **A secret stays in memory.** What a person types is held as typed in the model; `store.ts` is the only way to disk and calls
  `scrub*` on every write, and files, curl text and reports go through the same functions. A key that should last goes to Vault:
  the request then holds the item's id, and Mini adds the secret on the way out (`attach` of `net.fetch/request`).
  `test/secrets.test.ts` and `test/storage.test.ts` look for one in everything written.
- **Two windows keep each other's work.** What is saved is folded into what is there by then (`core/merge.ts`): field by field,
  against the version this window last read or wrote. `Tests.follow` shows what the other one wrote. The tables and made-up
  answers of Labs are still kept whole by whichever window saves last.
- **Answers are never stored.** Runs keep times, statuses and which checks held. A value kept for the next request is in memory.
- **Nothing is sent that a person did not press.** A request filled in by an action or a link is shown as not saved and waits
  for Send. Agents and other apps may not run, list or read tests (`forPerson` in `worker.ts`), with one exception below: Mini's
  own Agent may run one, after a yes to that run.
- **A saved key is sent or nothing is.** A Mini that does not know `attach` would send the request without the key, so
  `older.ts` finds that out first, without a server, and refuses.
- **A page check stays in the Browser.** A collection holds its id and what is typed in its blanks, never its steps. It runs only
  when a person runs it here; with the Browser's switch off it counts as not run, and the summary says so. A value that looks
  like a password or key is not handed over.
- **The tea shop** at `teashop.test` is answered by `practice.ts` inside the app. `.test` names never belong to a real site.

## Labs

Each has its own setting, off by default, with a row in Settings › Advanced › Labs. With all of them off the app is as it was: the ways to
run (`src/ui/Ways.tsx`) are not drawn, and a check compares with what is typed in it.

- **Run once for each row** (`labsRows`): `core/table.ts` reads pasted cells or a .csv file, `core/rows.ts` runs the rows and finds
  what the failing ones share, `src/rows.ts` is its part of the model, `ui/Rows.tsx` the dialog and the grid. A pattern is one
  column value that every failing row has and no other row does; it is not claimed from a single failure, nor while a row with
  that value was not run in full. Rows go four at a time only when every request reads, keeps nothing for the next one and needs
  no Browser; after a 429 they go one at a time. A table is stored without the cells that hold a password or key.
- **Compare two servers** (`labsCompare`): `core/compare.ts` sends the collection to the first set of values, the second, and the
  first again, and compares by meaning. Places that differ between the two calls to the first server change by themselves and are
  left out; `Req.ignore` keeps the places a person left out, never a value. Requests other than GET, HEAD and OPTIONS are listed
  and need a yes each time. Nothing of a comparison is stored. `src/compare.ts` is its part of the model, `ui/Compare.tsx` the view.
- **Tests that run by themselves** (`labsWatchTests`): the `schedule` capability calls `testing.watch.run.v1` in the worker, as this
  app and as nobody else. `core/watch.ts` holds the rules: only requests that read; nothing that Mini would ask about unless the
  try before it was turned on showed that it no longer asks (`askKey`, `quiet`); a failure is tried again before it is told; a
  notice only when the result changes, or when it stops for good. Page checks are left out: they need the Browser open, and a
  worker cannot see whether it is. Only a change becomes a past run. `src/watch.ts` keeps the schedule in step, `ui/Watch.tsx` is
  the dialog. How "no longer asks" is known: a call that spent under 0.4 s outside the network was not waiting for a person.
- **Pretend server** (`labsPretend`): a collection answers a person's own program in the place of the real server, through the host's
  `net.listen` (CONTRACT § 3.0.5). `core/pretend.ts` says what is kept of an answer, how a request becomes a place to answer at and what
  each call is shown as; `src/pretend.ts` reads the host's stream and is the server's life; `ui/Pretend.tsx` is the view. An answer is
  kept only on a press, with what looks like a password or key replaced by `pretend-key`, also when it was typed. Calls are held in
  memory, 200 at most, with keys covered, and are gone on Stop. Why it is like this: `docs/design/pretend-server.md`.
- **Let the Agent run your tests** (`labsAgentRuns`): `testing.run.v1` declares `asks: "every-time"` (`docs/CONTRACT.md` § 4.2), so
  Mini asks before every run and nothing a person allowed earlier counts. `core/agentRun.ts` says what a run would send, and
  makes the plan the yes is bound to; the worker runs only that plan and stops where it would leave the servers in it. A
  request that needs a Vault key, the person's own network or an address known only during the run is refused before anyone is
  asked, and page checks are left out. The Agent hears which requests passed, never an answer, a check or an address. Listing
  collections and reading results stay closed to it. Design: `docs/design/agent-runs-tests.md`.

## Try it

    pnpm --filter @mini-app/testing build && node tools/pack-apps.mjs --apps testing
    node tools/e2e/testing.e2e.mjs                       # against the dev host
    node tools/e2e/testing.e2e.mjs --binary <path/mini>  # against the real one
    node tools/e2e/testing-keys.e2e.mjs --binary <path/mini>   # saved keys, the questions, a server's own certificate
    node tools/e2e/testing-pages.e2e.mjs --binary <path/mini>  # with page checks from the Browser

    node tools/e2e/testing-more.e2e.mjs --binary <path/mini>   # the Labs additions, with two servers that differ
    node tools/e2e/testing-pretend.e2e.mjs --binary <path/mini>  # the pretend server, called over plain HTTP
    node tools/e2e/testing-agent.e2e.mjs --binary <path/mini>  # the Agent runs a collection, with a scripted model

`testing-keys`, `testing-pages`, `testing-pretend` and `testing-agent` need the built shell and a few variables, listed at the top of each file.
