# Builder: how a described app becomes part of Mini

An app Builder writes from a sentence is one HTML page. Until now its package was an island: one view, a fixed icon,
no worker, and nothing else in Mini could see or use it. This page lists the conventions that connect it. The code is
`apps/builder/src/core/app/surfaces.ts`; the planner model reads the same conventions from
`apps/builder/src/core/app/platform.ts` (`BUILT_IN`).

Every convention switches on **only when the app's own script uses it** (read from the code, like its permissions). An
app that uses none ships exactly as before: `manifest.json`, `icon.svg`, `ui/index.html`, no worker.

| Convention | The app does | Switches on when the script | The package gains |
| --- | --- | --- | --- |
| Icon | names a symbol in its header, or was drawn one | always | `icon.svg`: the tile in `builder-app-icons.md`, or the drawing with its layers in `icon/` (`builder-drawing.md`) |
| Home widget | `localStorage.setItem("app:widget", JSON.stringify({ value, label, caption }))` `{ progress: { value, max }, label, caption, items }`, `{ points: [[name, number]], chart, value, label }` or `{ label, items: [{ title, subtitle, time, badge, icon, tint }] }` | names `"app:widget"` and writes localStorage | action `<app id>.widget.v1` (`sideEffect: "none"`) and a `widgets` entry (`summary`, Dashboard and sidebar, refreshed every 60 s) |
| Added from Mini | `mini.inbox(function (text) { ... })` | uses `mini.inbox` | action `<app id>.add.v1`, title "Add to <name>", input `{ text }`, `sideEffect: "local"` |
| Reminders | keeps `[{ at: <ms>, text }]` in localStorage `"app:reminders"` | names `"app:reminders"` and writes localStorage | action `<app id>.reminders.v1` (`local`) and a `background` block: `startup` and `interval` every 300 s |
| Scheduled jobs | `<script type="text/mini-job">` blocks | has one | an action and two `background` triggers per job ([builder-app-jobs.md](builder-app-jobs.md)) |
| Files | `<input type="file">` + `FileReader`; `Blob` + `URL.createObjectURL` + `a[download]` | n/a | nothing: no permission, no worker |

| Records everywhere | `<script type="application/json" data-mini-tables>` and `mini.table` | declares tables | action `<app id>.launcher.records.v1` (`none`) and a `launcher` block: see "Everywhere in Mini" |

Apps that keep lists of things declare them as tables, which the Agent and other apps can use: `builder-app-records.md`. What an app can work out or look up for them is a tool: `builder-app-tools.md`.

When any of the middle three is on, the package also ships `worker.js`: one plain script with no imports, generated
from functions in `surfaces.ts` (no toolchain), whose default export is the action table.

## Home widget

The worker's action reads the kv key `ls:app:widget` (the storage shim keeps localStorage under `ls:`) and answers
`WidgetData`: a `metric` for `{ value }`, a `progress` ring for `{ progress }`, a `chart` for `{ points }`, a `timeline` for `{ items }`
that all have a time and a `list` for other `{ items }`, and an `empty` widget with a plain sentence when
nothing is saved or the value is broken. It never fails and never writes. Limits: value 40 characters, label 60,
caption 120, 8 items of 80 characters; control characters are dropped. The widget's `needs` is `storage.kv` only.

## Added from Mini

The action cleans the text (one line, no control characters, 500 characters) and stores it under its own key
`mb:inbox:<time>-<random>`, outside `ls:`, so the app's localStorage never sees or overwrites it and two callers
cannot lose each other's line. At most 50 lines wait; one more is refused in plain words until the app has taken them
in. `sideEffect` is `local`: the person is not asked for their own call (search, shortcuts), an agent is, as the
contract says for `local`.

In the page, `mini.inbox(fn)` reads the waiting lines, removes them, and calls `fn(text)` once per line, in order:
when the app starts, when it becomes visible or focused again, and every 20 s while it is showing. The text is always
a string and is untrusted: the planner is told to treat it like typed input and to show it with `textContent`.
A line the app's function throws on is reported as an app error and is not handed over again.

## Reminders

The app's list stays the app's: neither side rewrites `app:reminders`. A reminder that was shown gets a mark,
`mb:reminded:<at>-<hash of text>`, that both sides read, so it shows once.

- **While the app is open** the page checks every 20 s and sends `notify` `toast` itself.
- **While it is closed** the worker action runs at Mini's start and every 5 minutes, so a reminder can be up to
  5 minutes late. Each run sends at most 5; a reminder due more than 24 hours ago is marked without a notification;
  marks of reminders the app removed are cleared. At most 100 reminders are read, 200 characters each.
- **Consent.** `interval` and `startup` triggers need no capability, but a package from outside Mini starts with its
  background work **off** (`developer/background.md`). Builder says so before "Add to my Mini", and Mini's install
  review says "Does nothing until you turn it on in Settings, Running". The window that says it was added offers the switch
  ([builder-settle-in.md](builder-settle-in.md)). Until then reminders show only while the app
  is open, and ones that came due meanwhile show when it is next opened.
- **Shared records with a date** are Mini's to remind of ([made-app-due-dates](made-app-due-dates.md)). A reminder of the app's own for the
  same day that names such a record is marked as shown, so nobody hears twice.
- Background work runs in the workspace it was turned on in, and never while Mini itself is quit.

Naming `"app:reminders"` in the script derives the `notify` permission, as `mini.notify` does.

## Everywhere in Mini

An app with tables ([builder-app-records.md](builder-app-records.md)) works from Mini's launcher (Mod+K) with its page closed. All of it follows from the declaration; the
model writes nothing for it, and none of its code runs. The code is `core/app/launch.ts` and `core/app/openRecord.ts`.

- **Commands.** Per table "Search customers" (a screen) and "Add a customer" (the form of the add action). At most 6 an app: with more than
  three tables, those the script uses most come first and the sixth is "Search everything in <app>", which reaches the rest. A table where no
  field must be given asks for the one that names a record, so that a press cannot keep an empty one.
- **The screen.** One read-only action answers every table: rows by title match, then newest change; a second line (what it belongs to, then the
  first fields); tags for choices and yes/no; every field in words beside it; 40 a page and never over the launcher's limit. A row opens the
  record, edits it in a form, marks each short choice, copies, and deletes (Mini asks first). What changes a record is the table's own action.
- **Search.** Typing a customer's name in Mini finds the customer. Mini's own window reads the lists and looks in them itself
  (`ui/shell/src/state/recordFind.ts`, `recordFindLive.ts`, `ui/shell/src/frame/picker/recordThings.ts`), so what a person types still goes to no
  app they did not choose. The person's own records come from each table's list action, once for each opening of the launcher. What a workspace shares comes from
  the Portal, asked as the person, and stays in step while the launcher is open: a change, a deletion, access given or taken away. The app's copy of
  shared records is used only while the Portal cannot be reached, and the row says so. An app that is off or hidden, a locked Mini and another workspace's records are left out.
  The package's `launcher.search` (CONTRACT § 2) is as it was: "Look in" the app sends it the words, and a record that both find is one row.
- **Adding from one line.** "Ana Ruiz, call Friday, Talking" is read as a record and offered as one row: [builder-quick-add.md](builder-quick-add.md).
- **Shared records** on the app's own screen are read from the workspace, and from the copy on this device while the workspace cannot be asked: then the row says
  how old they are. Changes go through the `-shared` actions, which ask. "Add a customer" of a list that the workspace keeps opens Mini's own form (below).
  Where that form cannot fill the list, Mini looks when the row is pressed (`sharedToAdd`, ui/shell/src/state/appRecords.ts), says in the launcher's form who will see the record, and lets `change-shared` add it.
  A person who may only look is told before the form.

### Adding from anywhere

A person adds a record to a made app without opening it, and is told before they do which app it goes to, in which workspace, and who will see it.

- **Ways in.** In the launcher: "new loan Projector", "add a loan Projector", the app's own "Add a loan" row, and "Add to an app…". In the island: **Add to an app**, under
  the resting pill and in the list of what is in progress. All of them open one form, `ui/shell/src/frame/AddToAppDialog.tsx`; the floating launcher hands it to Mini's window.
- **What is offered** (`state/addPlacesModel.ts`) is only what this person may add to in the workspace in front: a list an app shares there, when they may write in the
  workspace and the app's roles let them add, and a list that is their own. An app they may not see is not named, and the app's own "Add a loan" row is left out for
  somebody who may not add there. An app that could not be asked is not listed, and the
  form says that some are missing. Two apps that keep a thing of one name are both offered, each with its name.
- **The form** asks for what a record needs and folds the rest under "More to fill in". The fields, their checks and the picking of a linked record are those of request
  forms ([request-forms.md](request-forms.md)). A field that only the app's page can fill is not asked for, and a list that needs one is not offered.
  A field that the app works out itself is not asked for either.
- **What the app says fits** ([builder-app-forms.md](builder-app-forms.md)) holds here too, for what the workspace keeps is not written by the app: a limit stands beside
  the field's name and is said in the app's words, a record starts with what the app starts it with, and a value that no two may have is looked for in the workspace first
  (`state/madeFits.ts`). They are read from the words of the app's add action. A check that only the app's own page makes is not known here.
  Return in a line of text adds it, and a time says which moment it is, as the app itself keeps it.
- **The press** (`state/addPlaces.ts`). A shared record is written to the workspace as the person, once: sent again after an answer that was lost, it adds no second one. The app's
  sharing is read again first, and the Portal has the last word. A record of the person's own goes through the app's add action. Both say where it went, with **Undo**, which
  leaves a record that somebody has changed since.
- **When it cannot be sent**, the form stays with what was typed and says that nothing was added. Nothing is kept to be sent later, so a person never wonders whether it went.
- Going to another workspace closes the form: a line begun for one team never lands with another.

### Opening a record

The view opens with the params `{ table, record }`: from the launcher (a shared record is asked for by its shared item, `record:<table>:<id>`), from a widget row that carries `"table"` and `"record"`, or any link to the
view. A view that is open already gets them as `view.params`. A ready-made app shows its page
of the record; a note has none, so the page of what it belongs to opens. The page checks that the table is declared and the record is there (up to 2.5 s, for
one just added), then calls the app's `mini.onOpen(function (record, table) { ... })`. Without one, or when it returns `false` or fails, Mini draws
the record in a small window of its own: fields in words, links to what it belongs to and what belongs to it, Edit, and in a shared app **Comment** and **Hand to a teammate…**. It is a closed shadow
root, so the app's page is not touched. A record that is gone says "That customer was deleted". A page that takes over from another
(`resume`) opens nothing again.

An app installed before this gets all of it the next time it is changed and added again.

## Starting recipes

Recipes can start when a record of an app with tables is added, reaches a stage, or has its day, and offers the tables' actions as steps
([recipes-made-apps.md](recipes-made-apps.md)). The app does nothing for it and gets no permission: Recipes reads the list action every few
minutes. The list action says its table in words (`x-record` in its output schema) and gives each record's `createdAt` and `updatedAt`.

## Files

Nothing in the checks, the sanitiser or either CSP blocked a file input or a Blob download. The one thing missing was
`allow-downloads` on the preview frame, which the installed frame already has; the preview now has it too. The smoke
frame does not, so a run that presses "Export" saves nothing. Remote addresses, `window.open`, `location` changes,
`fetch` and form posts are refused as before.

## In the preview and the smoke run

Both use the in-frame store: nothing ever waits in the inbox, a due reminder's notification goes nowhere, and the
marks never show in what the smoke run samples. The widget and the "Add to" action exist only once the app is installed.

## Not verified against a running Mini

The manifests are validated by the contract's own parser (`crates/mini-contract/tests/builder_manifests.rs`). The launcher part, opening a record and
the widget rows were seen in a running Mini. Reminders and "Add to" are tested against a stub of `ctx.cap` only. The launcher with records a
workspace shares is tested in the worker, not against a running Portal.
