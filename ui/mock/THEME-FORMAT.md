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

One file, `theme.json`: `{ "kind": "pack", "theme": { id, name, material, radius, layout, style, tokens } }`.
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

- Parts: `sidebar`, `app`, `item`, `topbar`, `pane`, `pane-head`, `palette`, `palette-item`, written `[data-part="pane"]`.
- State: `[data-state~="current"]` on `app`, `item`, `pane` and `palette-item`. Also `:hover`, `:active`, `:focus-visible`.
- Properties: colour, background, borders, radius, shadow, type, padding, gap and transition.
- Not allowed: at-rules, `url()`, backslashes, `!important`, any other selector, and any property that hides, moves or
  resizes a part or removes a focus ring.
- Limits: 8 KB, 60 rules, 24 declarations a rule.

The stylesheet lives inside `theme.json` as text, not as a second file, so a person's own pack stays one file.

Every placeable part of tier 2 is now built. The sections added below say how each one is drawn and where it differs
from the proposal above.

### Added: `layout.switcher`

| Field | What it does | Applied |
|---|---|---|
| `layout.switcher` | `side`, `dock` or `island` (`strip` and `fan` are described below). `dock` lays the sidebar's rail along the bottom edge; `island` draws that dock as one floating capsule, as wide as what it holds. | For as long as the pack is on, and only while the sidebar is a rail. The full and hidden sidebars are drawn as ever. Liquid Glass keeps its own sidebar. |

Pearl uses it (`sidebar: rail`, `switcher: island`). It is the same sidebar with the same controls, so the guard that the
switcher, palette and settings can never be hidden still holds.

### Added: `layout.field`

| Field | What it does | Applied |
|---|---|---|
| `layout.field` | `top`, `bottom` or `island`: where an app's main field goes. | The shell sends it to each app in the `pack` message (CONTRACT § 5), and the SDK writes it on the app's root as `data-pack-field`. An app follows it in its own stylesheet. With `bottom` or `island` the shell's top band also stops carrying an app's toolbar, so the app draws its own bar. The Browser follows `bottom`: its toolbar sits under the page, the tab strip right above it, and the suggestions open upwards. With `island` the Browser draws that same toolbar as a floating capsule, at most 760 px wide and centred, in a row of its own under the page (not over it, because a page shown by a native engine is drawn above the app). The Agent's message box is already at the bottom, so `bottom` and `island` change nothing there. The Agent follows `top`: its message box sits under the header and its menus open downwards (a new chat keeps its centred box). |

Only the drawn order changes. The order of the markup, and so of the Tab key, stays the same. Pearl sets
`field: island`, as its design draws the bar as a capsule under the page. The other six packs
leave it out, so each app keeps its own place for the field: their designs draw one bar on top for both the address
and the message, and `top` would move the Agent's message box above the conversation for all of them. An app that
does not read the attribute keeps its own layout.

### Added: the `strip` and `fan` switchers, and `layout.lists`

| Field | What it does | Applied |
|---|---|---|
| `layout.switcher: "strip"` | The rail laid in one row under the top band. | As `dock`: only while the sidebar is a rail, never with Liquid Glass. |
| `layout.switcher: "fan"` | One round control in the bottom-left corner, over the page. At rest it shows Search. Under the pointer, or with keyboard focus inside it, it opens upwards into the whole rail. | As `dock`. The page keeps the full window. |
| `layout.lists` | `drawer`, `card` or `shelf`: how the lists (the full sidebar) open over the page from "Show sidebar" or the hover reveal. `drawer` is Mini's own slide-over. `card` is a floating card in the bottom-left corner. `shelf` is a wide low panel along the bottom edge. | `data-pack-lists` on the root, from 800 px wide. Narrower than that, `layout.narrow` decides. |

Dial sets `sidebar: rail`, `switcher: fan` and `lists: card` (it used to hide the sidebar). Pearl adds `lists: shelf` to
its island. No built-in pack uses `strip`.

Where these differ from the proposal:

- The fan opens as a straight column, not on Dial's quarter-circle arc, and its controls read bottom to top while the Tab
  key still walks them in markup order.
- The fan sits over the bottom-left corner of the page with no scrim, as in the Dial design.
- On a touch screen the fan does not open by hover: its one control opens Search, and "Show sidebar" is reached from
  the top band.
- `lists` has three values, not five. The proposal's `sidebar` is `layout.sidebar: "full"`, and its `strip` is the
  Browser's own tab strip, which the shell does not place.
- The lists are the whole sidebar in a different frame. They are not filtered to the focused app (`shows:
  "focused-app"` in the example above is not read).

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
- It is listed in Settings > Appearance > Theme pack after the built-ins, marked "(installed)". The Library labels the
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
