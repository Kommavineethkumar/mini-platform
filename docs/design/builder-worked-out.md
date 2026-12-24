# Builder: a field that works itself out

"Total = Price times Amount", "Left = Stock minus Sold", "Days left = today days until Due", "Full name = First joined with Last". People
keep these by hand in a spreadsheet and ask a model for them in an app. In **Edit › Fields** a new field can be of the kind **Worked out**.

## In the app

- Under its name: a side, a word, a side, all three picked. A side is a field, `A number` or `Today`; the words are plus, minus, times,
  divided by, days until, joined with. A picker offers only what goes together. There is nothing to type but a number, so no formula to learn.
- Under that, an example with a record of the preview: "For example: 4 × 12.5 = 50" (`core/workExample.ts`). `Done` folds it to
  "Price times Amount".
- One may use another. Two that need each other say so at both, and cannot be kept.
- A new name of a field it uses changes nothing. A field that is used cannot be hidden; the menu says by what.
- It shows wherever the others do: under a name in a list (the first two), on the record's page, in search, in Mini's search, in the
  spreadsheet Records saves, and in what other apps and the Agent read, who can also sort and filter by it. It is not in a form.

## In the declaration

`"total": "worked: price times amount"` in `fields`: two sides and one of the six words, in that shape and no other (`core/app/worked.ts`).
It is taken apart once, when the page is read; what does not fit is a sentence for the model and the field is left out. A `TableField`
then has `works`, and `type` is what comes of it (number or text), so whatever shows, sorts or describes a field needs to know nothing new.
Whatever **sets** fields passes over one that has `works`.

## The sum

`recordTools().work` (`core/app/records.ts`), the one place, serialised into the page, the worker, jobs and tools. It switches on the word:
nothing is ever evaluated.

- **Never kept.** It is filled in as a record is handed out. A value found under its name in a record is dropped, and one that is given
  by the Agent, an import or another app is refused in words. A copy of everything does not hold it.
- **Empty stays empty**: a side that is empty, a division by zero and what is too large all give empty. Joining gives the side that is
  there, so a person with one name still has a name.
- **No dust**: a sum has no more decimals than its sides (0.1 + 0.2 = 0.3). What never ends is rounded to two decimals (four digits below 1)
  only as it is shown, so 1000 divided by 3, times 3, is 1000.
- Days are counted by the calendar of the computer that reads it, so "today" is right each time an app asks, not each time it is saved.
- Sums over many records (a total of all orders) are not this: a view works them out.

## Safe changes

- A field that people typed in never becomes a worked-out one by hand, or the other way round: what they typed would be lost. A model that
  does it is caught by Publish (`core/app/keeps.ts`). A new one does not take the name of such a field either.
- A teammate's Builder from before this leaves the field out and shows the rest.

## Not done

- It cannot name a record, link or be unique. "Date plus days", a side from a linked record, and a choice of decimals or currency are not there.
- "Start with your own list" does not offer it: it is in Fields a moment later.
- An app made before this shows it on the record's page and in search, but not in its lists: its own script draws those.
