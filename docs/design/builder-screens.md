# Builder: an app's screens, changed by hand

"Show me only the late ones" and "I want this on a calendar" are asked right after the app is made. They needed a model, and a wait.
**Screens** does it by hand, at once, for an app whose page Mini composed: a ready-made one, one made from a spreadsheet, and one made
from a list of one's own. It works beside [Fields](builder-fields.md) and in the same way.

## In the app

- **Add a screen** (beside the screens, on the Map, in About this app) opens a panel beside the app, at five small pictures: List, Board,
  Calendar, Summary, Coming up. One the app has no field for says what it needs ("Needs a date") and `Add a field for it` opens Fields.
- Then only what is not settled is asked: which list, the field it goes by, and for a list which records (some words of a choice, yes or
  no, or a date that is near). The name follows what it shows until the person types one.
- **Edit › Screens** has all of them: Alt with an arrow key or More moves one, a press opens it, Remove takes it away. The last one stays.
  `Change` on the Map and in About this app opens the panel at that screen.
- The app runs with the changes as they are made and opens the screen in hand. **Keep** makes all of them one step in the chat, with
  Undo; **Cancel** puts the app back. No record is touched.
- A screen that came with the app has rules of its own. Its name, its place, and what a board or a calendar goes by change here; the rest
  is asked for in the chat (offered only with a model).
- For a page a model wrote in its own way, Add a screen and Change start the sentence in the chat, as before.

## How

- `core/screensRead.ts` reads the screens from the page: the tab list, the sections with `data-tab`, and the `VIEWS` constant of the
  script. All three must name the same screens, and the script must still draw them the way `core/ready/app.txt` does (`DRAWS`), or the
  answer is null. `entriesOf` cuts the constant into its entries past strings, templates, patterns and comments.
- `core/screensEdit.ts` writes only what changed: an entry, a section, a tab. The page is read again after a change; one that does not say
  what was asked for is not kept.
- A screen made here is plain data, `madeView({ kind: "list", table: "tasks", by: "status", only: [{ status: "Open" }] })`, so it can be
  read and changed again. `madeView` in `app.txt` turns it into the same kind of view the others are. It goes into the script with the first
  such screen, and so does what draws a board, a calendar or a summary when the app had none.
- `by`, `date` and `sum` are what Fields looks for to say "A screen goes by it", and the pairs in `only` are what it follows when a word of
  a choice is typed over.
- A name goes into markup only, escaped. Words of a choice go into the script as JSON without `<`.
- A screen is not taken away when the app's own script opens it from somewhere else.

## Not done

- What a list that came with the app shows, and the order or headings of a new list.
- The records a board, a calendar or a summary leaves out.
