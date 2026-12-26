# Copy files to another workspace

Date: 2026-12-24. Status: built, a Labs switch of Files (`labsOtherWorkspace`), off by default. Decision D168 in
[DECISIONS](../DECISIONS.md), on top of [workspaces.md](workspaces.md) (D86), D103 and D104.

Every workspace, personal or team, can have its folder on this computer. Until now a file got from one to the other only by hand, outside Mini.
"Copy to another workspace…" is in a file's or folder's menu, in the open file's More and in the More of picked rows. It shows only while
the switch is on and there is a workspace to copy to.

## What the person sees

Mini's own panel opens over Files. Two trays stand side by side: this workspace's with the paper in it, and the other one's. Choosing a
workspace leans the paper over; "Copy here" carries it across. Two lines above the button are what the person decides on:

* **Goes along:** the file as it is now.
* **Stays here:** its earlier versions, marks and comments, and how many items Files keeps closed or can't copy.

For a team workspace one more: "It goes in the folder on this computer. Your team can't see it until you share it." With Projects on, the copy
can also go in one of the person's projects over there. Files then says how it ended, with Show and one Undo.

## The rules

| Rule | Where it is held |
| --- | --- |
| **An organisation's files stay in its workspaces.** From a team workspace, only to another workspace of the same organisation on the same account. From a personal one, anywhere. | `mayCopyTo` (`@mini/types/placeCopy`): when the panel lists workspaces, again at the press, and in the receiving action, which knows its own workspace from the host |
| **"Allow export" turned off by the organisation (`data.allowExport`) stops it**, inside the organisation too. A policy that can't be read counts as off. | The shell, before the panel opens |
| **It is a copy.** The original is not touched, and nothing there is replaced: a taken name gets a number. | The receiving action only ever creates |
| **Passwords and keys never go**, nor links, nor git's own history. The end says which stayed, by name. | Files' list here (`pathSafety`), and the receiving action again |
| **At most** 200 files, 200 folders, 50 MB a file and 200 MB in all. Too much is refused whole, in words, before the panel opens. | `planAcross`, and the receiving action again |
| **Only the person can do it.** The receiving action, `files.arrive.v1`, answers Files' own screen and refuses an agent, a run, another app, the bar and a schedule. | `apps/files/src/across/receive.ts` |
| **Undo** moves the copies to Trash over there. One changed since is left, and Files says so. | `files.trash.v1` with the state the copy had |

## How it works

Files asks (`place.pick`: names, how many, how large, never a path), the shell answers only after the press with one workspace's address and
name, and Files writes there through its own action. The host already lets an app run its own actions in any workspace the person has
(CONTRACT, `context` on a call), so nothing in the host changed and Files has no new permission. Files learns of no other workspace than the one
chosen, and not that a project was. The shell hears where the copies went (`place.copied`) only for a destination it handed out, to that same view.

A large file goes in pieces of 3 MB under a hidden name and is shown once it is whole. Small ones share a call, so a folder of notes is a few
lines in Activity. When the copy stops half way, what arrived stays, with its Undo.

Nothing is offered or heard while Mini is presenting, locked, or someone is beside the person.

Code: `sdk/types/placeCopy.ts`, `ui/shell/src/state/placeCopy.ts`, `ui/shell/src/frame/placeCopyFrames.ts`, `PlaceCopyPanel.tsx`, and
`apps/files/src/across/`.

## Not here

* Moving a file across. A copy with an Undo is safer, and the original is one press from Trash.
* Copying the other way from the panel, or choosing a folder over there: copies go in that workspace's top folder.
* The Undo is in the Files view that made the copy. Going to the other workspace with that same window ends it; the copies can be moved to
  Trash there by hand.
