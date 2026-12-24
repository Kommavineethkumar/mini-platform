# Copy an app to another workspace (Builder, Labs)

Turned on with the Builder setting `labsCarry` (also in Settings › Labs). Off by default.

Builder keeps the apps a person makes in one workspace. An app made in Personal could not be worked on in the team's workspace, or the
other way round, except by saving files. This page says what a person can do now, what goes and stays, and who may ask for it.

## What it does

1. **Copy to another workspace…** is in the app's More menu, and in an app's menu under Your apps. It is there only for an app made by
   describing it, and only when the person has another workspace.
2. Mini's own window opens: the app, where it goes, what goes along and what stays. With one other workspace there is nothing to choose.
   With Labs Projects on, the copy can go in a project of that workspace.
3. **Copy to Garden** makes the copy and closes the window. "Tally is in Garden too" has **Open it there**. When it does not work the
   window stays open and says why, and nothing was added.
4. Copying the same app there again says "Garden has a copy from version 3" and offers **Bring that copy to version 5** or **Make
   another copy**. Bringing it up adds one version to that copy, so Undo there goes back. When the copy was changed there since, the
   window says so first. When the copy has this version already, only another copy is offered.

A whole project can be copied too, with the apps made for it: see [Copying a project to another workspace](projects.md#copying-a-project-to-another-workspace).

The copy is an app of its own, with its own id. The app it came from does not change, and nothing is installed, shared or shown to a team.

## What goes and what stays

| Goes along | Stays |
| --- | --- |
| The page as it is now, as version 1 of the copy | What people put in the app |
| Its name and icon | The chat with Builder, plans and app notes |
| What is written in the page itself | Earlier versions, and which ones were published |
| | What the team said about it, and which teammate's app it started from |

The window also says, when it is so: that only the person sees the copy in a team's workspace until they show it; that the app started
from a teammate's app, whose words in the page go along; and that it works with an app that is off or missing there. That last one stops
nothing: the part waits. When Builder itself is off there, there is no button, only that sentence about Builder.

## Who may do what

- **Builder** does not learn which workspaces there are. The shell tells it yes or no (`labs.carry`), and it hands over one app
  (`mini.builder.carry`). The shell takes that only from Builder's own frame, and keeps only the fields it knows.
- **The other workspace's Builder** keeps the copy with `builder.app.take.v1`, and says which copies it has with
  `builder.app.copies.v1`. For a whole project the shell reads each app here with `builder.app.parcel.v1`. All three run in the worker,
  whether or not Builder is open. All three refuse every caller but the person: an app (Builder's own page too), an
  agent, another assistant or the system gets `forbidden`.
- The page is cleaned and measured again there, and what it may use is read from the page, not from what was sent.
- The copy, its row in the list and the note of where it came from are written together or not at all.

## Where it is

| Part | Where |
| --- | --- |
| The parcel, keeping it, finding copies | `apps/builder/src/core/carry.ts`, `src/core/carried.ts` |
| The rows in Builder's menus | `apps/builder/src/ui/Header.tsx`, `src/ui/StartScreen.tsx` |
| Choices and words | `ui/shell/src/state/carryApp.ts` |
| The window | `ui/shell/src/frame/CarryApp.tsx` |
| Telling Builder yes or no | `ui/shell/src/frame/carryBuilder.ts` |
| Into a project there | `addToProjectOf` in `ui/shell/src/state/projectsStore.ts` |

## Limits

- Only apps made in the chat. A page made in the visual editor has no such row.
- One way at a time: a copy knows where it came from, but the app it came from does not know its copies. Copying a copy back makes
  another app there.
- The copy keeps a name of its own while another app there has the same one ("Tally copy").
- A team's project that the person has put nothing in yet is not offered.
