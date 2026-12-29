# Links between items

A bill, the note about it and the day it is paid are one thing to a person and three things in three apps. A link puts them together:
open one and the others are a press away, and an assistant that is asked about the bill finds the note.

There is one kind of link. It has no name and no type, and it leads both ways. Mini remembers which of the two it was made at, only to say
"Linked from" at the other.

## How an item is named

By its app and its key, written as the address Mini already had for a team's items (`sdk/types/itemLink.ts`,
[Links to an item](collaboration-framework.md#links-to-an-item)):

```
mini://open?app=dev.mini.bills&item=mine%3Ab_123
mini://open?app=dev.mini.notes&item=n_42&ws=ws_1&prj=prj_1
```

| Key | Whose it is | Who it opens for |
| --- | --- | --- |
| `mine:<id>` | The person's own: their bill, their note on this device, their Only me event. `<id>` is the one the app's own actions give. | This person, in the workspace it is in. For anybody else it opens the app, which says that the item is not there. |
| anything else | The team's: the key the app gives to `mini.shared.show`. The link then says the workspace and project. | Whoever may open it there. |

A link never holds a title. Make and read one with `itemLink` and `parseItemLink`, `mineKey` and `mineId`; never by hand.

**For another feature that needs to point at an item** (a plan for the day, a change across apps, a search result): keep `{ app, key }`,
show the item with its app's answer below, and open it with the link or `mini.shared.openItem({ app, key })`. Do not add a second address.

## What is kept, and where

Platform tools keeps pairs of `{ app, key }` in its own storage, for each workspace, on this computer (`apps/platform/src/linkedItems.ts`).
No title, no text; the first of a pair is the item the link was made at. The items are not touched, and their apps are not told that they were linked.

These links are the person's own. A teammate does not see them, also not between two items of the team. To give a teammate a link, there is
"Copy link".

## What is said of an item

Its own app is asked, each time, through one read-only action, `<ns>.linked.items.v1`
([how an app takes part](../../developer/linked-items.md)). So a renamed bill has its new name at once, and each app applies its own rules.

- **Deleted, or not this reader's to see:** "This item is gone, or you can’t open it." The same words for both, with the app's name and
  nothing else: no key, no title. An app must leave out a key it will not name, never say why.
- **The app did not answer in 4 seconds, or is not here:** it says that, since the item may be fine. With `late: true` for one that was
  slow, and "Try again" in the sheet.
- **Renamed:** the name is asked for each time, and again when something is done in that app while the sheet is open.
- **The preview** is how it stands (`state`) and up to four plain things (`facts`), as its app says them. An app that gives none has its name,
  its kind and its `detail` shown, as before.
- **The link stays** until the person takes it away, so an item that is put back from Trash is linked again.

An assistant stays an assistant on the way: the host calls each app as the agent that asked, and the app gives it no more than its other
actions do. Schedule leaves out Only me events unless the person lets Chat read those, and holds a run that nobody is in to the setting
for recipes and routines (`unattended`). An assistant can't link to an item it may not see, and is told the same as for one that never was.
Another app gets no answer from `platform.items.*` or from a provider: it would learn names it may not read.

## For people

- **Linked items** in a view's options, and "Linked items of Rent" in the command bar, for an item its app named with
  `mini.shared.linkable`. An app's own button opens the same sheet with `mini.shared.showLinked()`, and hears nothing of what is in it.
  Beside the view's name a small count shows once something is linked.
- The sheet lists them: a press opens one in its app, and the cross takes the link away, with Undo, and "Details" folds out its preview.
  **Linked from** has those whose link was made at the other item.
- **Link an item** is the picker: it searches every app that takes part, groups what it found by app, shows a preview of the row the keyboard
  or the pointer is on, and says which apps did not answer. Before anything is typed it tries the longest word of the item's own name.
- Code: `ui/shell/src/state/linkedItems.ts`, `ui/shell/src/frame/LinkedItems.tsx`, `LinkedButton.tsx`, and for any other place that has to choose or show an
  item, `ItemPicker.tsx` and `ItemPreview.tsx`.

## For agents

| Action | What it does |
| --- | --- |
| `platform.items.linked.v1` | What one item is linked to, each with its name, what it is, and a link that opens it. Takes a link, or `app` and `id`. |
| `platform.items.find.v1` | Items by a word or two of their names, across the apps that take part. |
| `platform.items.link.v1` | Links one item to 1 to 10 others. Once is enough: a second time changes nothing. Answers with an `undo`. |
| `platform.items.unlink.v1` | Takes links away by their ids. |

Reads are `none`; the two changes are `local`, since nobody else sees them and they are taken back with one press. The id an app's own
action gave (`bills.add.v1` → `bill.id`) works as `id`: the agent does not have to know about `mine:`, or about the word some apps put in
front of a team's id (`task:9` can be asked for as `9`; `meansKey`). An id never leads to something of the person's own unless it says `mine:`
or the person's own was looked for first.

## In reports, notes and receipts

The marks in a report ([agent-reports.md](agent-reports.md)) and "Open Bills" under a saved receipt lead to the exact entry with the same key.
Any `mini://open?app=…&item=…` link in a note does too.

## Which apps take part

| App | Items | Kept from an assistant |
| --- | --- | --- |
| Bills, Belongings, Chores, Cookbook | The person's own bills, things, chores and dishes, and the team's | |
| Notes | Notes on this device; in a team's place also the team's, from this device's copy | |
| Schedule | Events, also shared ones | Only me events, unless Chat may read them |
| Trips | The person's own trips, with the same key before, while and after they are shared, and the trips teammates share | |
| Board | Tasks: the person's own, or a team's | |
| Canvas | Boards | All of them |
| Reader, Articles | Documents, saved articles | All of them |
| Tables | The tables a team shares, not files on this computer | All of them |
| Habits, Flashcards, Recipes | Habits, decks, recipes with their routines and results, also a team's | A team's |
| Watch and read | Titles: films, series, books, podcasts and games | |
| QR codes | Saved codes, by name and kind, never what is in one | |
| Shared costs | Groups, and costs of the person's own groups | |
| Spending, Invoices, Countdowns, Vehicles, Workouts, Keep in touch | The person's own | |

Bills, Board, Chores, Countdowns, Schedule, Trips and Watch and read give a preview too.

A shared record of an app the team made can be linked here too, by the name everyone there may see. Its sheet also has the notes that mention
it ([made-app-links](made-app-links.md)).

An app gives an assistant no more here than its other actions do, which is why some give it nothing.

**People** takes no part: what it holds about somebody stays in that app until its owner decides otherwise.

## Known limits

- An item and what it is linked to must be in the same workspace or project.
- When somebody else ends the sharing of a trip, a link that leads to the team's copy says that it is gone. The owner's own link still works.
- Links do not go to another computer, and are not in a team's room.
- An app that is not here keeps its links. They show again when it is back.
