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
