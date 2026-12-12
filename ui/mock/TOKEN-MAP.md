# Token map: the mock's names onto the kit's

This answers item A8 of `GAPS.md`. It is read from `ui/mock/core/core.css`, the design
stylesheets and `ui/kit/src/tokens.css`. Nothing here has been run in the real app.

The mock's core has 20 `--m-*` names. The kit has 174 token names. A design sets 10 to 16
of the core's names and invents 4 to 8 of its own.

## 1. The core's names

| Core name | Kit name | Fit | Note |
|---|---|---|---|
| `--m-bg` | `--ground` | Partial | The kit has six surfaces where the core has one. See 2.1. |
| `--m-ink` | `--ink` | Direct | |
| `--m-ink2` | `--muted` | Direct, **name trap** | The kit's own `--ink2` is nearly as dark as `--ink` (`#24262d`). The core's second ink is the kit's `--muted`. |
| `--m-ink3` | `--faint` | Direct | |
| `--m-fill` | `--fill` | Derived | The kit's value is translucent black or white, so it works on any ground. A theme need not set it. See 2.2. |
| `--m-line` | `--hair` | Derived | Same as above. `--line` is an older name for the same value. |
| `--m-accent` | `--accent` | **Conflict** | The kit's accent is the person's own choice (`--sys-accent`). See 2.3. |
| `--m-on-accent` | `--on-accent` | Direct | The kit uses white in both themes. Night's dark theme needs a dark value, so a theme must be able to set it. |
| `--m-pop` | `--raised` | Direct | |
| `--m-pop-shadow` | `--pop-shadow` | Direct | A shadow is a list of values, so it needs its own check. See 3. |
| `--m-find`, `--m-on-find` | none | Missing | The kit has `--mark` (pink) for marks, but no find highlight. Leave these to the Browser. |
| `--m-font` | `--sans` | Direct | Poster sets a Helvetica stack; a system stack needs no font file. |
| `--m-mono` | `--mono` | Direct | |
| `--m-r` | `--r-xl` (12px) | Partial | The kit has six radii, 4 to 14px. See 2.4. |
| `--m-ease` | `--ease` | Direct | Same curve. |
| `--m-spring` | none | Missing | Only three designs use it. It becomes a theme's own token. |
| `--m-top`, `--m-bottom`, `--m-split` | none | Not tokens | These are layout measures of the mock. They belong to tier 2. |

Dark mode: the kit uses the class `dark`; the mock uses `data-theme="dark"`. A theme file
gives a `light` and a `dark` set and never names the selector.

## 2. Where the map is not one to one

### 2.1 One ground becomes six surfaces

The kit separates `--ground`, `--raised`, `--raised2`, `--desk`, `--side`, `--wash` and
`--field`. A design gives `--m-bg`, `--m-pop` and `--m-fill` only.

Rule: a theme must give `ground` and `raised`. The other surfaces are optional and are
derived when left out: `side` and `wash` are the ground mixed 4% towards the ink, `desk`
8%, `raised2` is `raised` mixed 3% towards the ink, and `field` equals `raised`.
The translucent tints (`--sel`, `--hover`, `--press`, `--fill`, `--fill2`, `--sel-strong`,
`--sel-strong-line`, `--focus-line`, `--hair2`, `--hair3`) are the kit's own strengths drawn in the
theme's ink rather than black or white, and `--pop`, `--pill` and `--sheet` sit on `raised`
(`raised2` for the popover and pill in dark). A theme gives none of them; Increase contrast
keeps the kit's stronger hairlines.

### 2.2 Fills, hairlines, hover and press

The kit gives these as black or white at a low opacity. They follow any ground without
help. A theme should leave them alone unless it wants a tinted line, as Pencil does
(`rgba(60, 45, 20, .16)`). Night's opaque fill `#12141b` on `#07080c` is within a step of
the kit's default over the same ground, so Night needs none of them.

### 2.3 The accent belongs to the person

`--accent` resolves to `--sys-accent`, which is the system accent or the colour picked in
Settings. The focus ring is derived from it as well. A theme that sets the accent would
take that choice away.

Rule proposed: a theme's accent is a default. It applies while the person's accent setting
is "theme" and is ignored once they pick a colour. Colours that are part of a design's
identity (Night's lamp, Poster's per-app pairs) are the theme's own tokens, not the accent.

### 2.4 One radius becomes six

Poster wants 0, Pencil 4px, Dial 10px, the rest 12px. Setting six radii by hand invites
mismatches. Rule proposed: a theme gives one number, `radius`, from 0 to 1.5, that scales
the kit's six radii. Poster is 0, Pencil 0.35, the default 1.

### 2.5 Axes the kit already runs

A theme does not set these, and gets them for free by using the kit's names:

- Sizes on touch: `--row`, `--hit`, `--hit-sm`, `--icon-hit` grow to 40 or 44px. Most of
  the hit-size faults in `GAPS.md` section B disappear once a design uses them.
- Text size: every `--fs-*` is multiplied by `--text-scale`. The designs' literal font
  sizes must become `--fs-*`.
- Motion: `--dur-*` drop to 90ms when motion is reduced. The designs' 12 to 25 literal
  durations must become `--dur-*`.
- More contrast: the kit strengthens `--hair` and `--hair2` itself.
- Liquid Glass sets `--ground`, `--desk` and `--side` to transparent. A theme that gives
  its own ground cannot also be glass. Rule proposed: a theme states `"material": "solid"`
  or `"material": "any"`; only a theme that sets no surfaces may say `any`.

## 3. A design's own tokens

These have no kit name. They live under the theme's prefix and are used by tier 3 only.

| Design | Own tokens | Type |
|---|---|---|
| Night | `--x-dim`, `--x-lamp`, `--x-lamp-hot` | colour |
| Night | `--x-glow` | shadow |
| Night | `--x-rail`, `--x-strip` | length |
| Poster | `--x-c`, `--x-k` for each of the six apps | colour pairs |
| Poster | `--x-field`, `--x-band` | length |
| Pencil | `--x-leaf`, `--x-row` | length |
| Pencil | `--x-rule`, `--x-wave`, `--x-scrawl`, `--x-tick`, `--x-circle` | image (an SVG mask) |
| Dial | `--x-c`, `--x-s`, `--x-r1`, `--x-r2` | length |

So the validator needs five value types: colour, length, duration, shadow and image. The
image type is the risky one. It should accept only a file in the theme's folder, never a
`data:` or remote address.

## 4. Night as the worked example

| Kit name | Light | Dark | Comes from |
|---|---|---|---|
| `ground` | `#eaeff5` | `#07080c` | `--m-bg` |
| `raised` | `#f6f9fc` | `#0e1017` | `--m-pop` |
| `ink` | `#212b3d` | `#e1e5ee` | `--m-ink` |
| `muted` | `#47546a` | `#a7aebf` | `--m-ink2` |
| `faint` | `#5a6780` | `#838b9e` | `--m-ink3` |
| `accent` (default) | `#1d4ed8` | `#7cc8ff` | `--m-accent` |
| `on-accent` | `#ffffff` | `#04101a` | `--m-on-accent` |
| `x-dim` | `#566278` | `#7a8399` | `--dim` |
| `x-lamp` | `#1d4ed8` | `#7cc8ff` | `--lamp` |
| `x-lamp-hot` | `#5b86f5` | `#e0f4ff` | `--lamp-hot` |

Seven kit values and three of its own give Night's colours. `fill`, `hair`, `hover`,
`press`, radii, fonts and motion stay the kit's. Night's lamp line, rail and strip are
layout and wait for tiers 2 and 3.

## 5. What this changes in `THEME-FORMAT.md`

1. The accent is a default, not an override (2.3).
2. Surfaces: two required, five derived (2.1).
3. Radius is one scale number (2.4).
4. A `material` field (2.5).
5. Five value types, with the image type limited to bundled files (3).
6. `find` colours are out of tier 1.

## 6. Does the format hold?

For colour, yes. Tier 1 carries all of Night's palette in ten values, and the kit's
contrast test (`ui/kit/src/contrastMatrix.test.ts`) can check the pairs.

Tier 1 alone will not make the app look like Night. It gives Night's colours on the
existing layout. The lamp, the dim rail and the strip need tiers 2 and 3.
