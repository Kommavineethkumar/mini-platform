# Builder: ready-made apps

Start showed six pictures of apps (Project tracker, Request desk, Team leave…), and pressing one only put its description in the box.
With no AI model set up nothing could be made at all; with one, a person waited minutes for an app many people need in the same
form. A starter is now also a **finished app**: `Use this app` opens it in about a second, with no model, as version 1 of an app of
the person's own. It is changed afterwards like any other: by hand in Edit, or by asking once there is a model.

## On Start

- A press on a starter opens **one choice in place**, under the starters (`ui/ReadyChoice.tsx`): what is in the app in three lines,
  `Use this app` (the one main button, with the keyboard on it) and `Describe my own version`, which fills the box as before. Escape,
  Close or a second press gives the keyboard back to the starter.
- `More ideas` holds the rest. An idea that is no finished app (Chore chart, which Mini ships; Recipe box; Workout timer) fills the box.
- With no model there is nothing to choose: a press on a picture, or on one of the names under them, makes the app at once, and one line
  by the box says what describing your own needs. "Ready-made" is always this; "template" is the code project under For
  developers, and stays at the foot of the page.
- On the working screen one line says that changing the app in words needs a model, with the way to connect one. An ask that is sent
  anyway stays in the chat with why. Try it, Edit text, Style, Map, Share and Publish work.

## One engine, twelve small descriptions

`core/ready/`:

| File | What it is |
| --- | --- |
| `index.ts` | What Start needs: names, icons, three lines each, and three asks to go on with. `makeReady(id)` loads the rest on a press. |
| `spec.ts` | What an app is described with: tables, views (list, board, month, summary), record pages, widget, reminders, examples, plan. |
| `compose.ts` | `composeApp(spec)`: one page in the format a model writes (`app/format.ts`), cleaned by the same sanitiser. |
| `app.txt`, `look.txt` | The script and the styles every ready-made app shares. Parts of the script between `//#name` and `//#end` go only into apps that use them. |
| `work.ts`, `home.ts` | The twelve specs. |

- **The page is an ordinary made app.** Its words and choices are constants at the top (`TABLES`, `SHOW`, `VIEWS`, `PAGES`), then its
  examples, then the functions that draw them, with a comment on each. The fields are read from the declaration as the app runs, so they
  can be changed by hand (`builder-fields.md`). A model asked for a change edits those constants first; the
  plan kept on the first turn (`planOf`) says so, and says what the app is for.
- **Forms, boards, calendars, charts and Undo are the kit's blocks** (`app/blocks.ts`), so a ready-made app gets better with them.
- **33 to 38 KB each,** inside the usual size, so an edit fits every model that Builder supports.
- The three files that hold the apps are about 32 KB gzipped, and load only when one is used.

## What every one does

Examples show until the person adds something of their own, and a line says so. A record that needs another (a loan needs an item, a
task a project) asks for that one first and goes on to the other. A person is told what is missing beside the field. Remove takes what
belongs to a record with it, and Undo brings all of it back. Escape does not throw away what was typed. Search and filters show only
when there is enough to look through. A list draws 100 rows and a button for more. A record found in Mini's search, or pressed in the widget,
opens as a press on it does. The widget and the reminders (nine in the morning of the day) are worked out from the person's own
records, with dates written out, so they stay right while the app is closed.

## Adding one

Write a spec, give it an entry in `index.ts` and its words in `core/examples.ts`. The tests run every spec through Builder's checks,
the sanitiser, the manifest and the smoke run (`test/ready.test.ts`, `test/ready.smoke.test.ts`). Look at each view in light, dark and a
narrow window. Leave out what Mini already ships (chores, invoices).
