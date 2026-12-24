# Drawings in Builder: how Mini draws for an app

People asked for the quality of Mini's own icons in what Builder makes: the app's icon, its pictures, its home widget and its themes.
Mini's icons are good for reasons that can be written down, so they are written down, and Builder follows them each time.

## The method

One guide per kind, in `apps/builder/static/skills/`, and the only place its rules are written:

| Guide | For |
| --- | --- |
| `draw-app-icon` | An icon: one thing, two to five solid shapes at different depths, one hue, light from the top left |
| `draw-picture` | A picture inside an app, in the app's own colours, right in light and dark |
| `design-theme` | A theme: the surfaces carry the mood, one accent, light and dark are one place |
| `design-widget` | A home widget: which shape answers the question (a ring, a chart, an agenda, a list, a number) |

Each ends with "Look, then fix". That is the part that was missing: nothing Builder made was ever looked at.

## In Builder

`core/draw/draw.ts` asks the person's model for a drawing with the guide, reads the answer, measures it, turns it into a picture and
shows the model that picture, on light and dark, large and at 16 pixels. The model says it is right (`@@OK`) or draws again. Three
drawings at most. A model that takes no pictures is told in words what was measured. When nothing good comes out the app keeps Mini's
own icon and picture, so a drawing never holds an app up or makes it worse.

- **A new app** gets its icon and the picture for its empty screen while the app is written, with nothing asked of the person. When no
  icon comes out well it has the tile in `builder-app-icons.md`.
- **A change** can ask for either ("make the icon a cactus"): the model answers with a `@@DRAW` line and Mini draws. Undo brings the old
  one back. An icon asked for in words takes the place of a symbol chosen before.
- **A theme** is measured (readable text, cards that lift off the page, one accent in light and dark, no colour too strong to fill half a
  window), then shown to the model as a small Mini window, and once more if it changed it. The person sees the same window as the preview.
- **A widget** is data, not a drawing: the app saves a shape and Mini draws it with its own cards (`builder-app-surfaces.md`).

A small-memory model draws nothing: a drawing needs the whole guide in its memory.

## What a made theme changes

The model chooses the colours, how round things are (`radius`), how deep they sit (`depth`: `flat`, `soft`, `lifted`), the foot of the side
bar (`side2`) and the chosen row (`pick`). `core/themeFinish.ts` works out the rest, the way Mini's own packs do it by hand, and writes it
as a format 2 pack (`ui/mock/THEME-FORMAT.md`): corners that belong together, shadows in the theme's own dark, the fills of buttons,
chips, tabs, rows and cards, and a few rules for the side bar. The model never writes any of that, so nothing it says reaches a stylesheet.

Every fill is moved until all four inks read on it (4.5 to 1), hovered and pressed too. A control that cannot be drawn that way in both
light and dark is left as Mini draws it. The shell checks all of it again when the theme is applied, and
`ui/shell/src/state/builderTheme.roundtrip.test.ts` holds the two together: sixty themes in random colours, none refused.

## From a chat

The guides are Agent skills in Builder's package, so the Agent lists them by itself. `builder.drawing.look.v1` gives the Agent what
Builder gives the model: what is measurably wrong, and the picture. It keeps nothing and asks for no permission. An icon drawn there goes
into `builder.draft.create.v1` as `icon`, and the app has it from its first build.

## A drawing is untrusted

A drawing comes from a model, so it is read, never passed on. `core/draw/shapes.ts` knows a short list of shapes and attributes, builds
its own tree from them and writes the file from the tree. A script, a handler, a style, text, an image, a link or an address outside the
drawing has nowhere to go. It is read again each time it comes back from storage. Colours are names (`lit`, `deep`, `accent`), not values,
which is what keeps a drawing in Mini's family and right in both modes.

The guides say never to draw a real company's logo, a product's icon or a known character, also when asked.

## Checks

`test/draw.test.ts`, `test/draw-engine.test.ts`, `test/drawing-look.test.ts`, `test/theme-make.test.ts`, and `tools/e2e/builder-drawing.e2e.mjs` in Mini's own shell.
