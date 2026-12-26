# Tiles that lean

Settings › Labs › **Tiles that lean** (core switch `labs.tilt`, off by default).

## What it does

In the launcher's Pinned group, an app tile leans a few degrees toward the pointer as it moves over the tile, lifts a
touch, and a soft light sits where the pointer is. When the pointer leaves, the tile springs back to flat and the light
fades.

## Where the idea came from

affectUI's cards that lean toward the pointer. Mini takes only the idea: the tilt is small (at most 8°, a lean rather than
a flip), it lives on the tiles people already reach for, and the light uses the theme's own `--highlight`, so every
theme pack and both light and dark keep their look. No art, code or branding was taken.

## How it works

- `ui/shell/src/frame/launcher/tilt.ts` reads where the pointer is over the tile's button and writes four CSS variables
  (`--tilt-x`, `--tilt-y`, `--light-x`, `--light-y`) and `data-tilt="on"` on the icon. Leaving, pressing, or starting a
  drag sets `data-tilt="rest"` and the turn back to 0°, so the icon springs back on `--ease-pop`.
- `ui/shell/src/frame/launcher.css` owns the look: perspective, turn, a 1.06 lift, and the light as a radial gradient
  in `::after`.
- It stays still for touch, for a tile being dragged, and at any motion level but full. The reduced-motion forms in
  launcher.css also keep the icon flat, and forced colours hide the light.

## Not yet seen

Checked by unit tests only; not yet watched in a live Mini.
