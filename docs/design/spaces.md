# Spaces and folders in the sidebar

How a person arranges the apps in the sidebar: in folders, and in several sets they switch between.

## The problem

The sidebar has one row of pinned apps: four of them and All apps. Somebody who uses Mini for work, for the household and for a hobby has more than four, and not the same ones at every time of day. There was no order to give them but one line, and no way to put a few together.

## What was decided

**A space is a set of pinned apps with a name, an icon and a colour.** The spaces stand in a row right over their tiles. The one in front has its name, the others their icon. A press goes to another one.

**A folder keeps some of a space's apps in one tile.** The tile shows its first four apps on the folder's colour. A press opens it in place, under the line it stands in, so the apps are one more press away and nothing covers the list. One folder of a space is open at a time.

**Nothing changes until the person makes one.** With no folder and one space the sidebar is as it was, one line of pins. The row of spaces comes with the second space.

**The apps of the space in front are the pins.** "Pin to the sidebar", the launcher's Pinned section, the icon rail and the app row of the other layouts all work on that space without knowing about spaces. A change of the pins made there is put into the tiles by `reconcile`: an app that is no longer pinned leaves its folder, a new one stands on its own.

A space is not a workspace. A workspace holds data: notes, tasks, chats and who can see them. A space only holds which apps are at hand, for this person, in every workspace. An app that is not installed in the workspace in front keeps its place and shows again where it is.

| Considered | Why not |
| --- | --- |
| Pins per workspace | Many people have one workspace and still want work and home apart. |
| A folder as a pop-up | It covers the list, and a tab or an app cannot be dragged into it from there. |
| Spaces that also switch tabs and panes | Rooms do that already ([open-apps.md](open-apps.md)). |
| The sideways swipe switches spaces | It switches workspaces and people know it. Settings › Shortcuts › Gestures can give it to spaces. |

## What a person can do

| To | Do |
| --- | --- |
| Make a space | New space… in the sidebar's ⋯ menu, + in the row of spaces, or the command bar. It can start with the apps for work, home, study or coding |
| Make a folder | Drop an app on the middle of another and type its name, or New folder… |
| Arrange | Drag a tile beside another, into a folder or out of one. A tile held over a folder opens it, and held over a space goes there |
| Move to another space | Drop an app or a folder on the space, or Folders and spaces in its menu |
| Rename, recolour, remove | The menu of a folder or a space (right press or the menu key). Removing a space or taking a folder apart has an Undo |

## Keys

| Key | What it does |
| --- | --- |
| Alt+Shift+1 to 9, on a Mac ⌃⌥1 to 9 | Go to that space |
| Alt+Shift+, and Alt+Shift+. , on a Mac ⌃⌥, and ⌃⌥. | The space before, the space after |
| Alt+Left, Alt+Right on a tile | Move it one place, also in and out of a folder at its ends |
| Alt+Left, Alt+Right on a space | Move the space |
| F2 on a folder or a space | Rename |
| Escape in a folder | Close it |

The keys that switch spaces are keys only while there are two spaces; before that the press belongs to the app. They work while an app has the keyboard, except in the Terminal, which keeps every Alt key. Settings › Shortcuts can move them.

## Kept

`sidebar.spaces` in the core settings, `{v, active, spaces: [{id, name, icon, color, items}]}`, where an item is an app's id or `{id, name, color, apps}`. The pins of the space in front are saved in the same write as `sidebar.pinnedApps`, so an older Mini shows them. Both are in a backup. Which folders stand open is kept on the device. At most 12 spaces, and 24 folders in each.

## Where it is

| Part | File |
| --- | --- |
| The model, pure | `ui/shell/src/state/spacesModel.ts` |
| Live, saved, followed | `ui/shell/src/state/spaces.ts` |
| The row, folders, menus | `ui/shell/src/frame/sidebar/Spaces.tsx`, `spaces.css` |
| The drag | `ui/shell/src/frame/sidebar/spacesDrag.ts`, `tileCarry` in `dnd.ts` |
| The dialogs | `ui/shell/src/frame/sidebar/SpaceDialogs.tsx` |
| The command bar and the keys | `ui/shell/src/frame/spacesCommands.ts`, `state/shortcutsModel.ts` |

Not there yet: pinned browser tabs stand in every space.
