# Builder: labels on the records of made apps

Every team has words it sorts work by that no app was made with a field for: Rush, Waiting for parts, Ask Mia. A person can now put such a
word on any record of a made app, and it looks the same in each of the team's apps and on its Board.

## What a person sees

- In a record's form, below its fields: **Labels**, with what is on the record and **Add a label**. Pressing it opens a box to type in and
  the labels this app already uses. Enter or a comma adds one. Each has a × to take it off. Nothing is kept until Save, like any field.
- In a list and on a board, the labels stand under the record's words.
- Once a list has labels, its bar has one more choice, **Labels**, and Search finds their words too. A saved view keeps the choice.
- What was changed shows labels like a field, and can put them back.
- With no labels anywhere, a list looks as it did. A form has one quiet button more.
- Somebody who may only look sees the labels and nothing to press.

## One word, one colour

The colour is worked out from the word, by the rule the Board has (`toneOf` in ui/kit, `labelKind` for "Bug", "Waiting", "Done" and the like). So the
same word is the same colour for everybody and in every app, with no list to set up, share or keep in step. The test holds the rules
together. The colour never says anything alone: the word is always written on it, in ink that can be read by day and by night.

A label is at most 24 characters and a record has at most 8: the Board's own limits.

## How it works

`core/app/labels.ts` has all of it.

- A record keeps its labels in itself, under `~:labels`, beside its fields. What starts with `~` is never handed to the app, so no app has
  to know of them, and an app made earlier gets them when it is published or updated again. Every other change keeps them.
- They follow the record: who may change it may label it, who cannot see it cannot see its labels, and they are in its copies and backups.
- `mini.labels` answers for the blocks: `of(id)`, `used()`, `hue(word)`.
- A form gives what it put on and took off, not the whole list. Two people who label one record at once both keep what they did. With no
  connection the same is worked out when it is back (`takeApart` in sdk/js/src/teamJoin.ts), and nobody is asked.
- `fields`, `longList`, `board`, `finder` and the lists of ready-made apps show them by themselves. The model writes nothing for it and is told
  nothing of it. A list that an app draws all by itself shows none.

## Not there yet

Labelling several records at once, Mini's own windows for one record and for all records, a label carried along when a record becomes a task
on the Board, suggesting the labels of the team's other apps, and renaming a label everywhere.
