# Choosing what an app reads (Builder, Labs)

Turned on with the Builder setting `labsSources` (also in Settings › Labs, "Choose what an app reads"). Off by default.

An app made in Builder reads other apps with `mini.use` ([builder-cross-app-data.md](builder-cross-app-data.md)). Mini asks once, for
a whole action: "List notes from Notes" means every note, for ever. With this the person says, in the app itself, how much of each
app it gets.

## What the person sees

At the foot of an installed app that reads other apps is a closed panel, **From your other apps**, in the look of "Runs by itself"
and below it when an app has both. One row for each app it reads, not for each action, and one button in the row. The button opens
the choices in place:

| App | Choices |
| --- | --- |
| Notes | All your notes · Pinned notes only · Notes with a word or #tag · Only the notes you pick |
| Board | Every task · Only your tasks · One column · One label |
| Files | The workspace folder · One folder |
| Schedule | Your events · Times and titles only · Only when you are busy |
| Any other app | On or off. The row says what is read, in that app's own names for it |

Each also has "Don't use Notes". Turning an app on again is one press and gives back the choice there was before, never more.
When a choice leaves the app without one of its reads, the row says so: "This app then goes without: Write a board update."

After a choice what the app has not saved yet is stored and the page is loaded again, with the panel open where it was. When
something could not be stored, the page is left alone and a line says to open the app again. The preview has no panel.

"Only your tasks" is not offered on a personal board, where every task is the person's and seldom says so.

## Where it is enforced

**In the app's page and in its worker, by Builder's runtime. Not by Mini's host, whose grant stays for the whole action.** It keeps
an app written by a model to the choice, whatever its code asks. It is no fence against a script written to break out of its own
page: such code shares a realm with the runtime and could, for one, replace `JSON.parse` before an answer is read. A real fence is a
narrowed grant in the host (see "What would make it better").

- **The gate** (`sourceGate`, `apps/builder/src/core/app/sources.ts`) stands around `mini.use`, and `mini.watch`, which reads through it: for the page, its jobs and its tools,
  in the page and in `worker.js`. It copies the input, reads the choice, narrows what is sent and filters what comes back.
- **The choice** is one key for each app, `mb:reads:<app>`, in the made app's own storage. `localStorage` (`ls:`) and `mini.table`
  (`tb:`) put their own prefix before every name, so neither can say that key. Two ways around them on `window.__mb` are closed: the
  save queue does not take the key, and no plug (which is given the host) is accepted once the app's script runs. The panel itself
  acts only on a real press.
- **It is read at every call**, so another open copy and a job at night follow at once. When it cannot be read, or says something this
  version does not know, nothing is read from that app.
- **It belongs to the workspace it was made in**, as all of an app's storage does. In another workspace the app starts with everything
  there.

## How each read is narrowed

`notesRules`, `boardRules`, `filesRules` and `scheduleRules` hold one entry for each action: the choices it can be narrowed by, what
is sent (`in`) and what the app gets (`out`). **An action without an entry is refused while a choice is on**, so a read that one of
these apps gains later is refused until somebody decides here. The leaks each entry closes:

| Read | What would tell of the rest |
| --- | --- |
| Notes: list, search | `total` is counted again. A longer list is asked for and cut, so "the first 5" are 5 that fit |
| Notes: one note, its export, its earlier versions | another id is refused |
| Notes: to-dos, notes left alone, about, a meeting's notes | filtered by note; `count`, `notes`, `total` and `text` are made again, `more` is false, `bring` is dropped |
| Notes: Trash, backups, import check | refused |
| Board: list | assignee, column or label is set and checked again; `blockedBy` (other tasks' titles) is dropped, and with one column the other columns' names |
| Board: one task, today's picks, an item's tasks | only tasks of the narrowed list |
| Board: update | with "Only your tasks", for "me"; else refused. The file, people and projects are refused |
| Files: every read with a path | the workspace folder and the folders above mean the chosen one. "..", an absolute path, "~", a drive and a neighbour like "Trip old" are refused. Any spelling ("trip") is sent as the chosen folder |
| Files: Trash, bookmarks, kept versions | filtered by path; for a kept version by id, what comes back is checked |
| Schedule: list, one event | made from named fields only, so what Schedule adds later stays hidden. `text` is made again, others' busy times are dropped, and asking for one person's events is refused |

Filtering by note or task needs the list of the ones that fit. The gate reads it with the list action **only when the app's manifest
names it**; otherwise that read is refused, and the panel does not offer a choice that would leave the app nothing.

The panel follows the same rule: it reads only when a row is opened, with actions the app has. Without `notes.list.v1` notes cannot
be picked; without `files.list.v1` the folder is typed; without the board's list a label is typed. No id is ever added for the panel.

## The switch, updates and size

An app is packaged by Builder and cannot ask it later. So every app that uses `mini.use` carries the gate and the panel, and the
switch says only whether the panel is offered. **An app with a choice always shows it and always keeps to it**, also after an update
made with the switch off. For this an app that reads others always has `storage.kv` in its manifest, which Mini grants without asking.

An app gets the panel when it is published again with the switch on. It adds 12 to 21 KB to a page, by the apps it reads (the rest
of the boot source is about 23 KB), and 2 to 11 KB to a worker. An app that reads no other gets none of it.

A job that meets the person's choice has not failed: it says so in its panel, and Mini does not count it toward pausing the app.

## Verified

- `apps/builder/test/app-sources.test.ts`: every action under every choice, the ways out of a folder, choices that cannot be read, the
  installed page and its panel in happy-dom, the key out of the app's reach, jobs and tools in the worker, the switch off.
- `tools/e2e/builder-sources.api.e2e.mjs`, on the real host with no browser: pinned notes, one column, one folder and off, chosen in the
  panel over real notes, tasks and files, the same choices kept by a job in Mini's own worker, and an update with the switch off.

## Not done, and what is not verified

- **Nobody has looked at the panel** in Mini's window: there was no browser on the machine it was written on.
- **A link inside the chosen folder** that leads to another place in the workspace is followed, as Files follows it.
- **More than 2,000 notes or 500 tasks**: those lists answer no more at once, so what lies beyond is not found. It is left out, never let in.
- **What the app has by itself** is not narrowed here: `mini.fs`, which some apps declare and Mini asks about by name, reads the
  workspace folder without the Files app.
- An app that hides or covers the foot of its page hides the panel with it. The choice still holds.

## What would make it better in the platform

- A grant that carries a condition (`actions.invoke` with a fixed part of the input), which the host checks and Mini's own Permissions
  page shows. Then the choice would hold for any app, and against any code.
- The same choice in Mini's install review, before the first read.
