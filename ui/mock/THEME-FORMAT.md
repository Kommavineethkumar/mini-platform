# A theme format for Mini (proposal)

Status: a proposal, nothing is built. It rests on the audit summarised in `GAPS.md`.

## What the format has to carry

Measured across the seven core designs:

- about 10-15% of a design is token values (colour, radius, spacing);
- about 55-80% is where things sit and how they are drawn (layout and markup, no logic);
- each design has one small scripted piece: Dial's fan, Pearl's shelf, Pencil's drawer,
  Night's lamp and bookmarks popover, Spine's pointer lens, Poster's list toggle.

So a tokens-only format would let people recolour a theme but not make Dial or Poster.
A new layout language would be a worse copy of CSS. Free CSS and script are ruled out by the
project's own decisions (a plugin never gets DOM access to the host; nothing typed by a person
reaches a stylesheet unvalidated) and by the fact that the shell has no content security policy.

## Recommendation: one manifest, three tiers

A theme is a folder with a `theme.json` and, optionally, one stylesheet and bundled assets.
It ships as the existing manifest kind `pack`. Each tier is optional and builds on the one before.

### Tier 1: tokens (recolour and resize)

Values for the kit's existing tokens, given for light and dark. This is the only tier that
reaches inside the apps, because apps read the kit's tokens.

- Validated by type: a colour, a length inside a range, a duration inside a range, a font that
  is either a system stack or a font file in the folder.
- Checked automatically with the existing contrast tests; a theme that fails is refused with
  the failing pair named.
- A theme may add its own tokens under its own prefix (`--x-lamp`), for use in tier 3.

### Tier 2: layout (pick and place built-in parts)

The shell publishes a fixed set of parts and the places each can go. A theme chooses.

| Part | Choices |
|---|---|
| App switcher | `rail`, `strip`, `dock`, `fan`, `island` |
| Lists (tabs, chats, bookmarks) | `sidebar`, `strip`, `card`, `shelf`, `drawer` |
| Field | `top`, `bottom`, `island` |
| Working signal | `pill`, `dot`, `banner`, `mark` |
| Narrow-window rule | `drawer`, `sheet`, `strip` |

The scripted pieces (fan, shelf, drawer, lamp) are built into the shell as parts with
parameters (radius, item size, open on hover or on press). A theme selects them by name;
it never ships script. This extends what already exists: the Layout editor's validated
`layoutEdit.v1` override keyed by region id, and the planned `shellStageMode`.

### Tier 3: scoped CSS (draw the parts your way)

One stylesheet, passed through a sanitiser before it is applied.

- Selectors may only target published part names and states:
  `[data-part="tab"]`, `[data-state~="current"]`, `[data-state~="working"]`.
- An allow-list of properties; no `@import`; `url()` only for files in the theme's folder.
- The existing guard stays: the regions that hold the way back (switcher, palette, settings)
  can never be hidden, moved off screen or made unclickable.
- Applied inside `@layer theme` and `@scope (.shell)`, so it cannot outrank the shell's
  accessibility rules (focus ring, reduced motion, forced colours).

This tier is what makes Pencil's hand-drawn marks and Poster's large type possible.

## Example

```json
{
  "kind": "pack",
  "theme": {
    "id": "night",
    "name": "Night",
    "extends": "base",
    "tokens": {
      "dark":  { "ground": "#07080c", "ink": "#e6e8ee", "accent": "#7cc8ff", "x-lamp": "#7cc8ff" },
      "light": { "ground": "#eef1f6", "ink": "#12141a", "accent": "#2a6fd6", "x-lamp": "#2a6fd6" }
    },
    "layout": {
      "switcher": { "part": "rail", "side": "left", "width": 44 },
      "lists":    { "part": "strip", "shows": "focused-app" },
      "field":    "top",
      "working":  "dot",
      "narrow":   "strip"
    },
    "style": "night.css"
  }
}
```

The colour values above are placeholders, not Night's real ones.

A modder copies a theme folder, changes `id` and `name`, and edits values. `extends` lets a
theme be a small difference from another one.

## What stays out of reach

- Script of any kind.
- The inside of an app, beyond the tokens it already reads.
- Hiding the way back, the window's top edge, or the drag region.
- New parts. A design that needs a part the shell does not have (the first Dial, the first
  Pearl) is a change to the shell, made once, then available to every theme.

## Cost and open questions

- Night, Poster, Pencil, Shapes and Spine fit once the shell has `rail`, `strip` and `drawer` parts.
  Dial and Pearl each need a new part (`fan`, `island` with `shelf`) built in the shell first.
- The real sidebar and pane top band need stable `data-part` and `data-state` names. That is a
  public contract from then on; renaming one breaks other people's themes, so it needs a version.
- Unanswered: whether the shell can list browser tabs and Agent chats at all (see `GAPS.md`, A2).
  If it cannot, the "lists" row above shrinks to what the shell owns.
- Tier 3 is the expensive tier to build and to keep safe. Tiers 1 and 2 can ship without it.

## What is built (ui/shell)

This section records the format as the shell reads it today. Where it differs from the proposal above, this section is right.

One file, `theme.json`: `{ "kind": "pack", "theme": { id, name, material, radius, layout, frame, frameOptions, style, tokens } }`
(a format 2 file also has `format`, `scales` and `components`, below).
Anything else in the file is an error, and every error is listed.

| Field | Tier | What it does | Code |
|---|---|---|---|
| `tokens.light`, `tokens.dark` | 1 | Seven surfaces, three inks, an optional accent pair, and up to 24 own `x-…` colours. Checked for contrast. | `state/themePack.ts` |
| `radius` | 1 | One number from 0 to 1.5 that scales the kit's six radii. | `state/themePack.ts` |
| `material` | 1 | `solid` keeps the pack's surfaces under Liquid Glass; `any` gives way to it. | `state/themePack.ts` |
| `layout.sidebar` | 2 | `full`, `rail` or `hidden`. Applied once when the pack is chosen. | `state/packLayout.ts` |
| `layout.density` | 2 | `comfortable` or `compact`. Applied once when the pack is chosen. | `state/packLayout.ts` |
| `style` | 3 | A stylesheet in the closed dialect below, as text. | `state/packStyle.ts` |

The stylesheet dialect:

- Parts: `sidebar`, `app`, `item`, `topbar`, `pane`, `pane-head`, `palette`, `palette-item`, `note`, `note-badge`, `note-button`,
  written `[data-part="pane"]`. `note` is First look's card (an app's note the first time a version is opened): its arrow takes the
  card's background, and the badge tint and the focus ring take its text colour, so setting `background` and `color` on `note` is enough.
- State: `[data-state~="current"]` on `app`, `item`, `pane` and `palette-item`. Also `:hover`, `:active`, `:focus-visible`.
- Properties: colour, background, borders, radius, shadow, type, padding, gap and transition.
- Not allowed: at-rules, `url()`, backslashes, `!important`, any other selector, and any property that hides, moves or
  resizes a part or removes a focus ring.
- Limits: 8 KB, 60 rules, 24 declarations a rule.

The stylesheet lives inside `theme.json` as text, not as a second file, so a person's own pack stays one file.

Frames replaced the placeable parts of tier 2. A frame is a named way the shell draws around its pages (the app
switcher, the lists, the field and the working signal); a pack names one and may tune it. The sections below say how.

### Added: `frame` and `frameOptions`

| Field | What it does | Code |
|---|---|---|
| `frame` | One of `classic`, `lamp`, `ruler`, `leaf`, `wall`, `poster`, `island`, `dial`, `sheet` or `tint`. `classic` is Mini's own drawing and is what a pack with no `frame` gets. Any other word is an error. | `state/frameOptions.ts`, `state/themePack.ts` |
| `frameOptions` | Numbers, choices and switches from the chosen frame's own table (`FRAME_OPTIONS`), each checked by type and range, with defaults filled in. Written as `--fo-*` values and `data-fo-*` marks. Nothing in it is CSS or script. | `state/frameOptions.ts` |

The shell writes `data-frame` on the root for the frame in use. The frame draws the switcher, the lists and the field
itself, so a pack no longer places them. The app's main field is placed by the frame as well; the `pack` message no longer carries `layout.field`.

### Retired: `layout.switcher`, `layout.lists` and `layout.field`

These three keys were read by the classic shell before frames existed. They are retired: a file that names them is still
accepted, the keys are ignored, and the shell draws nothing for them. They are not an error and not refused, so a person's
saved pack keeps its id and its choice, and it is written back without them the next time the saved list is written
(`packFile` and `addUserPack`). Their old values were `side`, `dock`, `island`, `strip` or `fan` for `switcher`, `drawer`,
`card` or `shelf` for `lists`, and `top`, `bottom` or `island` for `field`. A theme file that sets `frame` gets the same
places from its frame instead.

The `pack` message (CONTRACT § 5) no longer sends `layout`; the SDK's `parsePackLayout` and `data-pack-field` stay for
older shells, and an app that follows `data-pack-field` keeps working unchanged.

### Added: `layout.working` and `layout.narrow`

| Field | What it does | Applied |
|---|---|---|
| `layout.working` | `pill`, `dot`, `banner` or `mark`: where the shell shows that an app is working. | `data-pack-working` on the root (left off for `pill`). `dot` is a pulsing dot on the app's button in the switcher, `mark` a blinking bar at its edge, `banner` a line along the top of the app's pane. |
| `layout.narrow` | `drawer`, `sheet` or `strip`: what the sidebar becomes under 800 px. | `sheet`: `data-pack-narrow` on the root, and the slide-over sidebar comes up from the bottom edge. `strip`: the rail stays on screen (`narrowHides`, `state/packLayout.ts`). `drawer` is Mini's own rule and changes nothing. |

The activity pill in the top band stays for every `working` value, because it also carries "needs you" and opens the
activity list; the field adds a second signal and does not move the pill. With motion reduced the signals are drawn
steady. A person's own "hide the sidebar" wins over `strip`. Night sets `dot` and `strip`, Pearl `dot`, Spine and
Pencil `mark`, Poster `banner`.

### Added: the `working` state

`[data-state~="working"]` on `app` and `pane`. It is on while the app reports that it is busy, in focus or not. The
shell marks the app's sidebar button and its pane with `data-working`. Night uses it for a brighter lamp.

### Added: `extends`, for a mod

A file can say `"extends": "night"` and give only what it changes:

```json
{ "kind": "pack", "theme": { "extends": "night", "id": "night-amber", "name": "Night, amber",
  "tokens": { "dark": { "x-lamp": "#ffb454" } } } }
```

- It can name a pack that ships with Mini or one the person has already added. It needs its own `id`.
- `tokens.light`, `tokens.dark` and `layout` are laid over name by name. Every other field replaces the first pack's.
- The mod is stored as a whole theme file with no `extends`. It passes every check, and a later change to the pack it
  came from does not reach it.
- Surfaces the first pack left Mini to work out are fixed values by then. A mod that moves `ground` should give the
  other surfaces too.
- `extends` is read only when a file is added (`addUserPack` in `state/themePack.ts`). The packs that ship with Mini
  are written out in full.

### Added: a theme pack as a package

A theme pack can also be an installable package, so it can sit in a catalogue (the bundled one, a portal's, or a file
someone hosts) and be installed, updated and removed like any other package.

- The package is of kind `pack` with `pack.type: "theme"`. Its manifest carries the same theme block a `theme.json`
  does, under `pack.theme`. It has no code and no screen of its own.
- Scaffold one with `node tools/create-app.mjs <name> --kind pack --pack-type theme`, check it with `mini app check`,
  pack it with `mini app pack`.
- The shell reads the theme block of every installed, enabled pack of this type (`readInstalledPacks` in
  `state/themePack.ts`). Each passes the same checks as a file a person adds. One that fails is left out.
- It is listed in Settings › Appearance › Theme pack after the built-ins, marked "(installed)". The Library labels the
  package "Theme pack".
- A pack whose `id` is taken by a built-in, or by an earlier installed pack, is left out. Where a person has added a
  pack of their own with the same `id`, their own is the one listed.
- Removing or turning off the package removes the pack from the list. If it was the chosen pack, Mini goes back to its
  own colours.
- The installed packs are also kept on the device (`mini.themePacks.installed`), so the chosen one is drawn at start,
  before the host has answered with the app list.
- `extends` is not read in a package: the theme block is written out in full.

`apps/theme-dusk` is the worked example (`dev.mini.theme-dusk`, in the bundled catalogue). A package from another
publisher must use its own id prefix: the host turns off a `dev.mini.*` package that did not come from Mini.

### Added: `wipe`, how a pack arrives

With the Theme wipe lab on (`labs.wipe`), choosing a pack sweeps it across the window behind a line. A pack can say how,
in an optional block. Every key is optional; a pack with no `wipe` arrives Mini's way (from the right, an `ink` line,
a square knob).

```json
"wipe": { "from": "left", "line": "x-rule", "handle": "none" }
```

| Field | What it does |
|---|---|
| `from` | `right`, `left`, `top`, `bottom`: the side the new look comes in from. `point`: a circle that opens from where the person clicked, or from the middle. |
| `line` | The line's colour, as a token: `ink`, `muted`, `faint`, `accent`, or one of the pack's own `x-` tokens that both modes give. Never a colour or CSS. |
| `handle` | `square`, `round` or `none` (the line alone). |

Anything else in the block is an error, as everywhere in the file. The incoming pack's `wipe` is used; switching light and
dark uses the `wipe` of the pack in use. `packFile` writes it back, so Export and a person's saved packs keep it, and a mod
made with `extends` inherits it unless it gives its own. Pencil, Poster and Shapes ship with one
(`state/themeWipe.ts`, `state/themePack.ts`).

### Added: `welcome`, the getting-started list

With the Rehearsal lab on (`labs.rehearse`), a new person gets a short getting-started list, and every step can be seen
done on their own screen before they try it. A pack, above all one a company publishes through the portal to the people
who join it, can title the list and choose its steps, in an optional block:

```json
"welcome": { "title": "Welcome to Acme", "steps": ["agent", "split", "palette"] }
```

| Field | What it does |
|---|---|
| `title` | Plain text, 1 to 40 characters, one line. Defaults to "Getting started". |
| `steps` | 1 to 5 names from Mini's own catalogue, in the order to show them: `palette`, `split`, `look`, `agent`, `labs`. Each names at most once. |

A pack cannot add a step of its own: every step's words, rehearsal and button are Mini's, so a pack chooses and orders,
and never adds anything that runs. Anything else in the block is an error, as everywhere in the file. `packFile` writes it
back, and a mod made with `extends` inherits it unless it gives its own (`state/rehearse.ts`). The list also takes the
pack's style through the parts `welcome`, `welcome-step` and `ghost`.

### Added: `format` 2, `scales` and `components` (how the controls look)

A theme says `"format": 2` to describe how the kit's controls look, not only what colours they use. A format 2 theme may carry two more keys, and the file is still one `theme.json`.

| Key | What it does |
|---|---|
| `format` | `1` (the default when absent) or `2`. `scales` and `components` need `2`. Anything else is an error: `theme.format must be 1 or 2`. A format 2 theme must have `"material": "solid"`. |
| `scales` | Names for values a theme uses more than once. `radii`: a name to a whole number 0 to 40, or `"round"`. `shadows`: a name to 1 to 3 layers `{ x, y, blur, spread, color, inset }`, where `color` is `$token` or `$token@N`. At most 16 radii and 12 shadows. A name is a lowercase letter, then lowercase letters, digits or hyphens, 21 characters at most. The limits of a layer are listed under "Scales in detail". |
| `components` | Component, then state, then slot, then a value. The names are the closed set in the table below; anything else is an error. |

A value is one of five kinds, and each slot takes exactly one:

- `fill`: `$token` or `$token@N` (N is 1 to 99). A `@N` colour is flattened over the mode's `ground` into an opaque colour. A token that already carries transparency (`hair`, or an `x-` colour written with 8 digits) cannot take `@N`.
- `ink`: `$token` only, never `$accent` or `$on-accent`.
- `radius`: `$name` from `scales.radii`, or a whole number 0 to 40.
- `elevation`: `$name` from `scales.shadows`, or `none`.
- `weight`: 400 to 700 in steps of 50.
- A few slots are a single word that switches something on (`enum:pill` and the like). Those are the marks.

`$token` names the theme's own colours for the mode being drawn: the seven surfaces, `ink`, `ink2`, `muted`, `faint`, `accent`, `on-accent`, `hair`, `find`, `on-find` and every `x-` token. `$accent` means the person's accent, so a look follows the accent they choose.

**Scales in detail.** The file is refused, with the path of the value, when any of these is broken:

- A scale name matches `^[a-z][a-z0-9-]{0,20}$`: a lowercase letter first, then lowercase letters, digits or hyphens, 21 characters at most.
- A shadow has 1 to 3 layers. A layer may only have the keys `x`, `y`, `blur`, `spread`, `color` and `inset`; any other key is an error.
- `x`, `y` and `spread` are whole numbers from -40 to 40. `blur` is a whole number from 0 to 80. `inset` is `true` or `false`, nothing else.
- An omitted `x`, `y`, `blur` or `spread` is 0, and an omitted `inset` is `false`. `color` has no default and is required.
- `color` is `$token` or `$token@N` (N is 1 to 99), as for a `fill`, and `$accent` is allowed. A token that already carries transparency cannot take `@N`.
- A shadow, written out as CSS, is at most 79 characters. The count is the whole value: every layer is written with all four lengths (an omitted one as `0px`), `inset ` where it applies, and `, ` between layers. A colour counts as its hex: 7 characters (`#rrggbb`), or 9 (`#rrggbbaa`). A token that carries its own transparency (such as `hair`) is already 9, and `@N` makes a 7-character token 9; `$accent` follows the same rule. Three layers with long numbers do not fit.
- `"round"` is a value only in `scales.radii`. A component's `radius` takes `$name` or a whole number 0 to 40, so a literal `"round"` there is an error; write `$name` for a radius scale entry that is `"round"`.

**The marks.** Ten slots set no colour or size; they switch a shape on. They are `tab-pill`, `row-sel-ink`, `row-sel-tile`, `row-sel-badge`, `chip-sh`, `chip-glyph`, `check-circle`, `check-dashed`, `ph-accent` and `label-plain`, written on the root as `data-look`. The CSS behind a mark is off under forced colours, `prefers-contrast: more` and Increase contrast, so a person who needs the kit's own plain look gets it, and a look adds no transition or animation.

**Contrast rules**, checked for light and dark when the file is read, in the same style as the rules above:

- C1: every `fill` is an eighth surface. `ink`, `ink2`, `muted` and `faint` must keep 4.5:1 on it. A fill that uses `$accent` is checked with a black and a white accent; there `faint` needs 3:1, and the others still need 4.5:1.
- C2: `row.selected.ink` keeps 4.5:1 on the selected row's fill (on `ground` if there is none), and `chip.rest.glyph`, when a theme sets it, keeps 3:1 on the chip's fill (on `raised` if there is none). The glyph slot is optional: Mist sets none, so its chip icons take the chip's own ink.
- C3: when `field.rest.elevation` (and `field.hover.elevation`) is set, one layer must be a solid edge: not inset, `blur` 0, `spread` 1 or more, a colour with no transparency and not `$accent`, and 3:1 against all seven surfaces.
- C4: a fill with `$accent@N` has to pass C1 with the two extreme accents, which in practice limits N.
- C5: the kit's own washes. A chip takes `--sel` on hover, and `--press` over `--sel` on press; the selected shell tab takes `--hover` over its fill. A theme cannot set these washes. Light is black at .035 (hover), .06 (sel) and .065 (press); dark is white at .045, .085 and .075. The composite of the wash over the fill is checked: `ink`, `ink2` and `muted` must hold 4.5:1 on it, and the glyph mark 3:1 where the slot has one. `faint` is not checked, because the kit never draws it on these fills. A refusal reads `<mode>: <ink> <hex> on <component>.<state>.fill while hovered|pressed <hex> is N:1, and it needs M:1`, for example `dark: muted #a8a8a8 on chip.rest.fill while hovered #404040 is 4.36:1, and it needs 4.5:1`. A chip-only token such as `x-chip` tunes the chip fill without moving the other fills that share `x-lift`.

**Old shells.** A shell built before this format refuses a format 2 file whole, with `theme.format is not part of a theme file`. It never draws half of it. An old app SDK inside a new shell ignores the look and shows the default.

#### The slot table

One row per slot: the component, its state, the slot, the kind of value, and what it changes. A slot that is not in this table does not exist. The `tile-accent`, `tile` and `group` slots work only on the kit's own `Tile` and `Group`; a plain element with no class is not themed. `row.selected.tile-fill` and `row.selected.badge-fill` work only on the kit's `ListRow`.

| Component | State | Slot | Kind | What it changes |
|---|---|---|---|---|
| `tab` | `rest` | `shape` | `enum:pill` | Tabs become pills (the mark `tab-pill`). |
| `tab` | `selected` | `fill` | `fill` | The selected tab's background. |
| `seg` | `rest` | `fill` | `fill` | The segmented control's track. |
| `seg` | `rest` | `radius` | `radius` | The segmented control's track corners. |
| `seg-thumb` | `rest` | `fill` | `fill` | The sliding thumb's background. |
| `seg-thumb` | `rest` | `radius` | `radius` | The thumb's corners. |
| `seg-thumb` | `rest` | `elevation` | `elevation` | The thumb's shadow. |
| `row` | `rest` | `radius` | `radius` | Corners of a list row. |
| `row` | `hover` | `fill` | `fill` | A row's background under the pointer. |
| `row` | `selected` | `fill` | `fill` | A selected row's background. |
| `row` | `selected` | `ink` | `ink` | A selected row's text, in place of its muted text (the mark `row-sel-ink`). Checked against the selected fill, 4.5:1. |
| `row` | `selected` | `tile-fill` | `fill` | The tile in a selected row (the mark `row-sel-tile`). Kit rows only: the classic sidebar and app-drawn rows do not read it. |
| `row` | `selected` | `badge-fill` | `fill` | The count badge in a selected row (the mark `row-sel-badge`). Kit rows only: the classic sidebar and app-drawn rows do not read it. |
| `tile` | `rest` | `fill` | `fill` | A tile's background. Only through the kit's `Tile`; a plain element is unthemed. |
| `tile` | `rest` | `radius` | `radius` | A tile's corners. Only through the kit's `Tile`. |
| `tile` | `rest` | `elevation` | `elevation` | A tile's shadow. Only through the kit's `Tile`. |
| `tile-accent` | `rest` | `fill` | `fill` | The background of a tile with the accent tone. Only through the kit's `Tile`. |
| `tile-accent` | `rest` | `elevation` | `elevation` | The shadow of a tile with the accent tone. Only through the kit's `Tile`. |
| `badge` | `rest` | `fill` | `fill` | A neutral count badge's background. |
| `badge` | `rest` | `radius` | `radius` | A badge's corners. |
| `chip` | `rest` | `fill` | `fill` | A chip's background (not a toned or pressed chip). |
| `chip` | `rest` | `radius` | `radius` | A chip's corners. |
| `chip` | `rest` | `elevation` | `elevation` | A chip's shadow (the mark `chip-sh`; not a toned or pressed chip). |
| `chip` | `rest` | `glyph` | `ink` | The colour of a chip's glyph (the mark `chip-glyph`). Optional, and Mist sets none, so its chip icons take the chip's ink. Checked against the chip fill, 3:1, and under the kit's hover and press washes (C5). |
| `button` | `rest` | `fill` | `fill` | A plain button's background. |
| `button` | `rest` | `radius` | `radius` | A button's corners. |
| `button` | `rest` | `elevation` | `elevation` | A button's shadow at rest. |
| `button` | `hover` | `elevation` | `elevation` | A button's shadow under the pointer. |
| `check` | `rest` | `shape` | `enum:circle` | Checkboxes become circles (the mark `check-circle`). |
| `check` | `rest` | `edge` | `enum:dashed` | A checkbox's unchecked edge becomes dashed (the mark `check-dashed`). |
| `field` | `rest` | `radius` | `radius` | A text field's corners. |
| `field` | `rest` | `elevation` | `elevation` | A text field's edge and glow at rest. It must hold a solid 1px edge layer of 3:1 against every surface. |
| `field` | `hover` | `elevation` | `elevation` | A text field's edge and glow under the pointer. The same edge rule. |
| `field` | `rest` | `placeholder` | `enum:accent` | Placeholder text takes the accent (the mark `ph-accent`). |
| `card` | `rest` | `fill` | `fill` | A card's background. |
| `card` | `rest` | `radius` | `radius` | A card's corners. |
| `card` | `rest` | `elevation` | `elevation` | A card's shadow. |
| `group` | `rest` | `fill` | `fill` | A group's background. Only through the kit's `Group`; a plain element is unthemed. |
| `group` | `rest` | `radius` | `radius` | A group's corners. Only through the kit's `Group`. |
| `group` | `rest` | `elevation` | `elevation` | A group's shadow. Only through the kit's `Group`. |
| `label` | `rest` | `weight` | `weight` | The weight of small labels, 400 to 700 in steps of 50. |
| `label` | `rest` | `case` | `enum:plain` | Small labels are written in plain case, not capitals (the mark `label-plain`). |
| `popover` | `rest` | `fill` | `fill` | The background of a floating panel anchored to a control: a menu, popover, dropdown, picker panel or context menu. Tooltips, toasts and scrims are not popovers. |
| `popover` | `rest` | `radius` | `radius` | A floating panel's corners. A tall, narrow or tiny panel keeps its own limit, so it never turns into a pill. |
| `popover` | `rest` | `elevation` | `elevation` | A floating panel's shadow, and the shadow of a dialog. |
| `dialog` | `rest` | `radius` | `radius` | The corners of a modal or side panel (a dialog or a sheet). Its shadow is the popover elevation. |

#### What format 2 cannot set

The slot table is a closed set. A format 2 theme cannot set:

- The segmented control's track elevation or ring (`seg` has a fill and corners only).
- A tab's background at rest or on hover, or a tab's corners (a tab has `shape` and a selected fill only).
- The ink of a tile or a badge.
- A button's ink, or button variants such as primary and danger (a button has one fill, one corner radius and two elevations).
- A chip's fill on hover or press.
- A link's colour (links are not themeable; the kit leaves the underline as it is).
- A divider's weight (the colour of a divider is the `hair` token).
- A heading's size, weight or letter-spacing (only the weight and case of small labels are slots).
- The font family.

Anything beyond this list is a change to the kit, made once, and then available to every theme.
