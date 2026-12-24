# Adding to other apps (Builder, Labs)

Turned on with the Builder setting `labsSends` (also in Settings › Labs, "Apps that add to your other apps"). Off by default.

An app made in Builder can read other apps ([builder-cross-app-data.md](builder-cross-app-data.md)) and ask Mini to open a
website ([builder-app-capabilities.md](builder-app-capabilities.md)). With this it can also hand **one task, one note or one
event** to another app, from a button, and the person confirms each one in Mini's own dialog.

## What an app calls

```js
const out = await mini.send("task", { title, notes, due });          // Board
const out = await mini.send("note", { title, text });                // Notes
const out = await mini.send("event", { title, start, end, notes });  // Schedule
```

It never fails. `out` is `{ sent, to, mark, text }`: whether an app took it, that app's name when it is one of Mini's own
("Board"), what to keep on the record and show in place of the button ("Added to Board"), and one plain sentence to show
beside it. `text` is empty when it worked and when the person pressed Cancel.

- **Title.** One line, required for a task and an event. More than 200 characters is cut with "…", which the dialog shows.
- **Longer text.** `notes` up to 20,000 bytes and a note's `text` up to 1 MiB. More is refused with a sentence, never cut.
- **`due`** is a day, "2026-12-28". A `Date` or a time in milliseconds becomes that day on this computer's clock.
- **`start` and `end`** are a `Date`, a time in milliseconds or a local time such as "2026-12-28T10:00". A bare day is a whole day.

A date that cannot be read, an empty item and any other kind are refused with a sentence, and Mini is not asked.

## How it works

It is built like `mini.open`, and `mini` has `send` only when the app's script uses it.

1. The page's runtime (`apps/builder/src/core/app/sends.ts`) needs a real press in the last few seconds. One press sends one
   thing, and one question is open at a time. Jobs and tools run with no page and no press, so the checks refuse it there.
2. The installed page sends the message every app already has, `intent.send` with `create.task`, `create.note` or `create.event`
   (CONTRACT § 3.8), **always with `choose: true`**, and `back: { view: "main", params: {} }`. No new message, route or capability.
3. Mini's shell draws its dialog outside the app's page: which app sends it, the title and first lines, and the apps that take
   it. Nothing is delivered until the person presses Send there.

`actions.invoke` was not used for this: the host cannot tell a person's press from a script's, so an app with that right could
write to another app whenever it liked.

In Builder's preview and the smoke run nothing is sent, and `text` says that it works once the app is added to Mini.

## What the model is told

With the switch on, the planner, the builder and a change get one short part (`SENDS_TEXT`): when to use it, how to label the
button, to keep a mark on the record and show "Added to Board" in its place, and to make one note with a list for many things.

With the switch off nobody is told, and a new app that calls it anyway is asked to take it out (`send.off`). **An app that has
it already keeps working, and keeps it through later changes:** such a change is told how the call works, so it is not broken or
dropped by accident. This is the same rule as for an app that reads from other apps.

## What the person is told

Publish and About this app say "It can hand a task, a note or an event to another app. Mini asks you each time."

## Can anything be added without asking?

Not through `mini.send`. With `choose: true` the shell asks when only one app takes the thing, and it does not use a choice
remembered with "Always use this". Both are tested with the shell's own code
(`ui/shell/src/frame/intentChooser.madeApp.ui.test.ts`).

The rules in step 1 and `choose: true` itself run in the app's own page, so they are not a fence against a hostile script. Any
app's page, not only one made in Builder, can send the same message **without** `choose`. If the person once turned on "Always
use this" for tasks or notes, Mini then delivers it at once, with a notice that names the app and offers Change. This was so
before `mini.send`. Closing it means the shell, not the page, always asks for apps made in Builder.

## Not done

- Schedule takes an event by opening its own form with everything filled in, so the event is kept only once it is saved there. The app then shows "Opened in Schedule", not "Added".
- Board and Notes do not keep `back` from these intents today, so a task or a note does not lead back to the app yet.
- `tools/e2e/builder-sends.e2e.mjs` drives the whole path in Mini's window. It is not in the gate list until it has passed there.
