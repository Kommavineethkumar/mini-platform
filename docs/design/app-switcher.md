# Switch apps, Back and Forward, and pairs

How a person moves between open apps by sight, goes back to where they were, and works in two apps at once.

## The problem

The sidebar has a row per open app ([open-apps.md](open-apps.md)), and Ctrl+` goes to the last one. Three things were missing. A row says an app's name but not what it looks like, so with several apps open the right one had to be read, not recognised. Nothing went back through places: from a note to a board to another note, the way back was to find the first note again. And two apps side by side took a layout first, then an app for each pane, every time.

## What there is

**"Switch apps"** covers the window with a card for each open app, the one used last first. The app before the one in front is marked, so opening it and pressing Enter goes to the last app. Typing narrows the cards by the app's name or by what it shows, and also finds apps that are not open yet.

* It opens from the layers button in the top bar, from the button in the sidebar's "Open apps" heading, from the command bar, and with its key.
* Holding the key's modifiers and pressing the letter again goes on to the next card, and letting go opens it, as the system's own switcher does.
* A card's picture is the app itself, drawn small. Every app's frame already lives in one layer and is only placed with a transform, so nothing is loaded again, resized or told that it is on screen, and a video or a half-written sentence stays as it was (`frame/switcher/livePreviews.ts`).
* An app without a frame here shows its icon and the first things its sidebar list names. Vault, private views, and every app while the person presents or someone may be looking on, never have a picture.

**Two apps side by side.** Space on two cards, or the button on them, puts them in a tray as they will stand, left and right, with the line between them to drag (or the arrow keys, Home and End; a double click makes the sides equal). "Open side by side" opens them, and "Open and keep" keeps them as a pair too. Shift+Enter puts the marked card beside the app in front in one press. On the stage the line is the one between panes, as ever.

**Pairs** stand above the cards, drawn in the widths they open at. A press opens one. Its menu renames it, swaps the sides, keeps the widths that are on screen now, shows it in the sidebar, or deletes it with Undo. A pair is a saved layout of two panes and nothing more (`state/appPairs.ts`), so it is also in the layout menu, the command bar and a backup, and it syncs as those do.

**Back and Forward** are two arrows at the start of the top bar, there once there is somewhere to go. A place is what the stage showed: the panes, their widths, and the item each app said it had open. Going back shows the views as they were left. One that is still running comes back as itself; one that was closed is opened again and asked for its item the way a press on that item's row asks. A right press on an arrow, or holding it down, lists the places. The switcher lists them too, without the ones that only name an app whose card is right there.

| Considered | Why not |
| --- | --- |
| Pictures taken when an app is left | They are old when they are looked at, cost memory for each app, and an app's frame cannot be drawn to a picture from outside it. |
| A list of names, as in the command bar | It is there ("go to", `frame/palette/openNow.ts`). Pictures are for when the name is not what comes to mind. |
| Back as Undo of the layout | Undo gives back an arrangement and closes what was opened since. Going back must lose nothing. |
| A kind of its own for pairs | A second list to keep, sync and back up beside saved layouts, for the same thing. |
| The trail kept on disk | It says where a person has been, minute by minute. It stays in the window's memory and goes with it. |

## Keys

| Key | Mac | What it does |
| --- | --- | --- |
| Alt+Q | ⌃⌘S | Switch apps; again, the next card |
| Alt+[ | ⌃⌘[ | Back to where you were |
| Alt+] | ⌃⌘] | Forward again |

In the switcher: the arrows, Home and End move the mark, Enter goes to it, Space chooses it for a side, Shift+Enter opens it beside the app in front, Delete closes it, and Ctrl or Cmd with 1 to 9 goes to that card. Escape first clears what is typed, then what is chosen, then closes.

The keys work while an app has the keyboard. The Terminal keeps them for its program. All three can be changed in Settings › Shortcuts.

## Limits

* A trail is per workspace and per window, 60 places at most, and a place counts after about half a second, so passing through leaves nothing.
* In a window with room for one pane there are no pairs to open; the cards and the arrows work as they do in a wide one.
* On the desktop a page of the Browser is drawn by the system and not by Mini's window. Its card shows the picture that menus over a page already use.
