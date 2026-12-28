# The Labs page

Settings › Labs has a switch for every lab in `ui/shell/src/state/labs.ts`. There are more than two hundred, so each one
belongs to a group: the mini app it is part of, or a part of Mini itself.

## Where a lab goes

* **The switch is in an app's settings** (`switch.kind` is `"app"`): it is in that app's group already. Say nothing.
* **The switch is Mini's own** (`switch.kind` is `"core"`): add `place` beside `switch`.
  * If the lab changes one mini app, use the app: `place: BROWSER_APP`, or `"dev.mini.notes"`.
  * If it changes Mini itself, use the part where a person would look for it. The parts and their names are `LAB_PARTS` in
    `ui/shell/src/state/labPlaces.ts`.

```ts
{
  id: "tabcards",
  // name, sentence, where
  switch: { kind: "core", key: "labs.tabcards" },
  place: "sidebar",
},
```

Choose by where the result shows, not by how it is built. When two parts fit, choose the one its `where` names first.
`state/labPlaces.ui.test.ts` fails for a core lab with no place and for a group with no labs. Add a part only when several labs
have nowhere to go: a short list of groups is what makes the page easy to scan.

## What a lab's row says

* Its name, then one short line that says what the person gets, then where to look. The switch itself says on or off; words say it only when that
  is news: on by default, or off when Mini comes with it on. The full sentence is behind
  the "?" beside the name. `defaultOn` must say what the app's manifest says (`pages/library/labKeys.test.ts`), or Turned on would list a
  lab first as if the person had turned it on.
* A lab that another one brings (`comesWith`, the seven tools of No-code view) shows what the app really does: it follows that
  lab until the person moves its own switch, and the row says "On with No-code view."
* The name says what the thing is in plain words, about 40 characters or fewer, no codenames (docs/dev/SIMPLE_FIRST.md). The
  design hub's own name for it ("Cairn", "Tide") stays a search word in `ui/shell/src/pages/settings/search.ts`.
* The short line is in `ui/shell/src/state/labShort.ts`, by lab id: everyday words, 100 characters or fewer, no codenames. A lab
  with no line there shows the first sentence of its `sentence`, so write that one short or add a line.
* `sentence` and `where` are in `ui/shell/src/state/labsTold.ts`, by lab id, read with `labTold`: only the pages of Settings show them, so
  Mini does not read them as its window opens. A lab with no short line says both in its own entry in `labs.ts` instead.
* The full sentence adds what the short line leaves out: how you use it, and above all what it keeps, sends, reads, runs or costs.
  One to three short sentences, about 220 characters, 320 when it needs them (`labs.ui.test.ts`). A word worth finding that no longer fits
  goes in `ui/shell/src/state/labMoreWords.ts`.

* A lab that took the place of older switches names their keys in `was` (Reader extras, Check your website). It reads on while any of
  them is on, until the person moves it, and the app reads them the same way (`apps/browser/src/core/joinedSwitches.ts`). The new key
  has no default in the manifest, and the old keys stay there so that what a person had set still counts.

## The switch for all of Labs

* **All Labs features** is the first thing on the page (`pages/settings/LabsAll.tsx`, `state/labsAll.ts`). One press turns on every lab
  whose app is here, and one Undo takes it back.
* It leaves out the labs in `ui/shell/src/state/labAsks.ts`: the ones where turning the switch on already starts a record of what the
  person does, shows or sends something to others, or lets an agent, an app, a phone or Mini itself do more, with no further press. They are listed
  right under it, each with its own switch. **When you add a lab that does one of these by itself, add its id there.** A lab that waits
  for a press, or asks each time, does not belong there. `labsAll.ui.test.ts` catches the usual words, but not every wording.
* `labs.all` remembers which labs the switch turned on. Turning it off turns off those that are still on, so what a person had on stays on.
  With nothing remembered (each one was turned on by hand) it goes back to how Mini came.
* A lab that comes with a later Mini starts off, also while the switch is on: the row then offers "Turn on the other 3".
* A lab whose app is too old for it is listed first under the switch, with the update on its row.

## Cards and list

The page has two ways to look, kept on this device (`mini.labs.view`): **Cards**, which it opens on, and **List**, which the rest of this
file describes. Both use the same switches, queue, words and Undo from `pages/settings/Labs.tsx`; `LabsExplore.tsx` only draws the cards.

* The first page has the switch for all of Labs, the find field with an app to look in and three chips (Turned on, New, Not on yet), then
  shelves of three cards (Good ones to try first, New, Turned on with **Turn all off** and its Undo), then every app and part of Mini, and the sets.
* An app or a part has a page: its labs in the named parts of `labShelves.ts`. The find field and the chips look only there.
* A lab has a page: its picture, its full sentence, a button to where it shows, its switch with everything the list's row says, what to know
  first, the apps it touches, its set, and others like it. Escape goes back to the card it was opened from. A link or a Settings search pick
  for a lab opens this page.
* **The picture is made, not drawn by hand** (`labScenes.ts`): the lab's group says which screen, and the first place its `where` names (command bar,
  sidebar, menu, toolbar, foot, side) says which part is lit. So write `where` with the place a person looks at first in front.
* "Know first" comes from `state/labAsks.ts`, and the apps from the lab's group, its words and `alsoNeeds` (`labFacts.ts`). A new lab needs nothing more.

## How the page works

* It opens with the switch for all of Labs, then three things: **Find a switch**, three labs to try first, and a **Turned on** card with every switch that is on, the
  ones the person turned on first. One turned off there stays in sight for that visit.
* Everything else waits in one fold, **All experiments**. Inside is a list of groups, all closed: the parts of Mini, then the mini
  apps by name. Each says how many of its switches are on. A link or a search pick for a group or a switch opens the fold. Apps that are not installed, or are turned off, wait together under one more fold at the end.
* Open a group and its name stays at the top while its switches scroll. The name is filled as its card is, so the rows never show
  through it. Groups a person opened stay open while the window lives.
* A long group is split into a few named parts (`state/labShelves.ts`): Canvas, Builder, Creative, Agent, Files, Notes, Schedule, Browser,
  Reader, Editor, Terminal and Board today. A lab with no part shows last, under More. Give a group parts when it passes fifteen labs, and give a new lab in one
  of these groups its part in the same change. A test speaks up when a long group has no parts, or when More holds more than six.
* **Sets** (`state/labSets.ts`, drawn by `pages/settings/LabSet.tsx`) are labs that belong together but live in several apps, named by
  the job a person does with them:

  | Set | What is in it | Apps |
  | --- | --- | --- |
  | Papers and files | see files, photos to a PDF, arrange pages, fill in and sign, look inside a zip, pictures ready to send, clear out copies | Files, Reader |
  | Pages on the web | translate, compare, what's playing, dark websites, cookie notices | Browser |
  | Plan my day | plan today, fit my tasks, start what you planned, sites that wait, wrap up the day | Board, Schedule, Focus, Dashboard |
  | Notes and lists | templates, lists you keep, pictures, ask a table, ask your notes, reword | Notes |
  | Team | write a note together, comments, reading marks, shared files, everyone's day | Notes, Files, Editor, Reader, Schedule |
  | Coding | run, find the error, run again, review, commit | Terminal, Editor, Files |

  * Each is one short row: its name, what it gives, how many are on, and one button. The button turns on what is off; once all are on it
    turns them off. A set that is partly on is turned off from inside. Each has one Undo. Pressing the name opens the ordinary rows.
  * A set takes labs that are finished, that work as soon as they are on, and that no other set has. Three need an AI model; without one
    they say so when they are used and send nothing.
  * One press turns on several things, so the set's own line says what sends words to a model (Translate a page, Ask your notes, Reword) and
    what presses something on a website by itself (Say no to cookie notices). A test reads the labs' sentences for this.
  * Team shows only while the place in front has somebody else in it (`shared` on the set), so Settings search does not list it.
  * Six sets at most, the rows of one card. A set never has an app's name: the app's group is on the same page.
  * It has no switch of its own: its rows are the page's own, a turn goes through the page's own queue, and each lab keeps its place in its
    app's group, where links go. A lab whose app is not here is left out, and the row says so.
  * Settings search, the find field and the command bar find a set by its name and the few everyday words in its `words`.
* **Find a switch** looks through names, the older words Settings search knows, the group, where the lab shows, and the sentence.
  Every word has to match. Closer matches come first. Escape clears it.
* The **Turned on** chip keeps only the switches that are on. One turned off while the filter is pressed stays in sight.
* While that chip is pressed, one button puts every switch a person moved back to how Mini came, with one Undo for all.
  A lab that comes with another counts as moved only once its own switch was moved, and putting it back lets it follow again.
* A person who has not moved a switch yet is offered three labs to try first (`TRY_FIRST` in `labsGroups.ts`): easy to see at
  work, nothing to set up, easy to turn off, and not on already. The card goes away on the next visit after the first switch is moved.
* An app's own page in the Library links to its group here.
* Settings search finds a group by name ("Canvas experiments") and opens it (`LAB_GROUP_WORDS` in `state/labPlaces.ts`).
* The command bar finds a lab by name and opens its switch here (`frame/labsPalette.ts`): three rows at most, from three letters on.
  It never turns the switch. A set comes before the labs.
* **New** keeps only the labs that arrived with a newer Mini, for two weeks from the first visit that shows them. The days are in
  this device's localStorage (`labsNew.ts`). On the very first visit nothing is new, and the chip is not there.
* Turning on a lab that lives in an app offers to open that app. A lab that is on but waits on another (`alsoNeeds`) offers to
  turn that one on too. `orNeeds` names a second lab that does as well.
* Saves wait in one queue for as long as the window lives, so leaving Labs, coming back and pressing Undo stays in order.
* A link or a Settings search pick names a row (`lab-kin`) or a group (`labs-in-canvas`). The folds around it open, and the find
  field and the filter clear if they were hiding it.
* An open group shows all its switches, which can be more than the six rows a card usually has. The person has just asked for
  that group, and a second "More" inside it would hide the thing they came for.
