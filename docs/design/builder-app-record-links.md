# Made apps: a field that holds a record of another app (Builder)

A jobs app made with Builder has a customer on each job, and the customers are kept in another made app. The person looks one up while filling
in the form, sees that customer's details as they are now, and opens the customer where it is kept.

It is a kind of field, on top of [the records made apps share](made-app-records.md). That page says how apps find each other, how the person
chooses them, and what is never shared.

## The field

```json
{ "jobs": { "title": "what", "fields": { "what": "text!", "customer": "record: customer" } } }
```

- `record: <kind>` names what it looks for; `record!: <kind>` when it must be filled in. The kind is one word, read as everywhere else
  (`clients` is `customer`).
- **What is kept** is `{ "ref": "<app>/<set>/<id>", "name": "Birch Dental" }`, or `null`. With `ref` empty it is only a name, typed by a person
  who has no such app or whose app does not have it yet.
- **The name shown is the one the other app has now**, when it can be read. Looking never writes: the kept name changes when the record is
  saved again. So a shared list has no edits nobody made, and still reads with the other app gone.
- A name typed or brought in links by itself when exactly one record has that name.

## What a person sees

- **In a form** the field is a button. It opens a lookup: the names with two of their details, found by any word, with the arrow keys and
  Enter. A name that is not there can be kept as only a name. "Take it off" empties the field.
- **On a record** the name is a link to a small window with the details, and **Open in Clients**.
- **In the lists**, the board, the search and the widget it reads as the name.

What the window says when there are no details:

| | It says | It offers |
| --- | --- | --- |
| Nothing chosen yet | Choose which app your customers come from. | Look in Clients, or Choose an app |
| Mini's question is open | Mini asks you first. Once you allow it, they show here. | |
| The person said no | You have not let this app look in Clients. | Allow… |
| The record is not there | It is not in Clients here. It was removed, or a teammate keeps it and has not shared it. | |
| The app is off or gone | Clients is not here any more, or no longer keeps customers. | |

**In a shared app** each person looks with their own Mini. A teammate sees the kept name at once; the details show when they have the other
app, may see that record there, and said yes to Mini's question themselves. Nobody sees through a link what they could not see before.

## Calling it from an app's own page

The runtime's forms and blocks do all of this. A page that draws its own rows has, on `mini.records("customer")`:

| | |
| --- | --- |
| `pick(now)` | Opens the lookup. Gives `{ ref, name }`, `null` for taken off, `undefined` for closed. |
| `at(value)` | `{ state, name, appName, row?, says }`, with `state` one of `here`, `looking`, `away`, `gone`, `asks`, `name`. |
| `show(value)` | Opens the window with the details. |
| `open(value)` | Opens the record in its app. Gives `""`, or the sentence that says why not. |

## Opening it

`open` sends the intent `show.record` with `{ set, id }`, `to` the app in the `ref`. Every made app with tables declares it with its view, and
opens that record's page, or its own form when it has no pages. No permission is asked for or given:

- Mini's shell takes it **only for the app named in `to`**. Another app that takes such records has records of its own, so it is never offered
  in its place.
- It opens at once only right after a press in the sending app. Without one, Mini asks.
- The receiving app checks the set and the id against its own tables. It only shows the record; nothing is made or changed.

The window opens beside the app, or as a second tab where there is no room.

## The Agent and other apps

An action of a made app takes the field as a name, or as a ref in `<field>Ref`, and gives both. When two records have the name, the action
changes nothing and says which refs there are.

## Making one without writing code

- **Start with your own list**: "From another app" is one of the kinds of field.
- **Fields**, on an app that is there already: the same kind, with what it finds. What it finds stays as it was once the field is kept,
  because the kept refs point there.

## Limits

One record in a field. The lookup shows the first 50 that fit and what the shared records give, 500 from an app. Details are what the other
app shares, so never long texts, files, or fields that look personal.

## Code

`apps/builder/src/core/app/sharedRecordLinks.ts` (the part of the handle and its windows), `records.ts` and `keeps.ts` (the field),
`openRecord.ts` (the receiving side), `core/fieldRows.ts` (the Fields panel), `core/ready/own.ts` (own list);
`ui/shell/src/frame/IntentChooser.tsx` and `state/intents.ts`. Tests: `apps/builder/test/app-record-links.test.ts`,
`app-open-record.test.ts`, `ui/shell/src/frame/intentChooser.madeAppRecords.ui.test.ts`.
