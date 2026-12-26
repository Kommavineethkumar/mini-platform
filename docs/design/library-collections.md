# Collections in the Library

A person comes with something to do ("run the home", "plan a trip"), not with the name of an app. A collection is a few apps that are good
together for one such thing. Eight come with Mini, and a person can make their own.

## What a person sees

* **One shelf** on the Apps tab, over the apps: a cover for each collection, the person's own first. It folds to its heading and stays as
  it was left on this device. A chip or a scope puts it away, and a search shows only the collections it finds, by name or by what they
  are about.
* **A page for each one** (`library/collection/<id>`): what it helps with, what its apps really do with each other, and each app as it
  stands here (Installed, Update, Add, or why it can't be added). One button adds all that are missing.
* **All of them on one page** (`library/collections`): from "See all", the Library's ⋯ menu and the command bar. Here a person makes a
  collection, pastes one, and moves theirs earlier or later (also with Alt and an arrow key).
* **Adding an app to a collection**: ⋯ or a right press on a card (the menu key on the keyboard), the app's details, its menu in Installed, and
  **Select** in Installed for several at once.
* **Installed** can show the apps of one collection.

## Rules

* A ready-made collection (`state/collectionsReady.ts`) shows only the apps the current catalogue has, and hides with fewer than two. A line
  about how apps work together shows only where all the apps it names are there, and must be true: check it against the manifests.
* **Adding several asks no less than adding one** (`pages/library/collections/AddTogether.tsx`). Every app gets its own review from the host.
  The screen puts what they ask for in one list, by what is reached, with each app's reason and its own Allow. Background work, downloads and
  programs that are needed are on it too. Nothing goes in before the press, and then one app after another. One that fails says why and can
  be tried again, and the rest go in.
* An app that would replace another, that comes with a warning, or that asks for something that was not on the screen is added by itself, in
  the usual install window. One that is blocked by an admin, offline, or can't work on this computer is never among those added
  together, and its row says why.
* Answers are used again for Retry only when the host asks the very same thing.
* "Who is this for?" is asked once, and only where the single install asks it.

## Where it is kept

The person's collections are the core setting `library.collections`: `{ v: 1, items: [{ id, name, icon, tone, apps }] }`, at most 30 with 40
apps each. So every window has the same list, and a change is made again on what is stored at that moment. A list that a newer Mini wrote, or
that can't be read, is shown as such and never written over. A single item that can't be read is kept word for word.

**Copy as text** gives plain lines with each app's name and id, and no link. **Paste a collection** goes by the ids alone, shows the names this
Mini knows, lists what is not in the Library, and installs nothing.
