# Builder: templates for records in made apps

A team fills in the same form with nearly the same values again and again: a laptop for a new starter, the monthly invoice of one
client, the usual kind of request. Values can now be kept under a name, and a new record started from them, by the person alone or by
everyone who shares the records.

## What a person sees

- **Save as template** stands small at the foot of a form, for a new record and for one that is there. It opens a window with a name,
  who it is for (**Only me**, picked at first, or **Everyone in Office**), and a list of the fields with what each holds. What is
  ticked goes in, so nothing is kept that was not seen.
- Once there is a template, a new record's form begins with **Start from**: Blank, Yours, The team's. Picking one fills the form in
  and says which fields it filled. Nothing is added until Save, and the draft of the form is kept as always.
- What the person typed stays, and so does what the app gave the form (the client whose page **New invoice** was pressed on). Picking
  another template takes back only what the one before filled in; Blank takes back all of it.
- **Edit template** stands beside the one picked, for whoever may change it. It takes what the form holds now, renames, changes who it is
  for, or removes it. **Undo** then stands beside **Save as template**, since the page behind the form can't be reached.
- One's own templates are on one's other computers too, once **Use on my other computers** is on (`builder-own-devices.md`).

Someone who may only look sees none of this.

## What goes in

| | |
| --- | --- |
| A day | As days from the day the record is made: "in 14 days" stays that. From a record that is there, counted from when it was added. One that lies before is left out |
| A choice, a link, a number, text, yes or no | As it is. A link whose record is gone, or a choice that is not there any more, is passed over |
| A record of another app | Its name and where it is, as in the record |
| A file, and a field no two records may share | Never: they belong to one record |

Not ticked at first: the name of a record that is there, and what every new one starts with anyway (the table's `defaults`).

## Where it is

`fields` (`core/app/blocks.ts`) draws every form Mini makes, so the editor, the ready-made apps and a form of the app's own all have it,
and the model is told nothing. A form with fewer than three fields has none. `fields(el, table, values, skip, given)`: `given` says which
of the values somebody asked for, where the app adds some of its own; left out, it is all of them.

- **`mini.starts(table)`** is `viewKeeper` of the [saved views](builder-app-views.md) with a place of its own, `app:starts:<table>`, and the
  same limits: 30 of one's own for a table, 60 of the team's, 4,000 characters each.
- **`miniStarts`** (`core/app/starts.ts`) is what is drawn. `miniNamed` (`core/app/views.ts`), the window with the name, is one for both.
- The team's are in one room of the shared records, `<key>.starts`, through `teamKept`. The Portal holds it to the levels of the records:
  who may add makes and changes their own, who may edit changes any. They end with the sharing.
- A field is kept under its first name and read under today's, like in a view, so a template outlives a new version of the app.
  Where the field is of another kind by now, or in the version a teammate has, it takes what it can hold: a link to a record of another
  app is its name in a line of text, and a typed name in a field for such a link. The rest is left empty.
- One's own go along to [one's other computers](builder-own-devices.md), put together one by one.
- A teammate whose app is from before templates sees none and takes none away. They are there once the app is updated.
- A linked record in a template that was joined into another is the one that stayed. What is kept is not written over, so Undo needs nothing.

## Not there

- A template does not make a record by itself, or on a schedule: that is what records that come back are for.
- Mini's own window for a record (`openRecord.ts`) opens what is there and starts nothing, so it has no **Save as template**.
