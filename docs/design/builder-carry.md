# Move or copy an app to another workspace (Builder)

On for everyone who has another workspace. The Builder setting `labsCarry` turns it off.

Builder keeps the apps a person makes in one workspace. An app made in Personal could not be worked on in the team's workspace, or the
other way round, except by saving files. This page says what a person can do now, what goes and stays, and who may ask for it.

## What it does

1. **Move or copy to another workspace…** is in the app's More menu, and in an app's menu under Your apps. It is there only for an app made by
   describing it, and only when the person has another workspace.
2. Mini's own window opens: the app, where it goes, who can see it there (only the person, until they show it), what goes along and what
   stays. With one other workspace there is nothing to choose.
   With Labs Projects on, the copy can go in a project of that workspace.
3. **Copy to Garden** makes the copy and closes the window. "Tally is in Garden too" has **Undo** and **Open it there**. **Move** is beside it: see [Moving](#moving). When it does not work the
   window stays open and says why, and nothing was added.
4. Copying the same app there again says "Garden has a copy from version 3" and offers **Bring that copy to version 5** or **Make
   another copy**. Bringing it up adds one version to that copy, so Undo there goes back. When the copy was changed there since, the
   window says so first. When the copy has this version already, only another copy is offered.

5. **Back to where it came from.** When the app is a copy and the person picks the workspace it was copied from, the window says
   "Personal has the app this was copied from." **Bring that app to this version** adds one version to that app. **Make another copy**
   is there too.
6. **Both people's work.** When the app there was changed as well since the two were last the same, and both sets of changes fit in one
   page, the first choice is **Put both together**: one new version there with what was changed there and here. The window says to try
   it there first, because Mini can't check that both changes work well together. When they changed the same part, this is not offered.
   Then one of them goes on top, and Undo there brings the other back.
7. **When only the other one has something new** the first choice is the other way round: **Bring this app to version 7 of Personal's**.
   It is said only here, when the person asks for the window. An open Builder shows the new version at once.

A copy is an app of its own, with its own id. Making it does not change the app it came from, and nothing is installed, shared or
shown to a team.

A whole project can be copied too, with the apps made for it: see [Copying a project to another workspace](projects.md#copying-a-project-to-another-workspace).

## Moving

A move is the same copy, and then the app is put away here. The order never changes, and it is that of every move
([move-work.md](move-work.md)): it is there first, and only then put away here.

| Step | Where | What | When it does not work |
| --- | --- | --- | --- |
| `builder.app.take.v1` | there | The app is kept, as in a copy. When the same version is there already, that one is used and nothing is added | Nothing was moved. The window stays, and pressing again makes no second one |
| `builder.app.parcel.v1` | there | Mini reads it back | It is in both places, and the notice says so |
| `leave` | here | The app goes out of the list | The same |
| `own` | there | The one there becomes the app that the person's own Mini has | It moved. Mini asks again the next time it starts |

- **Put away is not deleted.** Only its row leaves the list. The app, the chat, every version and what people put in it stay in this
  workspace. Start says "1 app was moved to another workspace", with **Bring back** for each. Bringing it back from the other workspace
  in Mini's window makes it the same app again too.
- **The app in the person's own Mini** stays as it is, with what is in it. Exactly one of the two in Builder can publish its next
  version: the one that was moved. After Undo it is the first one again. "Change in Builder" follows it.
- **Only a copy** is offered, with the reason, when other people have the app from here, when the team here sees it, while Builder is
  making a change to it, and when it would leave the organisation whose workspace it is in.
- **Undo** brings the app back here first, and only then takes the other one away. When that one was changed or used since, it stays,
  and the notice says so. After a copy, Undo takes only the copy away. A version that was added to an app there is taken back in the same way.
- **Cut off half-way.** The press has a token, kept on this device until the move ended and beside the app there. Asked again with it,
  Builder finds the one it made. A move that was closed after the app had left is finished when Mini starts.
- **An old link** to the app in its old workspace says "“Tally” is in Garden now" with **Open it there**. That is known on the device
  that moved it. Elsewhere Builder says that the app was moved to another workspace. `mini://open?app=` with the id of an installed app
  opens that app as before.

## What the two last had in common

- A turn that takes in a version from another workspace says which one it was: the workspace, the app, the sha of the page there and
  its sha here (`took` on the turn). The page is cleaned on the way, so the two can differ. Undo takes that back with the turn.
- The last time that either side took in the other's, and did not undo it, is what the two had in common last. The parcel carries what
  this app took in, and the shell hands each workspace only what came from that workspace.
- A side has something new when its page now is not that page. After **Put both together** only that side has: the other one's page was
  taken in whole, so sending the result back is a plain next version.
- The page in common has to be among the versions that the app there keeps. A page that was put together with something is kept beside
  them. When it is gone, or it is not known what the two had in common, nothing is put together and nothing is guessed: an older
  version that both had is never used in its place.
- Between the question and the press the app there may change. Then nothing is added, and the window says so.
- A name or an icon given there since stays when both are put together. An app does not get the name "Tally copy" from its copy.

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
  `builder.app.copies.v1`. For a whole project the shell reads each app here with `builder.app.parcel.v1`. The steps of a move are
  `builder.app.move.v1`. All of them run in the worker, whether or not Builder is open. All of them refuse every caller but the person: an app (Builder's own page too), an
  agent, another assistant or the system gets `forbidden`.
- Taking an app out of a team's workspace is for people who can change things there, and not where the organisation turned off
  "Allow export". When Mini can't read what it allows, nothing leaves.
- An app there gets a next version only when it is a copy of the app that is sent, or the one that the sent app says it was copied from.
- The page is cleaned and measured again there, and what it may use is read from the page, not from what was sent.
- The app, its row in the list and the note of where a copy came from are written together or not at all.

## Where it is

| Part | Where |
| --- | --- |
| The parcel, keeping it, finding copies, what they had in common | `apps/builder/src/core/carry.ts`, `src/core/carried.ts` |
| The steps of a move, and what is put away | `apps/builder/src/core/carryMove.ts`, `src/core/away.ts`, `src/ui/useMovedApps.tsx` |
| Putting both together | `apps/builder/src/core/teamMerge.ts` |
| The rows in Builder's menus | `apps/builder/src/ui/Header.tsx`, `src/ui/StartScreen.tsx` |
| Choices and words | `ui/shell/src/state/carryApp.ts` |
| The window | `ui/shell/src/frame/CarryApp.tsx` |
| The order of a move, Undo, and finishing one that was cut off | `ui/shell/src/frame/carryMove.ts` |
| What an old link says | `mini.builder.where` in `ui/shell/src/state/builderHook.ts` |
| Telling Builder yes or no, and to look again | `ui/shell/src/frame/carryBuilder.ts` |
| Into a project there | `addToProjectOf` in `ui/shell/src/state/projectsStore.ts` |

## Limits

- Bringing this app to the version there has no Undo in the notice: Undo in Builder takes it back.
- A whole project can only be copied.
- Only apps made in the chat. A page made in the visual editor has no such row.
- Two at a time: a copy in a third workspace gets what is new from the app it was copied from, not from another copy.
- The window asks about one app there: the one this was copied from, or else the latest copy.
- Nothing says that the other side is newer until the person opens the window.
- While Builder is making a change to this app, no version from there can be put in it.
- The copy keeps a name of its own while another app there has the same one ("Tally copy").
- A team's project that the person has put nothing in yet is not offered.
