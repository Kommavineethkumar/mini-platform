# Tests

Send a request to a web API, read the answer, press what you see to turn it into a check, and run the whole set again with one
press. App id `dev.mini.testing`; not a starter app, added from the Library.

## Where things are

| Path | What |
| --- | --- |
| `src/core/` | Everything that decides something, with no imports from outside the folder: the request that is sent (`request.ts`, `address.ts`, `values.ts`), curl in and out (`curl.ts`), checks (`checks.ts`, `json.ts`), one request and a whole run (`run.ts`), what is remembered (`history.ts`), files (`file.ts`), storage (`store.ts`), the practice server (`practice.ts`), the widget and the lists (`widgets.ts`) |
| `src/core/secrets.ts` | What counts as a secret, and the `scrub*` functions that take every one out |
| `src/model.ts` | The state of the view and what changes it |
| `src/ui/` | The view. `AnswerJson.tsx` draws a JSON answer behind the props of the kit's `JsonView` |
| `src/worker.ts` | Running a collection without the view, the lists, the widget |

## Rules this app keeps

- **A secret stays in memory.** What a person types is held as typed in the model; `store.ts` is the only way to disk and calls
  `scrub*` on every write, and files, curl text and reports go through the same functions. A key that should last goes to Vault:
  the request then holds the item's id, and Mini adds the secret on the way out (`attach` of `net.fetch/request`).
  `test/secrets.test.ts` and `test/storage.test.ts` look for one in everything written.
- **Answers are never stored.** Runs keep times, statuses and which checks held. A value kept for the next request is in memory.
- **Nothing is sent that a person did not press.** A request filled in by an action or a link is shown as not saved and waits
  for Send. Agents and other apps may not run, list or read tests (`forPerson` in `worker.ts`).
- **The tea shop** at `teashop.test` is answered by `practice.ts` inside the app. `.test` names never belong to a real site.

## Try it

    pnpm --filter @mini-app/testing build && node tools/pack-apps.mjs --apps testing
    node tools/e2e/testing.e2e.mjs                       # against the dev host
    node tools/e2e/testing.e2e.mjs --binary <path/mini>  # against the real one
