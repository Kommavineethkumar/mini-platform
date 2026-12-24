# Builder: going on with an app after it is published

An app is not finished when it is published: people use it, and then they need more from it. This page is how the person who made
an app gets back to where it is made, works on the next version while everyone goes on using the one they have, and gives it to
them without losing what they put in. Giving an app to people the first time is `builder-share.md`.

## What happened before

Tried on 2026-12-24 in Mini's real window, with three people, for an app added to one Mini, one shared in a workspace and one sent
as a file.

| | Already worked | Did not |
| --- | --- | --- |
| The way back | Builder › Apps, in the same workspace | Nothing on the app itself led to Builder, except its name and icon. From another workspace there was no way at all |
| The next version | The app people have stays as it is while the next one is made | Builder did not say which version they have, or what is new since |
| An update | The app keeps its id and its records, asks again for new access, and people it is shared with are offered it | A field that was renamed or taken away took what people had put in it out of sight, with no word before. Files kept in it were deleted a day later |
| Going back | Undo, then publish | After Undo and another change the published version was gone |
| The Agent | It could make a new app | It could not ask for a change to one that exists |

## The way it goes

1. **Change in Builder**, in the menu of the app and in its Library settings. It opens the app where it is made, also from another
   workspace. The Builder that is on screen takes it, so there are not two on one app.
2. **The next version is apart.** The header says "Version 3, version 2 is published" while another version is on screen than the one
   people have, and the chat marks that one **Published**. Nothing changes for anyone until Publish or Share.
3. **Publish says what is new since then**, in the words the person asked in.
4. **What people would stop seeing is said first.** When a list or a field that people may have put something in is not in the new
   version, or changes its kind (words to a number), Publish and Share name it and offer **Ask Builder to keep it**, which writes the ask in the chat box. **Update anyway** goes on.
5. **People are offered the update** as before: Mini asks again only for access that is new, and the times they gave its daily work,
   and whether it is on, stay as they set them.
6. **What people are told.** Share asks what is new before the next version goes to people who have an earlier one. The box starts with what
   the app keeps now that it did not, or what is new on its page, and shows only to its maker what they asked for since. The words go in the
   package (`core/app/news.ts`). Someone who used an earlier version reads them once, in one line at the top of the app, until they press
   **Got it**; who missed versions reads up to three notes. A person who is new to the app is told nothing, and its maker does not learn who read
   what. Which version a person read of is kept in the app's own storage, so an app that keeps nothing tells nothing. The words are not part
   of what makes a version new: one that was only added here goes out under the same number with them. Once a version was given to someone,
   or waits for an admin who was asked, its number stands for exactly that package, and other words make a new version. What the maker wrote is
   kept until a version goes out with it. After an earlier version was put back, the notes of what was taken out are left behind.
7. **Earlier versions**, in Publish, lists the last eight that went out, with when and where. **Put back** puts one on screen as a new
   version, whatever the chat did since; Undo takes it back. It still has to be published, and goes out as the newest version, so
   everyone who has the app is offered it.

## What is kept, and where

- **Records are never changed by an update.** A field a version does not know stays in the record, and shows again in a version that has
  it. That is why the words are "hidden, not deleted", and why an earlier version put back shows everything. The clean-up of files no
  record names (`core/app/files.ts`) reads all of a record, also what the app no longer declares, and waits while there are records
  of a list it does not know.
- **What went out is in the draft** (`Draft.sent`, `core/published.ts`): the version, the change it was made from, and where it went (this
  Mini, shared, a file). Never to whom: Builder is told where by Mini and nothing more. The pages of those versions are dropped last when the
  draft gets big, and the newest never is.
- **Which workspace an app was made in** is noted by Mini on this device (`ui/shell/src/state/builderHook.ts`), when Builder hands the
  app over. An app published before this has no note, and is looked for in the open workspace.
- **Two Builder views on one app:** a view that was out of sight reads the app again when it is shown, so it does not go on from an old copy.

## What an agent can do

`builder.apps.list.v1` lists the apps made here with the version on screen and whether it is the published one. `builder.app.change.v1`
leaves the words of a change for one of them. The person finds them in the chat box, reads them and sends them. An agent never
builds, publishes or shares by this, as D31 says.

## Not done

- A new field that a person must fill in is not checked against the records that lack it.
- An app opened on another computer: its chat and versions stay on the one it was made on. A copy of it is not a way to go on with it.
