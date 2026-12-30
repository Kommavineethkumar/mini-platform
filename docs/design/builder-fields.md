# Builder: what an app keeps, changed by hand

"Add a phone number" and "our stages are called something else" are what people ask of an app first. They needed a model, and a wait.
**Fields** does it by hand, at once, for an app whose page Mini composed: a ready-made one, one made from a spreadsheet, and one made from
a list of one's own.

## In the app

- **Edit › Fields** opens a panel beside the app (over it in a narrow window). `Change` under "What it keeps" in About this app, and a list
  under the map, open it at that list.
- Each field is a line: its name, its kind in plain words, and More (its place, `Must be filled in`, `No two the same`, `Hide`). A choice has
  its words under it. Alt with the arrow keys moves the line or the word that has the keyboard; Enter goes to the next one.
- The kind of a new line follows what its name says as it is typed (`Next watering date` is a date, `Price` a number; `core/kindFromName.ts`),
  until the person picks one. The first line stays text: each one is called by it.
- The app runs with the changes as they are made, so its form can be tried. **Keep** makes all of them one step in the chat, with Undo;
  **Cancel** puts the app back. Another tool waits until one of the two is pressed.
- A field the app's own script reads keeps its kind, or one that reads the same (text to long text). One that was added by hand can be any kind.
- A new field can be **worked out** from others: "Price times Amount" ([builder-worked-out](builder-worked-out.md)).
- What names a record, joins two lists, has a screen go by it, is set by a tick, or must always be there for the app stays, and the menu says so.
  So does a word that the app sets by itself ("To check", once something is fixed). It can have another word.

- **Your other apps can use these**: a switch under the fields of a list, with what another app would get of it. It is in the declaration alone
  (`"shareData": false`), so it also works in an app whose script draws its fields itself ([made-app-records](made-app-records.md)).

- **What happens by itself**: what a record gets when it reaches a stage ([builder-app-records](builder-app-records.md)), in words, each with
  `Remove`. It is in the declaration alone too, so it works for any app. Another one is asked for in the chat.

## What happens to what people put in

| Change | In the declaration (`data-mini-tables`) | Records |
| --- | --- | --- |
| A new name | `"labels": { "phone": "Mobile" }`: the field keeps its name in the records | Nothing changes |
| A word of a choice typed over | the new word, and `"was": { "stage": { "Talking": "In talks" } }` | One that says the old word is read with the new one, in the page, the worker and the jobs, and is saved with it when it changes next |
| A field taken away | `"hidden": ["company"]` | They keep it. The app reads it as empty, nothing else sees it, and `Show again` brings all of it back. Undo of a removed record puts it back whole |
| A new field | the field, and `"added": ["birthday"]` | Empty on the ones that are there |

- **No record is ever rewritten**, so an earlier version put back, a teammate with the version before, and Undo in Builder all work.
- A new field never takes the name of one that an earlier version had with another kind.
- A word that another one was called before is refused: records may still say it, and would change places.
- When people have the app already, the panel says what they would stop seeing in the words Publish uses (`core/app/keeps.ts`).

## How

- `core/fieldsEdit.ts` changes the declaration in the page that is there and writes the block again. What a model, Edit text and Style did
  to the page stays. The composed script has no list of fields of its own: `tableFields()` (a part Mini adds to the page, `app/blocks.ts`)
  reads the declaration, so record pages, filters, boards, search and the form follow it.
- **A choice's word is also in the script** (`r.status !== "Done"`, the order of a list, a colour). `followWord` changes it there. When another
  choice has the same word it changes only what stands beside the field's name, and refuses when that does not settle it.
- **A page is changed by hand only while it still draws its fields that way** (`DRAWS`). For any other page with tables, the panel writes the
  same change as sentences in the chat box, for the person to read and send. With no model it is not offered there.

## Start with your own list

On Start, beside the ready-made apps and the spreadsheet: what it is a list of, and three lines for what to keep. `Make the app` opens it at
once with `ownApp` (`core/ready/own.ts`), which picks the views those fields are good for. "Plants I water" is an app of that name about plants
(`core/ownList.ts`). The lines are the same `ui/FieldRows.tsx` as in the panel.

## Not done

- A new list, a link between two lists, and new words for "one" and "many" of a list still need asking.
- An app composed before this keeps its old script, so its fields are changed by asking.
- A new field shows on the record's page, in the form, in search and, for a choice, as a filter; not in the second line of a list.
