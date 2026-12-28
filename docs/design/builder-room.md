# Made apps in a small and a wide window, and with larger text (Builder)

An app made in Builder opens in windows of every width, in a side pane, and for people who set Settings, General, Text size to
Large or Largest. All of this works for apps made at any time. The app's stored source does not change.

## Larger text

Mini gives every app the text size as `--text-scale` on `<html>` (0.9, 1, 1.15 or 1.3). Mini's own type sizes are multiples of
it. A made app writes its sizes in px, so before this the setting changed nothing in it.

- **Sizes.** When the page is put together, `sizesByText` turns each text size in px into a multiple of `--text-scale`: in the
  kit, in the blocks, in the app's own style elements and in its style attributes. Sizes in em, sizes from a variable, and
  figures of 40 px or more stay as they are. Columns that are as many as fit (`repeat(auto-fit, minmax(140px, …))`) keep
  room for as many letters. At the usual size the page is drawn exactly as before.
- **Breakpoints.** A window holds less when the text is larger. `bootTextRoom` runs in the page before the app's script and
  multiplies the widths in the app's media queries, and in what it asks `matchMedia`, by the text size. `@media (max-width: 760px)`
  then applies from 988 px down at Largest. Smaller text changes no breakpoint. Container queries keep their px.
- **Live.** A change of the setting reaches an open app and Builder's preview at once. Charts and the calendar draw again.

## A small window

`kitRoom.ts` adds a few rules at the end of the kit, for windows up to 480 px (more with larger text):

- A list row keeps about ten letters for its name. What stands behind the name goes under it when both do not fit. The head of a
  page does the same with its buttons.
- A long button goes on to a second line, a tag wraps, a toast is as wide as its words, a dialog has a smaller edge.
- A menu that would open past the edge of the window is moved into it, and a row of views scrolls to the one that is open.

The app's own styles come after the kit, so an app can still say otherwise. An app from before styles keeps its look: it gets
larger text and not these rules.

## A wide window

`wideRoom.ts` does two things. Nothing changes in a page up to 1199 px, and a record needs about 1160 px to stand beside it
(more with larger text).

- **The page takes more of the window** when it has something to put there: a list with its open record, four lanes or more, a table
  of seven columns or more, a drawing. That is up to 1440 px, or 1720 px for six lanes in a page with one view. A page with one
  column stays as narrow as it was. It goes by `--page-max` on `.page`, so an app that sets its own keeps it.
- **An open record stands beside the page, not over it.** The block `editor` does this for a record that is there already, and so does
  Mini's own record window (`openRecord.ts`). A new record still opens over the page.
  - The list can be used all the while. Another press there shows the next record, and the row of the open one is marked.
  - Words typed and not saved are kept, or come back with Undo, as when the form is closed.
  - A form nobody has typed in follows its record when a teammate changes it, and goes when the record goes.
  - Escape closes it and the keyboard is back on the row. Escape in a search beside it leaves it open.
  - When the window becomes smaller the same form stands over the page, with what was typed.
- **A list with its record in the page** (`.panes`): a record longer than the window scrolls by itself, and the next one starts at its top.

A block or an app can use it too: `mini.beside(dialog, id)` answers `false` where there is no room, and then it is `showModal()`.

The ready-made apps have a page for a record. It stands beside a list from 940 px, and beside a board or a month from 1180 px
(`ready/app.txt`, `beside`). That part is in the app's own source, so it comes with an app that is added from now on.

## Builder checks it

The final screen check looks at the app at 390 px, and then once more with the largest text. A new finding,
`layout.squeezed`, is text in a column a few letters wide. What it finds goes to the same repair step as the rest.

## Code

- `apps/builder/src/core/app/textRoom.ts`: `sizesByText`, `pageByText`, `bootTextRoom`.
- `apps/builder/src/core/app/kitRoom.ts`: the rules for a small window.
- `apps/builder/src/core/app/wideRoom.ts`: the rules for a wide window, and `bootBeside`, which is `mini.beside`.
- `apps/builder/src/core/preview.ts`, `package.ts`: put them in the page. `src/ui/usePreview.ts` hands the preview the text size.
- `apps/builder/src/core/app/smoke.ts`: the second look.
- Tests: `apps/builder/test/app-room.test.ts`, `app-wide.test.ts`, `app-smoke.test.ts`, `app-kit.test.ts`.
