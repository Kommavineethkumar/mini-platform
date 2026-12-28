# Default surface

What a new person sees in Mini before they change anything. This list is a budget: it is capped at ten features, and
`ui/shell/src/state/defaultSurface.ui.test.ts` fails when the code and this page disagree, so a feature cannot become
default-on without someone editing this page and saying why.

Idea I63 from `docs/research/vibe-teardown-2026-12-11.md`. Nothing is removed, hidden or turned off on its own. Settings ›
Labs does say, on the row of a lab that is on, "Not used on this device in N days" once it has been quiet for 60 days, and
leaves the switch to the person. Only labs with a palette command report use (Change it by pointing, the data receipt,
Quiet, Cairn, Focus dim; `state/labUse.ts`), so the other labs are not measured and never called quiet. The record is day
numbers in this device's localStorage and goes when the usage counters are deleted. A release-note "what we removed" line is
a release step and is not built.

## Sidebar layout

One layout is the default: **Classic** (`DEFAULT_LAYOUT` in `state/sidebar.ts`). The other layouts
(Rooms, Browser, Day, Groups, To do) are chosen in Settings › Appearance or from the sidebar menu. Journal and
Tape appear only while their lab is on.

Sites, which grouped tabs by website, was taken out on 2026-12-24 (the owner's choice). A window or setting that still
names it shows Classic.

## Labs that are on by default

These are the labs marked `defaultOn` in `state/labs.ts`. Each is fully working, waits on nothing from the host and never
lets the Agent do more without asking. Each can be turned off in Settings › Labs.

1. Related tabs
2. Change it by pointing
3. What an app can reach
4. App commands first in the command bar
5. Errors in plain words
6. Sort tabs by how much you use them
7. Notices that wait while you read
8. What Mini keeps on this device
9. Try accessibility settings first
10. No-code view

No-code view is the tenth. Builder opens on Start and an app is made and changed without the developer studio, which stays one
press away under More › Code; the reasons are in [Builder's no-code view](builder-no-code.md).

## Labs that became part of an app

A lab that lives in one app, shows only where it applies and is no longer an experiment can leave Labs instead of taking one
of the ten places: its entry goes from `state/labs.ts`, and its switch stays in the app's own settings under the same key, on
by default, so a person who had turned it off stays off.

* Practice run (`labsPractice`) is **Preview** in Recipes: a second button beside Run, only for a recipe that changes something.
* Tidy a folder (`labsTidy`) is **Tidy this folder…** in Files: one row behind the folder menu's "More…". The line that offered it under
  a full folder went, and a tidy can be put back for 30 days from the same sheet.
* Even gaps (`labsGaps`) is **Distances while moving** in Canvas: the space to the nearest shapes, only while a shape is moved.
  It was on from the start and never one of the ten, so Settings › Labs listed it as if the person had turned it on.
* Find on the board (`labsFind`) is **Mod+F** in Canvas, and **Find on the board** in the board's right-click menu. Nothing shows until
  it is asked for.
* Four tools of the Browser, chosen by the owner on 2026-12-24. Mark up a page (`labsMarkup`) is **Take a picture of this page…** and Save
  what's on this page (`labsCollect`) is **Save what's on this page…**, both behind More…, under Save from this page. A card for
  finished downloads (`labsDownloads`) shows when a download ends. Gathered highlights (`labsGathered`) shows once words are marked in
  Reader.
* This site does not allow embedding (`labsFrameRefused`), chosen the same day, followed on 2026-12-26 as **Say when a site can't be shown**. It
  had to wait because Mini's app frames have an origin of their own and can't see a refusal; the Browser now asks the site for its headers.
  It shows only in a web browser (`mini serve`), in place of what was a blank page.
* What changed on a page (`labsLookAgain`) is **Show what changed since your last visit**, a switch at the end of the Browser's Watched
  pages, chosen by the owner on 2026-12-24. It is the one that stays off until somebody turns it on: it keeps the text of the pages a
  person visits. Whoever had it on in Labs keeps it, with everything it kept.
* Copy look and Paste look, which came with Borrow a look (`labsBorrow`), are **Mod+Alt+C** and **Mod+Alt+V** in Canvas, and rows behind
  "More…" in the right-click menu. Holding Alt over another shape stays a lab: Alt and a drag already make a copy.
* Copy an app to another workspace (`labsCarry`) is now on by default in Builder, so people can move vibe-coded apps between personal and
  team workspaces (with three-way merge) without flipping a Lab switch; turning it off stays behind Builder's Library settings › More options.
* Share a recipe as a file (`labsRecipeFile`) is now on by default in Recipes, so workflows travel cleanly between personal workspaces and
  teams (`.mini-recipe.json` with step-by-step review before saving); turning it off stays behind Recipes' Library settings › More options.

## Collections in the Library

The Library's Apps tab opens with one shelf of collections over the apps ([library-collections](library-collections.md)). It is not a lab: it
is part of the page a person opens to find an app, one line of covers that folds to its heading and stays folded. Nothing of it shows
anywhere else until the person makes a collection or searches for one.

## Apps that a team made, in the Library

[Made by your team](library-made.md) is a page of the Library, not a lab. Nothing of it shows in a personal workspace. In a team's, the
Library gains one link beside "Shared with you", there only while something is shared, and one row in its menu.

## Adding to the list

Mark a lab `defaultOn` only when it meets the rule above, add its name here in the same change, and keep the total at ten
or fewer. To go past ten, retire or demote one first.
