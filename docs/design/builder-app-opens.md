# Opening a thing in its own app (Builder, Labs)

Turned on with the Builder setting `labsOpens` (also in Settings › Labs, "Open things in their own app"). Off by default.

An app made in Builder can show the person's real notes, tasks, events and files ([builder-cross-app-data.md](builder-cross-app-data.md)).
With this, a press on one of them opens **that very thing** in Notes, Board, Schedule or Files, beside the made app.

## What an app calls

```js
const said = await mini.show("note", note.id);
const said = await mini.show("task", task.id);
const said = await mini.show("event", event.id + "@" + event.day);  // the day matters for one that repeats
const said = await mini.show("file", entry.path);
```

It never fails. `said` is `""` when it opened, else one plain sentence: "Notes is not installed here, or it is turned off."

- Only a real press opens something, and one press opens one thing. Jobs and tools have no press, so the checks refuse it there.
- The kinds are a fixed table (`SHOW_KINDS`): the intent, its one field and the app. The id is text of at most 256 characters
  (a path 1,024) with no control characters. Nothing else of the app's goes along.
- Schedule gives no id for an event it keeps private, so such a row says "This event cannot be opened from here."
- In Builder's preview and the smoke run nothing opens, and `said` says that it works once the app is added to Mini.

## Which way it opens, and why

| Way | What the made app would get | Taken |
| --- | --- | --- |
| `openView` or `POST /views/open` with `shell.views` | The right to open **any** view of **any** app with any params, such as a question put in the Agent's box, whenever its page likes. The review says "Open other apps and hand them what to do". | No |
| `shared.open` | Needs `shell.views` too, and opens only things a workspace shares, by their shared key. | No |
| `intent.send` (CONTRACT § 3.8) | Nothing. Every app has it. The receiving app says in its manifest that it takes one thing by its id, and only shows it. | **Yes** |

So `mini.show` asks for **no permission**. There is no question in Builder's thread and nothing new in Mini's install review, because
the app gains no right: the host still refuses it another app's view (`capability_not_granted`, held by the check below).

Files already took `show.file`. Notes, Board and Schedule now take `show.note`, `show.task` and `show.event`, each `{ id }`, with their
view `main`. They read the id with `shownId` (`@mini/sdk/showItem`) and then do what they did already for their own links, with their
own words when the thing is gone.

**No question is asked** when one of Mini's own apps is the only one that takes it. That is the shell's rule from before for a view
that only shows something (`onlyView`). Another app may take these intents too; then the person picks, as for any hand-off.

**Beside the app.** `intent.send` takes `arrive: "glow"`, as `openView` does: a view it opens comes beside what is in front, while there
is room for another column (up to three). Board, Schedule and Files fill the page by default, and `arrive` now keeps them beside too.

## What the model and the person are told

The switch works as `labsSends` does ([builder-app-sends.md](builder-app-sends.md)): with it on the planner, the builder and a change get
`SHOWS_TEXT`; with it off nobody is told and a new app that calls it is asked to take it out (`show.off`); an app that has it keeps it.

Publish and About this app say "It can open a note, a task, an event or a file in its own app when you press it."

## Is the press a fence?

No. As with `mini.open`, the press is checked in the app's own page. A hostile script could send the intent without one, as any app could
before with `share.text`. What it can do with it is bring one of four apps to the screen at an id it knows. Nothing is read back, and
nothing is changed.

## Not done

- Bills, Chores, Trips, Habits, Keep in touch and Cookbook. Each can join with a `show.…` intent in its manifest and one line that reads the id.
- With three columns open there is no room for a fourth, so the pane in use is replaced, as for every `arrive` open.
- It has not been looked at in Mini's window: there was no browser on the machine it was written on.

## Code and checks

- `apps/builder/src/core/app/shows.ts`, `apps/builder/test/app-shows.test.ts`, `app-shows.ui.test.tsx`; small lines in `runtime.ts`,
  `installedRuntime.ts`, `surfaces.ts`, `package.ts`, `engine.ts`, `ui/App.tsx`.
- `sdk/js/src/showItem.ts`; `apps/notes/src/App.tsx`, `apps/teamboard/src/Board.tsx`, `apps/schedule/src/openAt.ts`.
- The shell's half, from the made app's button to the pane beside it: `ui/shell/src/frame/intentChooser.madeAppShows.ui.test.ts`.
- The real host, with no browser: `tools/e2e/builder-shows-apps.api.e2e.mjs`.
