# Builder: records that Mini can use

An app Builder writes from a sentence kept its data as one JSON text in `localStorage`. Only the app's own page could make
sense of it, so Mini's Agent could hand such an app one line of text and nothing more: it could not list the leads in a
sales app, add one with its fields, or move one to Won. This page describes tables: the app says once what it keeps, and
the page, the Agent and other apps all work on the same records under the same rules. The code is
`apps/builder/src/core/app/records.ts`.

## The declaration

One data block in the app's own page, so history, undo, edits and the review of what an app does all follow the file:

```html
<script type="application/json" data-mini-tables>
{
  "contacts": { "one": "contact", "title": "name", "fields": { "name": "text!", "email": "email" } },
  "leads": {
    "one": "lead", "title": "company",
    "fields": { "company": "text!", "stage": "choice: New | Talking | Won", "value": "number", "followUp": "date", "contact": "link: contacts" }
  }
}
</script>
```

- `one` is one of them in words, `many` (optional) several, `title` the field that names a record.
- A type is one of `text`, `long`, `number`, `date`, `datetime`, `yesno`, `choice: A | B`, `link: <table>`, `email`, `url`,
  `list`, `file`, `files`, or `worked: price times amount`, which works itself out and is never kept (`builder-worked-out.md`). `!` means it must be given. A choice left out is its first option.
- A `long` text takes headings, lists, links and teammates' names as a person types them: `builder-app-long-text.md`.
- `checks` and `defaults` (optional) say what a number, a date or a text has to fit and what a new record starts with: `builder-app-forms.md`.
- `unique` after a text, number, date, datetime, email or url ("text! unique") means no two records have the same value: a SKU, a
  serial number. Text is compared trimmed and without case, blanks are not compared, and a record keeps a value it already shared.
  The page, the actions, tools and jobs all refuse a second one with a sentence that names the field and the value. Two people who
  add the same one to shared records at the same moment can both succeed.
- At most 8 tables, 30 fields, 20,000 records in a table, 64 KB in a record. Table names are lower case in storage. The 20,000 is
  measured (`RECORD_LIMITS.rows`): the page would manage 50,000, but the worker that answers the Agent runs out of memory.
- Records stay on this Mini until a person shares them with the workspace: `builder-team-data.md`. The declaration has no say in it.

A declaration that cannot be read, or a `mini.table("x")` that is not declared, is an error of the check `app.tables` with a
sentence the model can act on, so it goes to a repair turn like any other.

## A record

`{ ...fields, id, createdAt, updatedAt }`, plain JSON, times in ms. Every record has every field: empty text is `""`, an
empty number, date or link is `null`, an empty list is `[]`. A link holds the other record's id.

Each record is one key of the app's own storage, `tb:<table>:<id>`, outside `ls:`. Two writers never rewrite one list, so
the Agent adding a lead and the person adding another cannot lose either. The later change to the *same* record wins, except in a form that says what the record was when it opened
(`update(id, values, opened)`): fields the person left alone stay as they are now. Before the page saves a change it looks at what is
stored by then and puts only the fields it changed over it, so two open copies that change different fields of one record within
the same moment keep both. A page that is closing saves at once, without looking.

## In the page

`mini.table("leads")` gives `all()`, `get(id)`, `add(fields)`, `update(id, fields)`, `remove(id)`, `restore(record)`,
`onChange(fn)` and `examples(list)`. All records are read before the app's script starts, so reads are plain values, not
promises; writes are saved a moment later and tried again for as long as the app is open. The person is told while one is not saved
(`builder-saves.md`). A value over the 1 MB Mini keeps under one key is refused at once, as a full browser does it: `setItem` throws a
`QuotaExceededError`, and what was kept before stays.

- A choice whose word is no longer in the list stays on the record: a form that saves it blank or as it was changes nothing.
- A value that does not fit is an `Error` whose message is a sentence for the person ("Give the company of the lead."). Text over
  the limit of its field is refused too, not cut. When the app's code does not catch it, Mini's line in the app says it.
- `onChange` runs once per turn after any change, whoever made it, so an app draws from one place.
- `examples` shows records until the person has one of their own. They live in the page only: never saved, never seen by
  the Agent. The first record of the person's own ends them in every table, for good; an example that record links to is kept
  as a real one.
- A change made outside the page arrives over Mini's event stream (`storage.changed`, for this app's own keys). The
  installed page's `connect-src` therefore also names the WebSocket of the one Mini it already talks to, and only for an
  app with tables. The token stays in the connection's closure as before.
- Over the same stream an app with tables or jobs hears of its localStorage values that another open copy changed. The page takes
  the new value, never over a write of its own that is still on its way, and `window` gets a `storage` event as in a browser
  (`runtime.ts`). The widget's own value (`app:widget`) is taken without one: every copy writes it as it draws.

The page works over a `RecordStore` (`load`, `put`, `drop`, `flush`, `watch`). `kvRecordStore` is the one that ships;
another can take its place for a table without the app's code changing.

## For the Agent and other apps

Per table the package gains five actions, answered by `worker.js` with no page open:

| Action | Side effect | Does |
| --- | --- | --- |
| `<app>.<table>.list.v1` | `none` | Finds records: words, each choice, yes/no and link, dates from and to, numbers from and to; sorted and paged. A link comes with the linked record's name. |
| `<app>.<table>.add.v1` | `local` | Keeps a new record. |
| `<app>.<table>.update.v1` | `local` | Changes the given fields of one record. |
| `<app>.<table>.remove.v1` | `destructive` | Deletes one record and answers with it. |
| `<app>.<table>.import.v1` | `local` | Keeps up to 500 records in one call (`builder-app-import.md`). |

Remove is refused, in one sentence with counts, while records of other tables point at the record with a required link
(`link!`): they would be left with a link to nothing. An optional link does not hold it. The app's own page, tools and jobs
decide for themselves, since they can take the others along.

No code the model wrote runs in them. The worker holds the declaration and the same checks as the page. Side effects are the
contract's (`developer/actions-and-agents.md`): the Agent looks things up freely and asks before it adds, changes or removes;
another app reads a list only when its manifest names that action and the person allowed it. An app that uses only its own
storage installs without a permission review, so Builder says what the Agent can do with its records before "Add to my Mini".

Every record comes with `createdAt` and `updatedAt`, and the list action's output says the table in words (`x-record`): Recipes starts on them
([recipes-made-apps.md](recipes-made-apps.md)).

Because records change from outside the page, an app works out totals from the records and never stores one beside them.

Spreadsheets in and out, and a copy of everything: `builder-app-import.md`.

## Work that comes back

A table whose records are done again and again, such as a weekly round or a monthly payment, says so in one line beside its fields:
`"repeats": "repeat: due | outcome | photo"`. The first name is the date that moves on (it may be left out where the table has one date).
The rest are what the next one starts without. The table then has a field `repeats`, a choice with eight fixed answers, from "Does not repeat"
to "Every year" (`sdk/types/recordRepeat.ts`). The app puts it in its form like any other choice.

- **Done makes the next one.** When a record with an answer is set to a finished status (`saysDone`, `sdk/types/recordLinks.ts`), the next one is there at once: the
  same record, open again, on its next date. The answer goes along to it, and the finished one says "Does not repeat", so it is never done twice.
- **The next date is never in the past.** It is the first date of the row after both the old date and today, so a round that was three weeks late
  comes back once. The 31st stays the 31st: a short month gets its last day, and the month after it the 31st again. A second date of the
  record, such as an end, moves by the same days.
- **A pin goes along:** the finished one is not at the top any more, and has the pin again when it is opened again.
- **What it starts without:** files, fields marked `unique`, the date it was finished on, and the names after `|`. Notes, comments and records
  that link to it stay with the finished one.
- **One next one, whoever finishes it.** Its id is worked out from the finished one (`<id>_r2`, then `_r3`), and it is only ever made, never written
  over. Two people who finish the same visit at the same moment get one next visit.
- **Opened again, the next one goes,** as long as nobody touched it, wrote under it or linked to it. Otherwise it stays, and so does its answer.
- It is the same from the page, the Agent, a job, and a change to several at once, and as the person: somebody who may
  not change the record makes no next one either. Adding or importing a record that is already done makes none.
  An import that sets a record that is here to done makes the next one, and taking the import back takes both back.
- **The same name, another time.** A finished one and the one after it have the same title. Whoever names it (the Agent, a link, a row of an
  import) means the newest, or the one with the row's date, and the search for the same one twice counts them as one (`newest` in `core/app/records.ts`).
- **Finished with an earlier version of the app, or of Mini,** a record is done and still says how often. Whoever has the app open and may change it
  makes the next one three seconds later, or as soon as the app is opened. The next one says it was added by whoever added the first.
- `mini.table("visits").next(id)` gives the page the record that came after, for a line such as "Back on 5 January".

It needs a date and a choice with a finished answer among its options. Where one is missing, the check `app.tables` says which. A person can hide or
rename the fields in Fields; the eight answers keep their words in the record, and an app in another language shows them in that language. The Data window in Builder's preview changes a record as it is, without a next one.

## Steps before a record is finished

Some records may only be finished once certain things were done: photos taken, the customer told, a second person has looked. A table names
them beside its fields: `"steps": ["Photos taken", "Client told"]`. A table also needs a status or a yes-or-no "done", because that is what
says a record is finished (`statusFieldOf` and `saysDone`, `sdk/types/recordLinks.ts`). "Cancelled", "Lost" and the like never ask for them.

- **Everyone sees the same list.** On a record's page (`<div data-mini-steps="leads" data-mini-record="ID">`) and in the window that Mini opens
  for a record, each step has a tick, the name of whoever ticked it and the day. What is still missing is said in one line above the list.
- **Steps of one record.** Whoever may change the record can add up to 20 steps to it alone, and take those away again. That also works in
  apps whose tables name no steps.
- **Finishing waits.** From not finished to finished, `update` throws "Still to do before this lead is finished: Contract signed." When a person
  pressed something for it, Mini opens a small window with the open steps instead: tick them there, and the finish goes through. The same
  rule holds for the Agent, for background work, for changes to many records at once and in Mini's own windows. A task on the Board that was
  moved to its last column goes back to where the record stands, and Mini says why. Imported records and examples are left alone.
- **Two people at once.** Each step is its own entry beside the record's fields (`~:s.<id>`, `sdk/types/recordSteps.ts`), so ticks by several
  people all stay. When two tick the same one, whoever was first did it, and nobody is asked. The record's history says who ticked what.
- **Afterwards.** On a finished record what was ticked stays ticked. A record that comes back starts with nothing ticked and keeps its added steps.
- **Only people tick.** The Agent reads what is open and says so. It has no way to tick a step.

## What happens by itself

A table says beside its fields what a record gets when it reaches a stage (`sdk/types/recordRules.ts`):

```json
"rules": {
  "stage: Won": { "owner": "me", "followUp": "in 3 days", "note?": "Send the contract" },
  "stage: Lost": { "followUp": "" }
}
```

On the left stands a choice and one of its words, or a yesno and `yes` or `no`. On the right stand the fields that are set. A `?` after a name
means only where that field is empty.

- **What it can set.** A person or a next step: words, `"me"` for whoever made the change, or `"same as askedBy"` for another field of the record.
  A date: `"today"`, `"in 3 days"`, `"in 2 working days"`, `"1 week after signed"`, `"2 days before due"`. A choice: one of its words. `""` empties a field.
- **It is part of the change.** The person's stage and what follows from it are saved together, so nobody ever sees half of it. What the person
  puts in the same change stays as they put it. What a rule sets starts no other rule, so nothing can go round in circles.
- **It is the same whoever moves the record:** the page, the Agent, a job, a change to several at once, somebody with no connection, a task moved on the Board, a date moved in Schedule, a record changed in Tables. It is always done
  as that person, so somebody who may not change the record sets nothing either. `"me"` is a name only where records are shared; in an app of
  one's own, for the Agent and for a job, that field stays as it is.
- **People see why.** Mini says it at the foot of the page to the one who made the change, "Stage became Won, so Owner is Priya and Follow up is 31 December 2026.",
  with Undo. Later, Mini's own window of the record says it, and `mini.table("deals").why(id)` gives the page the same words and an `undo()`.
- **Undo puts back what was set and leaves the stage.** A field somebody changed since stays as they left it, and is no longer spoken of.
- **Going straight back,** within a minute, as after a card dropped in the wrong column, puts back what the first move set.
- **Not done by it:** the maker's examples and samples, an import, a copy put back, and the app's own Undo. Those put a record as it was.
- **With `checks` and `defaults`** ([builder-app-forms.md](builder-app-forms.md)). A value that would not pass a check is left out; the person's change and the rest go through.
  Undo may put back a day that has passed since. What a new record starts with counts as filled in.
- **Offline.** What an app set by itself never asks anybody a question. Where a teammate wrote something in the same field meanwhile, theirs stays.

What was set is kept beside the record as `_auto` (names that start with `_` are Mini's own). No list, export or action shows it. Fields by hand
keeps a rule in step: a word typed over still counts, a hidden field is passed over until it is back, and a word that can no longer be chosen takes its rule along.
The Data window in Builder's preview changes a record as it is, and sets nothing. When the Agent changes many at once, each one does it; new ones it brings in do not.

Of the ready-made apps, Request desk ("In progress" puts your name on a request nobody has), Reading log and Job search (the day it was finished, or applied for)
work this way, and the page of a record says why. Another one says it in the same words, in the `rules` of its table (`core/ready/spec.ts`).

## Not here yet

- Rules between fields ("closed needs a date"): the page checks those for its own form; the Agent's change does not run them.
Functions the app offers the Agent (convert an amount, draft an invoice) are tools: `builder-app-tools.md`.

## Files

A field of type `file` keeps a picture or a document with its record: a receipt, a photo of the item, a signed form. The record holds
`{ id, name, type, size }`; the file is a data address in its own key, `fl:<id>:<n>` (in pieces, since one value holds 1 MB), so reading a table never reads its pictures
(`core/app/files.ts`).

- A field of type `files` holds up to 12 of them as a list, `[]` when there is none (`{ type: "file", many: true }` in `core/app/records.ts`).
  A record from before the field changed keeps its file: one becomes the first of several, and several show the first as the one.
  When two people change it at once, what each added and took away holds.
- `await mini.keepFile(file)` reads the file the person picked. A photo over 400 KB is drawn again as a JPEG of at most 1600 pixels.
  Anything over 2 MB after that is refused in a sentence. `await mini.fileUrl(kept)` gives the address for an `<img>` or a download.
- `mini.viewFile(kept, all)` opens a file in Mini's own viewer (`core/app/fileView.ts`): a picture large, and at its full size on a
  press; text and `.csv` to read; a PDF, a Word, an Excel or a PowerPoint file as below; the name alone for the rest. Save is
  always there. With `all`, the files beside it, the arrow keys go from one to the next. Mini's form (`fields`), a record's page in a
  ready-made app and Mini's own window of a record use it. A form takes a file, or several, from the button, a drop or a paste.
- A PDF (page by page, with zoom, its words to select, and a field for its password), a Word, an Excel or a PowerPoint file (its
  words, lists, tables, sheets, slides and pictures, not its layout) is shown by one script that Mini serves to every app:
  `/shared/v1/documents.js`, made from
  `ui/filetext/src/show`, with the only copy of pdf.js in the shell. An app carries none of it, so apps people have get a fix
  with the next Mini. Builder's preview has no network, so Builder fetches the script and hands it to the page with the first document
  (`ui/documents.ts`); a preview with the person's own data does not get it. Where it is missing (that preview, a page saved as a file,
  an older Mini) the viewer says so and offers Save.
  A file is somebody else's: it is drawn or shown as text, never as markup. A PDF is read in a worker that ends with the
  window and after 20 seconds without a page, so it cannot hold up the app; an Office file is read in one too (`officeWorker.ts`), under
  the same limit, and drawn a little at a time, one sheet when it is picked. A PDF's links, forms and scripts do nothing. Hidden sheets are left out.
- It is written when a record that names it is saved, so a cancelled form leaves nothing. A file no record names goes when the app
  opens a day or more later, so Undo still finds it. Nothing is cleaned up in an app whose records were ever shared.
- The Agent and other apps read a file's name, type and size. They cannot read its content or set one, so a file field is never
  required.
- The files of shared records go to the workspace with them, and a teammate opens them like their own (`builder-team-data.md`, "Files").

## What a person changed by hand

A table may also have `labels`, `hidden`, `was` and `added`, written by Fields and by an app made from a list or a spreadsheet
([builder-fields](builder-fields.md)). `readTables` gives a field its `label` and the old words of its choice (`was`), and keeps hidden
fields apart from the others (`TableSpec.hidden`), so the Agent's actions, the Records window and the form never see one. The page reads a
hidden field as empty and cannot write to it.

## A field that had another name or kind before

`"fields": {"mobile": "text"}, "moved": {"mobile": "phone: text"}` beside each other in one table: `mobile` shows what is in `phone`, and what is put
in it reaches people on the earlier version too. How the two are told apart, and what happens to values that do not fit, is in
[builder-updates.md](builder-updates.md), "When a field changes".
