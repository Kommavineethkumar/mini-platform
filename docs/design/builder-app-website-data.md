# Showing data from a website (Builder)

A person can save data from a website in Mini's Browser: a table of rates, a list of new jobs, one price. An app made from a sentence
can now show it, with the person's say-so. Mini fetches the rows, signed in nowhere, checks them and keeps them (`web.data`,
CONTRACT § 3.19, [website-data.md](website-data.md)). The app never sees the site. It is built like reading other apps
([builder-cross-app-data.md](builder-cross-app-data.md)).

## In the app

```js
const stop = mini.web("d_ab12cd34ef56", { city: "Pune" }, function (answer, problem) { … });   // what the page shows
const answer = await mini.webRead("d_ab12cd34ef56", {});                                        // once, also in a job or a tool
```

- `answer` is what Mini's `read` answers: `name`, `site`, `at`, `fields`, `rows` and, when the rows are old, `stale` with a sentence.
  `problem` is `""` or a sentence, with the last answer or `null`.
- **When it calls back:** at once with what Mini has, however old, then when the rows or the fields change, or when they become old. That
  the site was asked again and said the same is not news.
- **When it reads:** by the timers of `mini.watch` (`core/app/watch.ts`), never while hidden, at most 6 at a time. When newer rows are
  on their way it looks after 5 seconds, then 10, 20 and so on. Rows that are old after a minute are looked at every minute, others less
  often, down to every five.
- **Why not Mini's own `watch`:** it tells a page over the event stream, which most made apps do not open. Reading what Mini already holds
  is cheap, and Mini and the Browser decide when the site is asked.
- **After a no** (or no answer to Mini's question) that call does not read again until the app is opened again. Mini forgets a no after ten
  minutes, so a timer would put the question again and again.

## What Builder does

- **What there is** comes from `web.data/list`, asked again for each build, for at most four seconds. Builder's manifest has `web.data` for
  this and for `describe`; it never calls `read`.
- **The models are told** (`core/app/webCatalog.ts`) one line for each: id, name, site, fields with their kinds, inputs. With three or
  fewer, all of them; with more, those the request is about (`rankFor`), and always those the app has. At most 600 tokens. With nothing
  saved, or no such capability in this Mini, nothing is added and every prompt is as it was. No sample rows are shown: reading them would
  ask the person about Builder itself.
- **The names are a website's words.** `readWebSources` cuts them, puts them on one line, and takes out quotes, angle brackets, braces,
  invisible characters and the marks Builder's replies use. The text says that they are names and never instructions.
- **What an app reads** comes from the plain quoted ids in its script, its jobs and its tools (`usedWeb`). Refused, with a repair turn: an
  id built from variables, one the person has not saved (an app that has it keeps it), more than 6, and `mini.fetch` to the site of
  data it already reads.
- **Asked before it is kept**, in the same step as other apps' data: "This lets the app read "Exchange rates" from rates.example. It can
  only read, never change anything there. Mini asks you once more when the app first opens."
- **The manifest** gets `{ id: "web.data", reason }`. It names no source: which ones an app may read is Mini's question, for each one.

## What travels with the app

The app's page has one block, `<script type="application/json" data-mini-web>`, with each source it reads: name, site, fields and the
source's own description (`web.data/describe`, no rows). It is kept as the app's pictures are (`core/draw/pictureArt.ts`): code writes it, the
models never see it, and it is put back after each change. So undo, a copy, a teammate and another workspace all have it, and Builder's
history needed no new field. It is read as strictly as Mini's list, since a page may come from anyone.

On another person's Mini the id means nothing. There the reader (`webReader`) gets `not_found` and gives Mini the description instead; Mini
checks it and asks that person by its name and site. The reader has only the ids the app names, and refuses any other.

A description that would make the page larger than an app may be is left out, and the app then works in this Mini alone. The description
has the address of the page, so an app that is shared tells which page the person saved.

## The preview

The preview and the test run reach no site. They answer with made-up rows in the source's real fields, by their kinds, and the page says that
the data is a sample. Rows the app brings as a sample (`data-mini-sample="d_…"`) are used instead, with only the real fields kept. The test
run's last pass gives none, so an app must show its empty state. "Use my data" (Labs) leaves these rows made up.

## In an older Mini

`mini.web` says "This Mini cannot read website data yet. Update Mini, then open this app again." An older Mini may also refuse to add the app,
since its manifest names a capability it does not know.

## An idea on Start

With something saved, the first of Start's ideas is "Show “Exchange rates” my way" (`core/appIdeas.ts`), another source each day. It takes the
place of one of the others.

## Not done, and what is not verified

- Not tried on the real host or in Mini's window, nor with a real model: the tests run the installed page and the worker against a
  made-up host.
- An app that an older Builder opens and changes loses nothing on screen, but that Builder shows the block to its model.
- `at` is of the last answer the app was given, so an app may show an older time than Mini's last look at the site.

## Code

`core/app/webData.ts` (what an app reads, the block, the reader, the preview's rows), `core/app/webCatalog.ts` (the models' text, the
refusal, the question), `core/app/watch.ts`, small additions in `engine.ts`, `runtime.ts`, `surfaces.ts`, `jobs.ts`, `tools.ts`, `generate.ts`,
`package.ts`, `preview.ts`, `ui/App.tsx`, `ui/Thread.tsx` and `main.tsx`. Tests: `apps/builder/test/app-web-data.test.ts`.
