# Made apps: records they share, and finding other apps' (Builder)

Two people each make an app with Builder. One keeps customers, the other plans visits. Neither knew of the other, and yet the visits app can
list the customers: it asks Mini which of the person's apps keep customers, the person picks one, says yes once, and the list stays live.

It stands on [`shared.data`](../../developer/shared-data.md) (CONTRACT § 3.21), which already asks the person, narrows the fields, and tells
readers of a change. Two things were missing: a set did not say *what* its rows are, so an app could only name a set its maker knew; and a row
had no id, so nothing could point at it.

## What an app shares

Every table of a made app is offered, with nothing to write (`readOfferedSharedData`):

- **Its kind.** From the table's name, else from what one record is called (`recordKinds.ts`). Words for the same thing give one kind: clients
  are `customer`, staff are `person`, to-dos are `task`.
- **Its fields**, the one that names a record first. Long texts, files, and fields that look personal (email, phone, address, pay, health,
  passwords) stay out, and so does what is worked out. A link to another table is given by the other record's name.
- **`shareData`** on a table says it differently: `{ "fields": [...], "kind": "customer", "title": …, "description": … }`, or `false` to keep
  the table to the app.

Offering shares nothing. The person is asked per app that reads and per set, and the question names the fields.

When the records are shared with a team, another app gets what the person sees in the app itself: the team's records once they opened
them, their own before that and after sharing stops, and the copy on their device, with what they still have to send, when the Portal
cannot be reached.

## What an app finds

```js
const customers = mini.records("customer");
customers.watch(function (rows, info) { … });
button.onclick = function () { customers.choose(); };
```

- **The word is plain quoted text**, because it goes in the manifest (`shared.data`, `kinds`). A word that is worked out is a problem Builder
  repairs (`app.records`).
- **`rows`** come from every app the person chose, by name: `{ ref, id, name, app, appName, values, fields }`. `ref` is
  `<app id>/<set id>/<record id>`.
- **`info.state`** is `looking`, `none`, `choose`, `ready`, `asks`, `gone` or `problem`, and **`info.says`** the sentence to show for it.
  With one app of two out, the state is `ready` and `says` names the one that is out. An app that is off, gone or changed, and one the
  person closed, is said in Mini's own words: the page asks `find` with the sets it read before, which asks the person nothing.
  It also names the apps when they have no records yet. While Mini's own question waits, `says` says so.
- **`choose()`** is the only thing that can raise Mini's question. With one app it goes straight to it; with more, Mini draws the window with
  the names. The choice is kept in the app's own storage (`records/v1/<kind>`), never the records.
- **`list()`** gives the same once.
- **In Builder's preview** there are three made-up records, named so, with `info.sample` true.

Opening the app never asks: a source that is not allowed yet is `asks` until the person presses.

## What Builder knows of it

Builder asks Mini which kinds the person's other apps keep (its own `shared.data`; names only) and `recordsPrompt.ts` tells the models:

- **The planner of a new app** hears each kind, the apps that keep it and their fields, at most ten kinds, and not to plan a second list of
  what the app only picks from.
- **The writer** hears how `mini.records` works only when the plan or the person names it.
- **A change** hears of the kinds its words name, and of those the app uses.

The person decides about a list without code: **Your other apps can use these**, under its fields ([builder-fields](builder-fields.md)).

## Adding to it

`sharedRecordsBootSource(html, parts)` takes serialised functions `(handle, tools) => members`; what they give is added to every handle
(`tools`: `host`, `find()`, `rows()`, the kind and its words). A part cannot use anything outside its own body.

- [A field that holds a record of another app](builder-app-record-links.md): `pick`, `at`, `show` and `open`.

## Limits

500 records from an app, 12 kinds in one app, 24 live lists in a page. Read only: a change goes through the other app's own actions, with
`mini.change` ([builder-cross-app-data.md](builder-cross-app-data.md), "Changing records in another app you made"). A record
kept only on another device, or by an app that is off, is not there.

## Code

`apps/builder/src/core/app/recordKinds.ts`, `sharedRecords.ts`, `sharedData.ts`,
`recordsPrompt.ts`; `crates/mini-host/src/shareddata.rs` (`find`);
`crates/mini-contract/src/shared_data.rs`. Tests: `apps/builder/test/app-shared-records.test.ts` and
`crates/mini-host/tests/integration/shareddata.rs`.
