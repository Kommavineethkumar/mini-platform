# Builder: forms in made apps

A form in an app Builder made took anything of the right type, started empty, and lost what was typed when its window closed. Now the
app says once, beside its fields, what fits and what a new record starts with, and every form keeps what was typed until it is saved.
The code is in `apps/builder/src/core/app/`: `fieldRules.ts` reads and says the rules, `drafts.ts` keeps the drafts, `fields` in
`blocks.ts` is the form, `editor` in `everyday.ts` its dialog, and `openRecord.ts` Mini's own window of a record.

## What fits and what a record starts with

Two more objects in a table's declaration (`builder-app-records.md`), both optional:

```json
"checks":   { "rating": "1 to 5", "hours": "more than 0", "end": "start or later", "what": "3 to 20 characters" },
"defaults": { "start": "today", "end": "in 7 days", "owner": "me", "client": "last", "stage": "Planned", "hours": 2 }
```

- **checks:** `1 to 5`, `0 or more`, `100 or less`, `at least 1`, `at most 10`, `more than 0`, `less than 10`, `after start`,
  `not before start`, `today or later`. A side is a number, `today`, `now` or another field of the same sort. A text has
  a number of characters. A form that cannot be read is reported to the model with the ones that can, like a wrong type.
- **defaults:** a number, a word, `true`, `today`, `now`, `in 7 days`; `me` (the person's name in the workspace) and `last` (as in the
  record made last). A unique field, a file and a field that is worked out have none.
- A rule of the app's own that these cannot say stays in `check` of `editor()`.

One set of words says what is wrong, in the form, in the page's own calls and to the Agent: "The end cannot be before the start." A
check is made only of what a save changes. A record from before the check was there, or that came in with a list, holds up no other
change; a list that is brought in is not checked, so nothing is left out of it. An Undo may put back what a check of today would refuse,
because the record had it a moment ago. A row of a spreadsheet that says nothing for a choice gets the one a new record starts with;
a date is never guessed.

The Agent, a job and Mini's search bar add a record with the same defaults, except `last` and `me`: those are for a person, who sees
them in the form before saving. A field that must be given and has one of those two still has to be given there.

## A record from before a rule

An app that changes asks for more than its older records have: a phone that must be given now, a weight that is a number and no longer
words, one stage fewer. Such a record opens, and is saved with whatever else is changed on it.

- **Beside each field** a quiet line says what to put there: "Give the phone of the visit.", "The weight must be a number. It was “12 kg”
  before." It is no fault, so it is not marked as one. It goes while something else stands in the field, which is then held to the
  rules, and is back when the field is as it was. One line above the fields says that all of it can stay as it is.
- **Only what is another value is looked at,** in the page, to the Agent and in jobs. An app's own form that hands back the whole record is
  taken, with an address that never was one or a client that was removed.
- **An Undo puts back what was there,** also an empty field that must be given, and the words that stood beside a number.
- `mini.table("visits").older(id)` says it to the page: `{ phone: { message, was } }`. A day that has passed since, a file and
  a record that was removed are not in it: nobody has to mend those. The forms call it themselves, so the model is not told of it.

## While somebody fills it in

- Nothing is said of a field before the person has typed in it and left it. Once something is said, it goes as soon as it is right,
  also when it was the other of two fields that changed. Text that is getting too long is said while typing.
- What is wrong stands under its field and is read out with it (`aria-describedby`, `aria-invalid`). Save marks every field that is wrong
  and goes to the first; with more than one, a line beside Save says how many.
- A line that comes in while a button is being pressed would move the button, so it waits until the press is over.
- Half a date is said to be half a date. An address without `https://` gets it.
- A new record with one record to belong to, and that must be given, has it chosen.
- A card moved on a board or in a calendar to where a check does not let it stays, and the reason is said at the bottom of the page.

## Drafts

What was typed and not saved is there again when the form opens: "Your draft from 14:05 is back. Only you see it." with **Start over**,
which can be undone. Save ends it. Cancel ends it too, with Undo. Escape, closing the window or a crash do not.

- A draft holds only the fields the person changed. When somebody else changed one of those meanwhile, the form says so under it and
  what is there now; every other field shows the record as it is.
- There is one for each record, and for a new record one for each thing it is started from (the client it is for).
- **It is private to the person.** It is kept in the app's own storage on this computer, under `df:<table>:<record>`. It is no
  record: it is not shared with the workspace, not in an export or a copy, and no action, job or other app reads it. A file chosen in a
  draft is kept here with it and goes out only once a record that names it is saved.
- At most 40, and one that nobody came back to for 30 days goes. One goes with its record.
- A form the model wrote without `fields()` or `editor()` has none.

Pages Mini composed (`core/ready`) use the same form, so theirs have drafts too. Fields changed by hand (`core/fieldsEdit.ts`) keep the
checks and defaults that still fit.

Tests: `apps/builder/test/app-forms.test.ts`, `app-open-record.test.ts`.
