# App icons

An app's icon is drawn once, as a few stacked layers. Mini shows the layers as a glass icon in the Dock and the launcher, and moves them apart a little when a person points at the icon. This page shows how to draw one, how to check it, and what Mini does with it.

You can read it two ways:

- **Adding an icon to the Jelly pack** (Mini's own icon family). You work in the Mini repository and the tool owns the files.
- **Shipping your own icon with an app.** You draw an `icon.svg` and, if you want the depth, list layers in the manifest's `iconLayers`.

Both start with the same drawing rules, so read the first four sections either way.

## The anatomy

An icon is a stack of one to six layers on a 64 by 64 canvas. Each layer is its own SVG file, named `N-role.svg`. `N` counts from 1, back to front, with no gaps. The role says what the layer is for:

| Role | What it is |
|---|---|
| `back` | The shape behind everything: a tile, a plate, a shadow shape. |
| `body` | The main shape. **Every app icon needs one.** |
| `detail` | Marks drawn on the body: lines, a symbol, a face. |
| `accent` | A small bright touch: a dot, a spark, a badge. |

A second layer with the same role takes a digit after the role, such as `3-body2.svg`. A small icon looks like this:

```
icon/
  1-back.svg
  2-body.svg
  3-detail.svg
```

Free-standing shapes work best, with the shape drawn on the canvas rather than a square that fills it. Keep the key edges on whole units, or on multiples of 4 where the shape allows, so the 16-pixel render lands on whole pixels.

The flat icon, `icon.svg`, is those layers stacked into one file. You never draw it by hand: the tool writes it from the layers, so the two cannot drift apart.

## Colour: pick a hue, get four tones

Each icon has one hue. From the hue, the tool gives four tones, so nobody picks colours by eye:

| Tone | Used for |
|---|---|
| `light` | Highlights and the top of a gradient. |
| `mid` | The main colour of the body. |
| `deep` | The shape behind the body. |
| `shade` | Shadows and the darkest edge. |

Ask for the tones with a hue, an angle from 0 to 360:

```
node tools/app-icons/build.mjs --ramp 250
```

It prints the four tones and how they score on the light and dark backgrounds:

```
light #BADBFF  mid #51A9FF  deep #0065B0  shade #003E70
deep/light 5.11  mid/dark 6.86  mid/light 2.10
contrast ok
```

If a hue gives tones that miss a contrast rule, the last line says which one instead of `contrast ok`; pick a nearby hue. White (`#FFFFFF`) is fine for marks on the body.

**Orange is reserved.** `#FC9E3D` and its tones belong to the Mini mark and the Agent app. The check refuses that colour in any other icon, so Mini's own flower stays the one orange thing on the shelf.

## The rules, and why

`--check` reads every layer and says in plain words what it cannot accept. Each rule has a reason.

- **One to six layers, with a body.** Fewer than one is no icon. More than six turns the depth into noise, and a body gives the stack something solid to hang the rest on.
- **Numbered `N-role.svg` from 1, no gaps, with a known role.** The number is the order, so the shell can stack and move layers without guessing.
- **Each file is at most 4096 bytes.** An icon loads with the screen it sits on. Small files keep it instant.
- **The root is exactly `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">`.** Every layer shares one canvas, so they line up when stacked.
- **Plain shapes only.** No `filter`, `text`, `script`, `image`, `foreignObject` or `style` element, and no `style` or `class` attribute. These are the ways an SVG can run code, fetch something or look different from one machine to the next. Draw text as paths.
- **Colours are hex values** such as `#1D589A`, or `none`. Names, `hsl()` and `currentColor` are refused, because the tones are fixed hex values and the check compares against them.
- **Nothing points outside the file.** A `url(#id)` may only point at an id that the same icon defines, and ids are unique across the whole icon, because the layers are merged into one file for the flat icon.
- **The contrast of the tones** (see above): `deep` at least 3:1 on the light background, `mid` at least 3:1 on the dark one and at least 1.6:1 on the light one.
- **No orange** outside the Mini mark and the Agent app.

## A worked example: from a blank canvas to a passing check

This one makes a notes icon. You can follow it with your own app's folder.

**1. Pick a hue and get the tones.** Blue, 250:

```
node tools/app-icons/build.mjs --ramp 250
```

**2. Make the folder and draw the back layer.** It is the deep plate:

```
mkdir icon
```

`icon/1-back.svg`:

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
<rect x="4" y="8" width="56" height="44" rx="12" fill="#0065B0"/>
</svg>
```

**3. Draw the body, a little lower.** It uses a gradient from `light` to `mid`:

`icon/2-body.svg`:

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
<defs>
  <linearGradient id="notes-body" gradientUnits="userSpaceOnUse" x1="22" y1="14" x2="38" y2="58">
    <stop offset="0" stop-color="#BADBFF"/>
    <stop offset="1" stop-color="#51A9FF"/>
  </linearGradient>
</defs>
<rect x="4" y="16" width="56" height="44" rx="12" fill="url(#notes-body)"/>
</svg>
```

**4. Draw the detail.** Two white lines on the body:

`icon/3-detail.svg`:

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
<rect x="16" y="29" width="32" height="5" rx="2.5" fill="#FFFFFF"/>
<rect x="16" y="41" width="20" height="5" rx="2.5" fill="#FFFFFF"/>
</svg>
```

**5. Check the folder and write the flat icon.** `--dir` treats one folder as an app icon:

```
node tools/app-icons/build.mjs --dir icon --flat icon.svg
```

It prints nothing and exits 0 when the layers pass, and writes `icon.svg`. If a layer breaks a rule you get one line for each, with the file name first, for example `icon/3-detail.svg: fill "red" must be a hex colour such as #1D589A`. Fix it and run again.

**6. Keep them in step.** Add `--check` and the tool compares instead of writing, and exits 1 if `icon.svg` no longer matches the layers:

```
node tools/app-icons/build.mjs --dir icon --flat icon.svg --check
```

The app template (`tools/templates/app`) has this same three-layer icon in its `icon/` folder, so you can start from it and change the shapes and colours.

## How the shell moves the layers

The motion is a quiet cue that the icon is alive. It is built from the layers you drew and nothing else.

| Moment | What happens |
|---|---|
| The button around the icon is hovered or keyboard-focused | The layers part by depth, the back one least and the front one most. |
| The pointer moves over it | The layers lean toward the pointer. |
| It is pressed | The stack squeezes. |
| Its app is opening | The stack springs once. |

Some details:

- **Only icons drawn at 28 px or more move.** Smaller icons, such as the ones in lists and tabs, never move. At 16 px a few pixels of parting would only look like a blur.
- **One layer, or none, moves as one piece.** An icon without layers makes the same moves, just all together.
- **With reduced motion, nothing moves.** The icon only brightens.

## What the shell adds itself

Draw the icon, not its frame. The shell adds, on its own:

- the tile or glass the icon sits on;
- the light and dark look, which use the same layers in both;
- the sizes, from 16 px up.

Do not draw a rounded square around the icon to make it look like an app. The Dock already does.

## For the Jelly pack

Mini's own apps keep their layers in the repository, under `ui/shell/src/iconPacks/jelly/<app id>/`, next to the `icon.svg` that the tool writes from them. To add one:

1. Draw `N-role.svg` layers in a new folder named for the app id, as above.
2. Run `node tools/app-icons/build.mjs` to write its `icon.svg`.
3. Run `pnpm icons:check` (it runs `node tools/app-icons/build.mjs --check`). It checks every icon in the pack and fails if any `icon.svg` is out of date.
4. Commit the layers and the flat file together.

The Mini mark has its own folder, `assets/brand/mini/`, with up to twelve layers and its own rules (it may use the orange). `node tools/app-icons/build.mjs --brand` writes the Icon Composer document for it, `assets/brand/Mini.icon`, which Apple's Icon Composer opens.

## For an app that ships its own icon

An app declares its icon in the manifest:

```json
{
  "icon": "icon.svg",
  "iconLayers": ["icon/1-back.svg", "icon/2-body.svg", "icon/3-detail.svg"]
}
```

- `icon` is the flat icon, the one every older Mini and every small list uses. Write it with `--flat`, as above.
- `iconLayers` is optional: 1 to 12 paths of `.svg` files inside the package, back to front. The host serves layer `n` at `/api/v1/apps/{id}/icon/{n}`, and the shell stacks them. An app without `iconLayers` shows the flat icon, as it always did.

Draw the layers with the same rules and check them with `--dir`, as in the worked example. The package scan warns when a listed layer is missing, is not an SVG, or is over 64 KB, and that layer is not shown.

See the [manifest reference](manifest.md) for the other fields.
