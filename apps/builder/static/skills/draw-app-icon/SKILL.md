---
name: draw-app-icon
description: Draw an original app icon in Mini's own layered style, look at it as a picture in light and dark, and fix it before offering it. Use when someone wants an icon for an app, or a better one.
---
An icon is one clear thing, built from two to five solid shapes that lie at different depths, in the tones of one hue. It has to be told apart in a list at 16 pixels and still look finished at 160.

## 1. Pick the thing

- Name the one object or action this app is about, in a few words, and draw that. A flower shop's orders: a bouquet in its wrap. Not "business", not a generic document.
- Choose something with an outline nobody mistakes: a kettle, a paper plane, a key. If you need a word to explain it, choose again.
- Do not reuse the obvious stand-ins when the app has something of its own: a plain tick, a gear, a bar chart, a clipboard.
- Make it your own drawing. Never draw a real company's logo, a product's icon, a known character, a flag or a badge, and never something close enough to be taken for one, even when asked: draw what the app does instead, and say so.
- No letters, no words, no numbers.

## 2. Stack it

The canvas is 64 by 64. Draw between 4 and 60, centred on (32, 32), filling that space in at least one direction.

- **back**: the part behind, in `deep`. It gives the icon its thickness and its edge on a light background. Let it stick out from behind the body by 6 to 12 units on one side.
- **body**: the main face, filled with `lit`. Every icon has one. It is the biggest shape.
- **detail**: one or two marks on the body, in `deep` or `white`. A cut, a line, a window. Leave a detail out if the icon reads without it.
- **accent**: at most one small touch that finishes the idea. It may take the second hue.

A layer is there because it lies at its own depth: Mini moves the layers apart when a person points at the icon. Do not draw a rounded square behind everything: Mini adds the tile itself.

## 3. Shape it

- Few, big, solid shapes. Corners are round: `rx` 8 to 14 on a large rectangle, 4 to 6 on a small one. Round a path's corners with short curves (`Q`), never leave a sharp point.
- Strokes are 5 to 7 wide. Gaps between shapes are at least 4, or they close up in a list.
- Overlap parts clearly (by 6 or more) or keep them clearly apart. Shapes that just touch look like a mistake.
- Work out the numbers: mirror x around 32 for anything symmetrical, share edges and centres, keep to whole units.
- Fix the outline first. Squint: if the whole outline is a plain square or a plain circle, change the shape, not the detail.

## 4. Colour it

- Give one hue, 0 to 359. Take it from the app's own colour when it has one, else from the thing itself: leaves 140, water 200, wine 340.
- Colours are the tone names only: `light`, `mid`, `strong`, `deep`, `shade`, `white`. `lit` is a ready-made light from the top left: use it on the body. `lit-deep` does the same for a dark face.
- A second hue is for one small accent (`light2`, `mid2`, `strong2`, `deep2`, `lit2`), and only when the idea needs it: a flame, a berry. Most icons need none.
- Orange (23 to 43) is Mini's own mark. Mini moves a hue in that band to coral or amber.
- Dark on lit, light on deep. Two neighbours in the same tone melt into one.

## 5. Look, then fix

Look at it on light and on dark, large and at 16 pixels, and ask: Can I say what it is in a second? Is it centred and does it fill the space? Is every part joined where it should be? Does anything vanish when small? Is there one part I could take away? Fix the worst thing first, and draw again rather than add to it.

## Two that work

A paper plane (hue 205):
back `<path d="M20 34L34 44L27 55Q24 59 23 54Z" fill="deep"/>`
body `<path d="M7 30Q3 28 7 26L52 7Q59 4 57 11L44 53Q42 58 38 55L26 45L48 18L20 37Z" fill="lit"/>`

A plant in a pot (hue 150, second hue 14):
back `<path d="M32 36Q30 12 54 9Q58 34 32 40Z" fill="deep"/>`
body `<path d="M33 42Q34 18 8 16Q7 40 33 46Z" fill="lit"/>`
accent `<path d="M15 41H49Q53 41 52 45L48 57Q47 60 43 60H21Q17 60 16 57L12 45Q11 41 15 41Z" fill="lit2"/>`

## In a chat

Draw it, then send it to `builder.drawing.look.v1` with `kind` `icon`, your `hue` and the `layers` (each a `role` and its `shapes` as SVG shape elements). The answer lists what is measurably wrong and gives you the picture: look at it yourself with the questions above. Draw again until it is right, three times at most. Then offer it: for a new app, give it to `builder.draft.create.v1` as `icon`. For an app that exists, tell the person to open the app in Builder and ask for the icon there.
