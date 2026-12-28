# Made apps in a small window and with larger text (Builder)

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

## Builder checks it

The final screen check looks at the app at 390 px, and then once more with the largest text. A new finding,
`layout.squeezed`, is text in a column a few letters wide. What it finds goes to the same repair step as the rest.

## Code

- `apps/builder/src/core/app/textRoom.ts`: `sizesByText`, `pageByText`, `bootTextRoom`.
- `apps/builder/src/core/app/kitRoom.ts`: the rules for a small window.
- `apps/builder/src/core/preview.ts`, `package.ts`: put both in the page. `src/ui/usePreview.ts` hands the preview the text size.
- `apps/builder/src/core/app/smoke.ts`: the second look.
- Tests: `apps/builder/test/app-room.test.ts`, `app-smoke.test.ts`, `app-kit.test.ts`.
