# Several dashboards

A person can keep more than one Dashboard in a workspace: one for the work day, one for home, one for a course. Each has a name, a
picture and a colour, and its own widgets. The code is `apps/dashboard/src/pagesState.ts` (what is done), `core/pages.ts` (what is
stored), `core/starters.ts` (the ready-made ones) and `ui/DashTabs.tsx`, `ui/NewDashboard.tsx`, `ui/SendTile.tsx` (what is seen).

## What a person sees

- **With one dashboard nothing is new** but a row "New dashboard…" in the bar's More menu. The command bar has "New dashboard" too.
- **From two on there is a row of tabs** under the bar: at most five, fewer in a narrow pane, the rest behind "2 more". The one in
  front is always in the row.
- **New dashboard** starts empty, from a ready-made one (Work day, Home and money, Study, Health, Free time, and Team in a team
  workspace) or with a copy of the one in front. The small picture shows where each widget will stand. A ready-made one uses only the
  apps that are installed, and says which it goes without.
- **Name and look, copy, move and delete** are in a tab's right click menu, and in the menu at the end of the row. Deleting has Undo.
- **A widget goes to another dashboard** with "Move or copy to…" in its menu, or by dropping it on a tab while editing (with Alt held,
  a copy goes and it stays). Widgets that share a spot go together when their spot is dropped on a tab, and one by one from the menu.
  Undo takes them back from there.
- **Keys:** 1 to 9 open a dashboard when no field has the keyboard. In the tabs, arrows, Home and End go to one, Alt with an arrow moves
  it, F2 names it, and Shift+F10 opens its menu. ⌘1 to ⌘9 belong to Mini's own tabs.
- **The first tab is the start page.** The first card, suggestions, Wrap up the day, The week ahead and the team's cards stand only
  there. Notices and questions for everyone show on all of them.
- Where the organisation sets the Dashboard there is one, and no tabs. What the person made before is kept.

## What is stored

| Key in the app's storage, per workspace | Holds |
| --- | --- |
| `dashboard.v1` | The dashboard with the id `main`, as it has always been. An older Mini reads and writes this one and knows nothing of the rest. |
| `dashboard.pages.v1` | `{v: 1, pages: [{id, name, icon, tone, was?}]}` in the order of the tabs. Made with the second dashboard. |
| `dashboard.page.v1.<id>` | Each of the others, in the shape of `dashboard.v1`. |
| `dashboard.front.v1` | `{id}`: the one that was open last on this Mini. |

- **The list or a dashboard that cannot be read is left alone**, damaged or newer. Without its list only `main` shows, and no other can
  be made. Entries and fields this version does not know are written back as they were.
- **When `main` is deleted**, the next dashboard moves to `dashboard.v1` and keeps its old id in `was`, so a link to it still finds it.
- **Writes** to the list, and to a dashboard that is not on screen, take what is stored now and put it back only if nobody wrote in
  between (`compareExchange`). Another window hears `storage.changed` and follows.
- A widget that moves is written to the other dashboard first, so it is never on neither.
- Widgets that are not in sight are not refreshed. One that comes back within half its refresh time shows what it had.

## For the agent

`dashboard.widget.add.v1`, `dashboard.tile.add.v1`, `dashboard.widgets.list.v1`, `dashboard.widgets.available.v1` and
`dashboard.layout.apply.v1` take an optional `dashboard`: its name. Without it they mean the one in front. Changing, taking off and
putting back need none, since a widget's id says where it stands. A name that fits none is refused with the names there are. The list
answers `dashboard` and `dashboards` when there are several. Making, naming and deleting a dashboard stay with the person.
