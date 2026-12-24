# An app's name and icon

People who built apps said: "They are not getting any icons. There is no control over changing the name."

## What was wrong

Seen by making an app from a sentence and using it in Mini's own window, light and dark.

| Where | What happened |
| --- | --- |
| Sidebar, All apps, search, the pane's title, the installed notice | A thin black outline (a box, a note) beside Mini's own coloured icons, so it read as one of Mini's buttons. In dark mode it could not be seen. |
| Mini's sidebar, under Builder | Every app had Builder's icon. |
| Adding an app | The review showed a grey stand-in, since the app was not installed yet. |
| Changing the icon | There was no way, by hand or by asking. |
| Renaming | It worked in Builder and nowhere else: the installed app, and the heading inside the app, kept the old name, while Publish said "This version is in your Mini". |

An app's icon is drawn as an image, and an image has no text colour to follow, so an outline in `currentColor` is always black.
Builder shipped exactly that.

## The icon

One drawing (`apps/builder/src/core/appIcon.ts`): a rounded tile in one colour with a symbol, or the app's initials, in white. It
is the package's `icon.svg`, so Mini shows it everywhere it shows the app, and it is what Builder shows on Start, in Publish, in
About this app and in Mini's sidebar.

What it is made of, first match wins:

1. What the person chose (`Draft.icon`): a symbol or initials, and a colour. Either can be left to the app.
2. An icon that was asked for and drawn for the app (`builder-drawing.md`), which has no tile.
3. The symbol the model named for the app, in the app's own accent colour.
4. The app's initials, on a colour that stays the same for that app.

The symbols are the kit's, and 56 more for what tools at work and at home are about (a cart, a truck, a receipt), drawn from the
same set by the same generator (`tools/icons/app-glyphs.json`). They live in Builder, so no other app loads them.

**Apps already installed** have the old outline in their package. The host puts such an icon on a tile when it serves it
(`crates/mini-host/src/icon_tile.rs`), for any app that is not Mini's own, so they look right without being added again. The
package on disk is not changed. The next time the app is added from Builder it brings its own tile, in its own colour.

**A changed icon shows at once.** The address of an app's icon is the same for every version, and a page keeps the picture it has.
The shell ends the address with the package's mark once the package changed while the window was open (`state/iconFresh.ts`).

## What was considered

- **Drawing each icon with the model.** Pictures from a language model are uneven, and a bad icon is worse than a plain one. A
  symbol from a set that already looks right was chosen.
- **Tiles in the shell only.** The Agent, Notes, the Dashboard and a phone read the same address and would still show the outline.
- **Uploading a picture.** Useful for a company's mark; left for later, since a picture needs its own size and content checks.
