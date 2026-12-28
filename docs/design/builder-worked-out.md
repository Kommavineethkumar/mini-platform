# Builder: a field that works itself out

"Total = Price times Amount", "Left = Stock minus Sold", "Days left = today days until Due", "Due = Terms days after Sent", "Full name = First
joined with Last". People
keep these by hand in a spreadsheet and ask a model for them in an app. In **Edit › Fields** a new field can be of the kind **Worked out**.

A number that names a record (INV-0042) is given, not worked out: see [builder-record-numbers.md](builder-record-numbers.md).

## In the app

- Under its name: a side, a word, a side, all three picked. A side is a field, `A number` or `Today`; the words are plus, minus, times,
  divided by, days until, days after, days before, months after, joined with. A picker offers only what goes together. There is nothing to type but a number, so no formula to learn.
- Under that, an example with a record of the preview: "For example: 4 × 12.5 = 50" (`core/workExample.ts`). `Done` folds it to
  "Price times Amount".
- One may use another. Two that need each other say so at both, and cannot be kept.
- A new name of a field it uses changes nothing. A field that is used cannot be hidden; the menu says by what.
- It shows wherever the others do: under a name in a list (the first two), on the record's page, in search, in Mini's search, in the
  spreadsheet Records saves, and in what other apps and the Agent read, who can also sort and filter by it. It is not in a form.

## In the declaration

`"total": "worked: price times amount"` in `fields`: two sides and one of the nine words, in that shape and no other (`core/app/worked.ts`).
It is taken apart once, when the page is read; what does not fit is a sentence for the model and the field is left out. A `TableField`
then has `works`, and `type` is what comes of it (number, text or date), so whatever shows, sorts or describes a field needs to know nothing new.
Whatever **sets** fields passes over one that has `works`.

## The sum

`recordTools().work` (`core/app/records.ts`), the one place, serialised into the page, the worker, jobs and tools. It switches on the word:
nothing is ever evaluated.

- **Never kept.** It is filled in as a record is handed out. A value found under its name in a record is dropped, and one that is given
  by the Agent, an import or another app is refused in words. A copy of everything does not hold it.
- **Days and months from a day**: a number first, a date second ("30 days after sent"). A month after January 31 is the last day of
  February. A part of a day is rounded, and a time of day does not count.
- **Empty stays empty**: a side that is empty, a division by zero and what is too large all give empty. Joining gives the side that is
  there, so a person with one name still has a name.
- **No dust**: a sum has no more decimals than its sides (0.1 + 0.2 = 0.3). What never ends is rounded to two decimals (four digits below 1)
  only as it is shown, so 1000 divided by 3, times 3, is 1000.
- **It says why.** `unworked` gives the reason in a few words: "Price and amount are empty", "Amount is 0, and nothing can be divided by 0",
  "The answer is too large", "That date is too far away". It names the fields people fill in, however deep the sum goes. The record's page, the
  table in Records, Builder's Data and the example in Fields show it in place of the empty answer. An export leaves the cell empty.
- Days are counted by the calendar of the computer that reads it, so "today" is right each time an app asks, not each time it is saved.

## A total of many

Never kept either, and never sent: each device adds up the records it holds, so it follows every change, also one made offline, and
nobody gets a number made of records they may not see.

- `recordTools().total(field, list)`: sum, average, lowest, highest, how many have a number and how many have none. No dust, also not after
  ten thousand of them. `totalWords` says it: "1,240 (2 have no price)", "No price yet", "Too large to add up".
- `adding(table, field)`: whether adding up means anything. A rating, days left and the price of one are averaged; a year or a number that
  is a name has no line. Whole words of the field's name decide, the same ones for the reports.
- **In Records, Look after many at once**: a line under the numbers, for the ticked records, else for those the search left. A menu in it
  says Total, Average, Lowest or Highest. It is there from two records on.
- **On a record's page**: under the records that belong to it, what they come to ("Cost: 250.3"). A printed table ends in a line of totals.
- **For an app's own script**, in the page and in a job: `orders.total("total", list)` and `orders.reason(order, "total")`; and
  `finder(…, { total: "value" })` says under the search what the shown ones come to. In an app in another language the finder has
  its words in that language (`words.ts`), and `text` is the number alone.
- **Why there is none, in the app's language**: `core/app/workWords.ts` has the sentences ("Noch kein Wert: Betrag") in the languages of
  `words.ts`. `recordTools` gets the ones of the app's own language as the page, the worker or a job is put together, so the app's page, the
  window of one record, the Records table and `reason` say the same. In a language without a list they show the names of what is empty and a dash.

## Safe changes

- A field that people typed in never becomes a worked-out one by hand, or the other way round: what they typed would be lost. A model that
  does it is caught by Publish (`core/app/keeps.ts`). A new one does not take the name of such a field either.
- A teammate's Builder from before this leaves the field out and shows the rest.

## Not done

- It cannot name a record, link or be unique. A side from a linked record (what the lines of an
  order come to, as a field of the order), and a choice of decimals or currency are not there.
- "Start with your own list" does not offer it: it is in Fields a moment later.
- An app made before this shows it on the record's page and in search, but not in its lists: its own script draws those.
