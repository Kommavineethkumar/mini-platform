# File handles, and making something from a file

A note, a task or an event often starts from a file. It should lead back to that file later, also after the file was renamed or
moved, and it may be near things a team reads, who must not learn how the person's folders are named. A path does neither. So with
the Labs switch `labsMakeFrom` on (lab `filemake`, off by default) what leaves Files with a way back carries a **handle**.

## The handle

- `f_` and 16 hex digits, 64 random bits (`apps/files/src/handle/ref.ts`). It is made at the press that needs one, and says nothing
  about the file.
- Files keeps which file or folder it stands for in its own storage, per workspace, **on this device only** (`files:handle:<ref>`,
  `handle/handles.ts`). The person's other computer and a teammate's do not have it.
- It follows the file when Files renames or moves it, tidies a folder or takes any of that back, as bookmarks do (`retrackAll`,
  `worker.ts`). In Trash the file keeps it, and it comes back with the file, also under another name. A new file in the old place
  does not get it. Moved or renamed outside Mini, the file loses it, as it loses its bookmark. "Put back" of a kept folder, and the
  undo of files made together, are followed by place: a file that comes back where it was is found again.
- At most 1,000 are kept for a workspace. The ones given out longest ago go first.

`files.handle.v1 { path } -> { ref }` gives one, and `files.handle.find.v1` says where one leads or which one a file has. Both answer
only Files itself, as the host names the caller, and the person. Every other app, an agent and any call in an agent's run are
refused, and so is a file Files keeps closed. With the switch off none is given; the ones given out still open.

Opened with `{ ref }` in its view params Files shows the file where it is now, says “…” is in Trash, or says “This file is on another
computer, or was removed.” That last one covers every handle it does not know and never says more, since it cannot know more.

## Make from this…

One row in the menu of a file or folder opens a small sheet: the file as its first page, and the note, the task and the event coming
out of it. The row takes the place of "Add to a task…", which is now one of the three. "Send to…" stays: it sends what is in the file, this
only its name. With the switch on "Send to…" takes a handle along too, where it took the path, for an open file and for picked ones
(`handle/wayBack.ts`); when none can be had the words go without a way back.

`back` is `{ view: "main", params: { ref } }` in all three.

| | What is sent | What the person sees | The way back |
|---|---|---|---|
| Note | `create.note { text: <name>, back }` | Notes makes it, among the person's own notes; Mini says so, with Undo and Open | "From Files: <name>" under the note, kept beside it on this device and not in its text (`apps/notes/src/capture/keptWay.ts`) |
| Task | `task.link { title: <name>, back }` | Board asks which task, or makes a new one; nothing is kept before that. Not `create.task`, which would put the name on a team's board at once | a link on the task that only this person sees, kept on this device. On a team's board a new task's title starts empty, so not even the name is shown to the team by itself |
| Event | `create.event { title: <name>, start?, back }` | the New event form, filled in; the day too when a paper's, a table's or a text's name plainly has one ("2026-12-31 invoice.pdf") | "From Files" on the event; for a schedule others see it is kept on this device, beside the event |

**Went to.** With "Remember where things went" (`labs.wentto`) on, a line in the preview names the apps this file went to, through
`mini.links.of`, which tells an app only of its own sends. A note opens itself; for a task and an event Mini knows only the app, since
those were finished in a form there, so the line says "Went to Board" and never that something was made. A file without a handle asks nobody.

## What it does not do

- What was sent with "Send to…" or "Add to a task…" before the switch was on has the path in it and keeps it.
- A teammate cannot open the file with any of these. The file itself is shared with "Share with…".
