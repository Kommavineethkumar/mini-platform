# Move or copy work to another workspace

Date: 2026-12-28. Status: built, on for everyone. It stands on [copy-to-workspace.md](copy-to-workspace.md) (files) and
[builder-carry.md](builder-carry.md) (apps made in Builder), which keep windows of their own.

A note, a canvas or a whole board can go from one of the person's workspaces to another, their own or a team's. "Move or copy to another
workspace…" is in the thing's menu, only while there is somewhere to take it and the person may take it out of where it is.

## What the person sees

Mini's own window, never the app's. It asks which workspace and, for a team's, who will see it there: only the person, or everyone. Under
that stands what goes along, what stays, and what else changes: who loses it here, and how many links in it only some people can open.
**Copy** and **Move** are both there. The notice at the end has Undo and "Open in …".

| | Goes along | Stays here |
| --- | --- | --- |
| **Note** | Its words, look and dates; its pictures and earlier versions when only the person has it there | Comments, files it links to; pictures and earlier versions when it is for everyone |
| **Canvas** | Everything drawn on it, and its cards | Comments and chat, workshops, and earlier versions when it is for everyone. The first canvas of a workspace can only be copied |
| **Board** | Tasks with their columns, dates and checklists. An own board joins the person's board there, or becomes a project of the team; a project becomes a project | People, comments, own fields, linked work, covers and saved views. A project that another workspace takes part in can only be copied. A workspace's own board can only be copied |

## The rules

| Rule | Where it is held |
| --- | --- |
| **Only who may change things in a team's place takes them out of it**, so no viewer and no guest | `movePlaces` when the window opens and again at the press; the Portal at every write |
| **What is an organisation's stays with it**, and "Allow export" turned off stops it. A policy that can't be read counts as off | `mayCopyTo`, asked by the window and again by the app's worker there; `exportOff` |
| **Only the person, in Mini's window.** No agent, run, app or schedule | `release::MINI_WINDOW_ONLY` in the host, and `moverOnly` in each worker |
| **Nothing is lost half way.** It is there before it leaves here, and it leaves only if it is still as it was read | The order of the steps below |
| **Undo throws nothing away.** It is brought back here first; what was changed there since stays there, and the notice says so | `back`, then `untake` with the mark |

## The steps

`sdk/types/moveWork.ts` has them in full. Mini's window asks the app's worker in each workspace: `give` here, `take` there, `leave` here for
a move, and `back` and `untake` for Undo. A worker can't reach a team's shared rooms, so it says in `need` and `writes` what to read and
write, and the window does that as the person.

Each move has a token, kept on this device until the move ends. The thing there is named after it, so a move that was cut off and is
pressed again finds what had arrived and makes no second one.

## Links

* **In it:** a link to something in the first workspace gets that workspace written into it, and opens there. For everyone in a team, one to
  the person's own things becomes plain words, because nobody else could open it.
* **To it:** this device remembers where it went. An app that misses a thing asks `mini.places.follow` before it says that the thing is gone;
  Mini then opens it in its new place and says so. A teammate's device does not know, and there the app says what it always said.

## Not here

* A note, a canvas or a board to another person's own workspace: that is sharing.
* A list of past moves. A thing can be moved back the same way it went.
* Work that two workspaces share. It stays in one of them.

Code: `ui/shell/src/state/moveWork.ts`, `ui/shell/src/frame/moveWorkFrames.ts`, `moveWorkRun.ts`, `MoveWork.tsx`, and in each app
`src/move*`.
