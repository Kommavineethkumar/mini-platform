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
  `list`. `!` means it must be given. A choice left out is its first option.
- At most 8 tables, 30 fields, 5000 records in a table, 64 KB in a record. Table names are lower case in storage.
- `share` is reserved for tables a team shares; nothing reads it yet, and without it records stay on this Mini.

A declaration that cannot be read, or a `mini.table("x")` that is not declared, is an error of the check `app.tables` with a
sentence the model can act on, so it goes to a repair turn like any other.

## A record

`{ ...fields, id, createdAt, updatedAt }`, plain JSON, times in ms. Every record has every field: empty text is `""`, an
empty number, date or link is `null`, an empty list is `[]`. A link holds the other record's id.

Each record is one key of the app's own storage, `tb:<table>:<id>`, outside `ls:`. Two writers never rewrite one list, so
the Agent adding a lead and the person adding another cannot lose either. The later change to the *same* record wins.

## In the page

`mini.table("leads")` gives `all()`, `get(id)`, `add(fields)`, `update(id, fields)`, `remove(id)`, `restore(record)`,
`onChange(fn)` and `examples(list)`. All records are read before the app's script starts, so reads are plain values, not
promises; writes are saved a moment later and tried again when Mini could not be reached.

- A value that does not fit is an `Error` whose message is a sentence for the person ("Give the company of the lead.").
- `onChange` runs once per turn after any change, whoever made it, so an app draws from one place.
- `examples` shows records until the person has one of their own. They live in the page only: never saved, never seen by
  the Agent. The first record of the person's own ends them in every table, for good; an example that record links to is kept
  as a real one.
- A change made outside the page arrives over Mini's event stream (`storage.changed`, for this app's own keys). The
  installed page's `connect-src` therefore also names the WebSocket of the one Mini it already talks to, and only for an
  app with tables. The token stays in the connection's closure as before.

The page works over a `RecordStore` (`load`, `put`, `drop`, `flush`, `watch`). `kvRecordStore` is the one that ships;
another can take its place for a table without the app's code changing.

## For the Agent and other apps

Per table the package gains four actions, answered by `worker.js` with no page open:

| Action | Side effect | Does |
| --- | --- | --- |
| `<app>.<table>.list.v1` | `none` | Finds records: words, each choice, yes/no and link, dates from and to, numbers from and to; sorted and paged. A link comes with the linked record's name. |
| `<app>.<table>.add.v1` | `local` | Keeps a new record. |
| `<app>.<table>.update.v1` | `local` | Changes the given fields of one record. |
| `<app>.<table>.remove.v1` | `destructive` | Deletes one record and answers with it. |

No code the model wrote runs in them. The worker holds the declaration and the same checks as the page. Side effects are the
contract's (`developer/actions-and-agents.md`): the Agent looks things up freely and asks before it adds, changes or removes;
another app reads a list only when its manifest names that action and the person allowed it. An app that uses only its own
storage installs without a permission review, so Builder says what the Agent can do with its records before "Add to my Mini".

Because records change from outside the page, an app works out totals from the records and never stores one beside them.

## Not here yet

- Tables a team shares (`share`).
- Rules between fields ("closed needs a date"): the page checks those for its own form; the Agent's change does not run them.
- Functions the app offers the Agent (convert an amount, draft an invoice). Those need code from the model in the worker,
  bounded by the side effect Mini gives each one.
