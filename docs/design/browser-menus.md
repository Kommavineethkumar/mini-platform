# The Browser's menus

Where a tool of the Browser lives, and how to add one. The rule behind it is [Simple first](../dev/SIMPLE_FIRST.md): everyday
rows in sight, the rest one name away, nothing removed.

## What was wrong

The menus were calm at rest, but "More…" showed everything else at once: up to 60 rows in one list with nearly every Lab on.
In the top bar's menu the rows at rest were also the wrong ones. Close tab, Reader mode, How Mini browses and Profile stood in
front, and History, Bookmarks, Zoom and Find waited behind More…. The two More menus (the top bar's and the Browser's own) had
different rows: packs of pages and a site's layout were only in one of them.

## How it is now

**At rest**, the same ten in both More menus, on a web page: New tab, New private tab, History, Bookmarks, Downloads, Zoom, Find in
page, Send to…, Read page later, More….

**Behind More…**, first a few rows that stand by themselves (Close tab, Reader mode, How Mini browses, Profile, Pin this place, Watch this page, Follow this site on a site with posts, Copy link,
Reopen closed tab, Print), then the groups:

| Group | What a person looks for there |
| --- | --- |
| Your lists | Read later, Collections, Answers, Page updates, Watched pages |
| Agent and recipes | Ask about this page, point out a part, select a part, run a recipe, make an app from it, practice copy, agent storage |
| Save from this page | Save to Notes, add to a collection, take a picture, save what's on it, get a table, save its files, add its dates to Schedule, make a how-to guide |
| Read and listen | Read aloud, Translate page, Dark page |
| Share with others | Teammate, team reading list, short link, site note, live walkthrough, packs of pages |
| More for this page | System browser, pop out a part, watch a part, your details, this site's search, live cards, where you used it, layout |
| Text you selected | Everything that needs selected words |
| Snooze this tab | When it should come back |
| All your tabs | Find in all tabs, compare, close unpinned, close duplicates |
| For developers | Developer tools, inspect, page checks, calls this page makes |
| Comes back by itself (3) | Snoozed tabs, pages that open at a set time, and a way to add one. A waiting page's title is never a row among the commands |

A tab's own menu uses the same idea: Tab group, Snooze this tab, Places on this page, All your tabs (`core/tabMenuGroups.ts`).

## How a group behaves

- It opens in place, under its name. The kit has no submenus: they are hard to hit, and hard on a small window.
- One group is open at a time, and the one opened last is open again next time on this device, so a tool used often stays near.
- A group with one row is that row. A group with none is not there.
- Up and Down walk every row in sight, Right opens a group and steps in, Left goes back to its name and closes it.
- What cannot be undone (Close all private tabs) is never inside a group.

The kit draws it (`MenuGroup`, `useMenuGroups` in `ui/kit/src/menuGroup.tsx`). The app tells the top bar about its groups with
`fold: true` on a heading, and about items that are seldom needed with `rare: true` (`sdk/types/toolbar.ts`). A shell that does not know
the fields draws headings with every row under them, as before.

## Adding a tool

1. Pick the group a person would look in. Add the row to that group in `groupRows` (`apps/browser/src/core/toolbar.ts`) and in the same
   group in `ui/Main.tsx`, with the same words.
2. Leave the rows at rest alone. If a tool is for most people on most days, say which row it replaces.
3. Show it only where it works. A row for a Lab shows only while the Lab is on.
4. Give it a command bar entry too, when it is worth finding by search.
