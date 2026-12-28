# Lists and numbers from the team's apps on a project's page

"From the team's apps" on a project's Home in Portal: a list or a number from an app the team made in Builder, as it is now, so nobody has
to open the app to see where things stand.

## What a person meets

- **Add** opens one dialog: the app (asked only when there is more than one), then its lists and numbers. One press puts it on the page.
- **Lists:** open records (late ones first), upcoming ones, the newest, and how many stand where. **Numbers:** open, all, those with one
  choice, and a number field added up. Which of them an app can fill is read from what it declares, in the app's own words
  (`pinOffers`, `ui/shell/src/state/projectPinsModel.ts`). Fields about a person's pay, health or how to reach them are not offered.
- A record opens in its app, a card's name opens the app. Taking one off has an Undo.
- Up to 8 on a page. A project that is closed keeps what it has and offers nothing new.
- With nothing pinned, the section is there only for somebody who may add something.

## How it is kept

A pin is an entry in the app's own shared room `<key>.pins`, in the workspace the app shares its records with: `{v, project, table, show,
field?, choice?}`. It says what to show. No title, date, number or name from a record is in it, and nothing is copied to the project.
Its id is worked out from the project and what it shows, so two people who add the same thing make one card.

What it shows is worked out in each person's own window from the app's records, all of them, each time one changes
(`ui/shell/src/state/projectPins.ts`, on the same reads and events as `mini.appRecords`).

## Who sees it, who may change it

| Person | What they get |
|---|---|
| has no access to the app's records | nothing: the Portal gives them neither the pins nor the records, and the page does not say that there is something |
| may look at the app's records | the cards, no buttons |
| may add records | the cards; may add one, and take off their own |
| may change records | the cards; may add one and take off any |
| views the project, or is a guest in it | the cards their access to the app allows, no buttons |
| is in another workspace that the project is shared with | the pins of apps in their own workspace only |

The levels are the Portal's (`crates/mini-portal/src/service/collab_roles.rs` holds every `<key>.*` room of a made app to them), so the
window does not decide who may read. Only Portal is answered (`PAGES`), only for a project in the person's own list, and it is still
refused the records themselves (`mini.appRecords`): it gets the first five titles of a list, or a number.

## When something is wrong

Offline: the cards stay as they were and say so. An app that stopped sharing, or was removed from the workspace: its cards are gone, and
are back when it shares again. A field the app renamed is followed; one it dropped leaves a card that says so and can be taken off.
