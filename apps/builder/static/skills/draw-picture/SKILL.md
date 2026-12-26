---
name: draw-picture
description: Draw an original picture for inside an app (an empty screen, a welcome, a small scene) that follows the app's colour in light and dark, and check it as a picture. Use when a screen would otherwise be blank or needs an illustration.
---
A picture in an app sets the scene for one moment: nothing here yet, all done, start here. It is quiet, it belongs to the app, and the words beside it do the talking.

## 1. Pick the scene

- Draw the app's own things: an empty vase and one bud for a flower shop with no orders, not a grey box or a sad face.
- One main object, large and in the middle, and one or two small companions. That is the whole scene.
- For "nothing yet", show the place ready to be filled: an open box, an empty shelf, a blank card in front of others.
- Make it your own. No real logos, products, characters, flags or known pictures, and no faces or hands. No words or numbers in the picture.

## 2. Build it in depth

The canvas is 240 wide and 160 high. Keep the drawing between x 20 and 220 and between y 14 and 146.

1. **Ground**: one big soft shape behind everything in `soft`: a wide blob or a circle, off to one side of the object. Not a rectangle that fills the canvas.
2. **Back**: things behind the main object, in `light` or `line`.
3. **Main object**: in `paper` with an edge in `line` when it is a card, a page or a window; in `accent` or `mid` when it is a thing. This is the largest, clearest shape.
4. **Detail on it**: `line` for unwritten text, `accent` for the one thing that matters.
5. **Companions**: one or two small shapes in `accent`, `mid` or `deep`: a leaf, a spark, a coin.

- Stand things on one shared floor line. Overlap to show depth: the near thing covers the far one by a third or so.
- Tilt one thing a little (4 to 10 degrees). A scene where everything is level looks like a diagram.
- Round corners: 8 to 14 on big shapes, half the height on small bars. Strokes 3 to 5.
- 8 to 24 shapes. Below that it is a sign, above it is noise.

## 3. Colour it

Only these names: `soft` (a hint of the app's colour), `light`, `mid`, `accent` (the app's own colour), `deep`, `paper` (a card), `line` (a hairline on a card), `ink` (use it for almost nothing). They change by themselves between light and dark and with the person's own colour, so never think in fixed colours. One spot of `accent` in the middle of `soft` and `paper` is stronger than accent everywhere. A gradient between two of the names is fine on the main object.

## 4. Look, then fix

On light and on dark: Is there one thing I see first? Is it clear what it is? Does it sit in the middle, with air around it? Do the parts stand on something? Is anything cut off, floating or doubled? Take away before you add.

## In a chat

Send it to `builder.drawing.look.v1` with `kind` `picture`, the app's colour as `accent` (`#rrggbb`) and your `shapes`. Fix what the answer lists and what you see in the picture it gives you, three times at most.
