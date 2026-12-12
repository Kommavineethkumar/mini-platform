# Theme frames: making each theme pack look like its mock

Status: draft for approval. Nothing is built.

## Intent and why

The designs in `ui/mock/` were planned as Mini's themes. Seven ship as packs in
`ui/shell/src/themes/`, but in the app they only carry the mock's colours. The
mocks' own notes (`ui/mock/THEME-FORMAT.md`) put colour, radius and spacing at
about 10-15% of a design; the rest is where the parts sit and how they are
drawn. The request: choosing a pack must make Mini look like that pack's mock,
layout included, and the designs must still be delivered as packs.

Decided with the owner: the shell builds each mock's layout and drawn pieces as
named parts; a pack selects and tunes them and stays data-only (no script, no
free CSS, no assets), so installed third-party packs remain safe.

## What the audit found

Sources: line-by-line reads of every design's `.html/.css/.js`, the shared
core, each `theme.json`, `GAPS.md`, `THEME-FORMAT.md`, and the shell's frame
and pack code. Nothing was rendered in a browser; sizes come from the CSS.

### Why today's packs cannot match

- Layout picks (`sidebar`, `switcher`, `field`, `working`, `lists`, `narrow`)
  are global CSS variants keyed on attributes on `<html>`
  (`themePack.ts:259-277`, `sidebar.css:417-518`). There is no component per
  layout to build on.
- `switcher` variants need `.shell.rail` and are off under Liquid Glass.
  `lists` `card`/`shelf` apply only to the slide-over sidebar at 800px and up.
- `field` `bottom`/`island` only removes the band toolbar
  (`ui/shell/src/state/toolbar.ts:45`);
  Browser and Agent then draw their own bar. The shell draws nothing, so
  Pearl's one island becomes two shapes.
- Any window under 1100px is forced to a rail (`store.ts:179`).
- The style dialect has no pseudo-elements, masks, gradients beyond
  backgrounds, transforms, sizing or keyframes, so no drawn piece can exist.
- The picker is one `Select` in Settings (`ThemePacks.tsx`), with no preview.

### What each mock is, and what the app shows instead

| Design | The mock | In the app today |
|---|---|---|
| Spine | A 56px ruler on the left edge that widens to 300px on hover and lies over the page. Rows for tabs, chats, the app's list, bookmarks and apps, each with a mark that grows near the pointer (a "lens"). Field is an underline, not a box. | A 68px rail of app buttons. No ruler, marks, lens or lists. |
| Pearl | No sidebar, no top bar. One glass island at the bottom (pearl button, nav, field, tools) with a shelf of pill rows opening upward. Glass tag pill per pane. Gradient page background. The pearl and the island rim turn while working. | Opaque capsule holding only the app switcher; Browser draws a second field; the shelf is a different sheet. No glass. |
| Dial | No sidebar. A hub fixed 50px from the bottom-left corner fans apps on two arcs (148px and 212px) with a lists card beside it. Tick ring around the hub. A slim line per pane. | A straight column that opens on hover. No arcs, ring or guides. |
| Night | A 44px rail plus a 42px tab strip, with a glowing 2px lamp sliding under the current tab. Underline field. Bookmarks popover from the rail. | A plain 2px bar on the left of the current item. No strip of its own, no glow, no slide. |
| Pencil | A 236px ruled leaf with a red margin line; apps are a list, not a switcher. Hand-drawn wave, tick, scrawl and circle marks (SVG masks). At narrow width a 44px strip with a drawer. | Full default sidebar with a small radius. None of the drawn marks. |
| Poster | A coloured field column (21vw, 240-340px) with a giant app name and number, a six-block dock, 8px-ruled bands, a colour pair per app, 800-weight Helvetica. At narrow width a band with a "Lists" dropdown. | Default sidebar with square corners and heavy upper-case pane heads. Dark raised colour is `#171717`; the mock's is `#0a0a0a`. |
| Shapes | An ultramarine wall as the sidebar (272px) with a 6-column grid of app shapes; the page is an inset paper with a 28px radius. Six SVG shapes that turn and spring. 64px rail under 860px. | Default sidebar with the indigo palette and a larger radius. No wall, paper or shapes. |
| Matte | Standalone page, not on the shared core. A 60px strip plus a 268px list under a sliding sheet; a 64px bar with a tray, dockable top or bottom; grain and dashed seams. | No pack ships. |
| Tint | Listed first in the mock gallery (`themes.js:31`, `ui/mock/index.html`). Not audited yet. | Unknown. |

Every pack's seven colours match its mock, except Poster's dark raised. Every
pack is missing the mock's fill, line, find and pop-shadow values and all of
its own colours (Shapes' wall, coral and butter; Poster's 24 per-app colours;
Night's glow; Pearl's glass).

## Goals

1. With a pack chosen, Mini's window chrome matches that pack's mock at 1280px
   and 390px, in light and dark: layout, drawn pieces, type, motion.
2. All mock designs ship as built-in packs, Matte included.
3. Packs stay data-only and validated. An installed pack can select any frame
   and tune it, but cannot add one.
4. A theme gallery with live previews replaces the dropdown.
5. The default Mini look and Liquid Glass keep working unchanged when no pack
   is chosen.

## Non-goals

- Script, free CSS, images or fonts inside a pack.
- Third-party frames. A new frame is a shell change.
- Changing what the apps do. Only where their chrome is drawn changes.

## Anti-goals

- Copying the mocks' recorded faults (see "Where the app departs from the
  mock").
- Keeping the current `switcher`/`lists` CSS variants alive beside the frames.
  Two ways to lay out the window would drift.

## Approaches considered

1. **Shell-built frames, pack selects one (chosen).** One frame component per
   design, a registry, and a pack field naming the frame.
2. **Open up the packs** to free CSS, assets and script. Closest to "the pack
   is the design", but removes the checks on third-party packs. Rejected by
   the owner.
3. **Keep growing the enum and CSS variants.** Rejected: the audit shows 55-80%
   of each design is structure that CSS on the existing sidebar cannot reach,
   and every new variant multiplies with rail/full/glass/narrow states.

Within approach 1, two shapes were weighed:

- **One frame per design (chosen).** `frame: "pearl"` renders `PearlFrame`. It
  is the only way to be exact, and each frame is small and testable alone.
- **A kit of mix-and-match parts** (any switcher with any field with any
  lists). More reusable, but the mocks are not combinations of shared parts:
  Pearl's shelf lives inside its island, Dial's card hangs off its fan. Mixing
  would produce designs nobody drew. Rejected.

## Design

### Pack format

`theme` gains:

- `frame`: one of `classic` (today's shell; the default when absent), `ruler`
  (Spine), `island` (Pearl), `dial`, `lamp` (Night), `leaf` (Pencil),
  `poster`, `wall` (Shapes), `sheet` (Matte). Names describe the structure, so
  a third-party pack can reuse a frame with its own colours.
- `tokens.light/dark` gain optional `fill`, `line`, `find`, `on-find`. Today
  `field` falls back to `raised` (`themePack.ts:126`), which is wrong for five
  designs.
- `frameOptions`: a closed, per-frame set of validated values, for example
  ruler width and open width, dial radii, lamp glow on or off, per-app colour
  pairs for `poster`. Numbers are clamped; colours go through the same
  contrast checks as tokens.
- The existing `x-*` own colours (up to 24) carry the rest: wall, coral,
  butter, lamp, lamp-hot, pale.

`layout.switcher`, `layout.lists` and `layout.field` stay parsed for one
release so existing user packs load, but only `classic` reads them. The seven
built-ins move to `frame`.

Shadows, gradients, masks, easings and SVG marks are not pack data. They
belong to the frame and are drawn from the pack's tokens.

### Frames in the shell

- `ui/shell/src/frame/frames/<name>/` holds one component and one CSS file per
  frame, plus a registry mapping `frame` to component.
- `Frame.tsx` keeps what is common: panes, the app iframe layer, overlays,
  palette, layout editor. It delegates the chrome (switcher, lists, field
  placement, pane heads, working signal, narrow behaviour) to the chosen frame.
- Frames read the same store data the sidebar reads today (apps, tabs, chats,
  the focused app's list, bookmarks, working state). No frame keeps its own
  model.
- The field. The shell cannot place every app's field today, and the design
  does not assume it can:
  - Only Browser publishes a toolbar to the shell (`toolbar.state`, sent from
    `apps/browser/src/ui/Main.tsx`; `ui/shell/src/state/toolbar.ts`). The
    shell draws it in the top band (`frame/BrowserBand.tsx`), measured against
    the band's own room (`useBandFit`), for the focused pane only
    (`bandOwner`).
  - Agent's message box and every other app's field are drawn inside the app
    (`themePack.ts:47-50`), placed from the `pack` message's `layout.field`.
  - So: frames host Browser's toolbar where the mock puts the address field,
    with each frame supplying its own room measurement. For Agent and the
    other apps, the `pack` message gains `frame`, and each app places its own
    field to match (Agent's bar at the bottom, as every mock draws it). That
    is an app-side change per app; see open question 1.
  - Mocks with a field per pane (Spine, Dial, Shapes, Night, Pencil, Poster)
    need the toolbar per pane, not only for the focused one. `bandOwner`
    changes to allow one host per pane. Pearl and Matte keep one field for the
    focused pane, as drawn.
  - A frame shows whatever fields exist. An app that publishes none simply has
    no field in the chrome; no pack is refused for it.
- Each frame owns its narrow behaviour. The 1100px forced rail and the 800px
  rule apply to `classic` only.
- Frames other than `classic` are solid. `island` draws its own glass with
  `backdrop-filter`; Liquid Glass stays a `classic` feature.
- Drawn pieces (Pencil's four masks, Shapes' six SVGs, Pearl's conic pearl,
  Dial's tick ring, Matte's grain and dashes) live in the frame's CSS and
  component.
- CSS is scoped under `[data-frame="<name>"]`. The lint ratchet holds
  `noDescendingSpecificity` at 251, so frame sheets must not add to it.

### Scoping, so previews are possible

Pack CSS is written under `:root[data-theme-pack=id]` today. It moves to
`[data-theme-pack=id]` on any element, so a pack can be applied to a subtree.
The gallery then renders a frame with fixed sample data inside a scaled box
(the `PreviewCard` pattern in `pages/widgets/Gallery.tsx`), with no iframe.

### Gallery

A Theme gallery page, opened from Settings > Appearance, following
`ui/mock/themes/themes.js`: a carousel of live scaled previews, one in the
middle; tabs and arrow, Home and End keys move between designs; Use applies
the pack; one light/dark switch for all previews. Installed and own packs
appear after the built-ins. Add a file, Save as a file and Remove move here.

### Apps

`pack` look messages already carry tokens and layout (`appLooks.ts:155`), but
the SDK types only `tokens` (`sdk/types/index.ts:448`); the type is corrected
and gains `frame`. The stale comment at `store.ts:1585` is removed.

### Where the app departs from the mock

"Exactly like the mock" is the rule, with these exceptions, each a recorded or
likely fault in the mock:

- Hit targets below 44px on coarse pointers are raised to 44px.
- The split seam gets `aria-valuenow` and stays usable at narrow width.
- Every frame gets forced-colours rules; mask-drawn marks get a fallback.
- Spine's labels are not clickable while invisible, and hover-open is guarded
  by `(hover: hover)`.
- Likely faults read from the CSS are checked in a browser first and fixed if
  real: Dial's needle hidden by its own mask, Night's lamp measured against
  the wrong parent, Pencil's working scrawl with no size, Night's 150px beads.
- Poster's palette and menus get square corners, as its own file says.
- Matte's two contrast faults (4.05:1 and 3.23:1) are corrected, since the
  parser would reject them anyway.
- Poster's Helvetica and Matte's serif stay system stacks. Packs cannot load
  fonts.

### Checking it

- Unit tests beside the parser for `frame`, `frameOptions` and the new tokens.
- Per frame, a browser test that renders the frame with fixed sample data at
  1280px and 390px, light and dark, and saves screenshots next to the mock's
  at the same sizes for a side-by-side review. The mock is the reference.
- `pnpm -r typecheck`, `pnpm lint`, `pnpm -r test` after every phase.

## Phases

Each phase touches at most five files, is verified, and waits for approval.

0. Foundation: `frame`, `frameOptions` and new tokens in the parser; subtree
   scoping; the frame registry with `classic` wrapping today's chrome; tests.
1. `lamp` (Night): closest to today's shell, proves the field hosting.
2. `ruler` (Spine).
3. `leaf` (Pencil).
4. `wall` (Shapes).
5. `poster`.
6. `island` (Pearl).
7. `dial`.
8. `sheet` (Matte), with a new built-in pack.
9. Gallery.
10. Remove the old `switcher`/`lists` CSS variants; update `THEME-FORMAT.md`.

## Owner's answers (2026-11-26)

Design approved, all phases, to be carried through without stopping between
phases.

1. App changes: agreed. Field placement per frame is in scope; app interiors
   are a later project.
2. Tint is a separate design and ships as its own pack. It gets its own audit,
   frame and phase, after Matte and before the gallery.
3. Faults found in the mocks are fixed in the app, not copied.

## Questions as asked

1. App changes. Two levels, both outside the shell:
   a. Field placement. Matching the mocks needs Agent (and any app with its
      own field) to place that field per frame. Without it, only Browser's
      address field moves and the others stay where they are today.
   b. App interiors. The mocks also restyle what is inside the apps (new-tab
      tiles as shapes or beads, chat messages, plan steps).
   This design assumes (a) is in scope and (b) is a later project.
2. Tint. It is the first entry in the mock gallery and was not audited. Is it
   today's default look, or a ninth pack to build?
3. The departures listed above: fix them in the app, or copy the mock as is?

## Left to the builder

- How each frame measures room for Browser's hosted toolbar outside the top
  band (`useBandRooms` was not read), and what the toolbar does in a runtime
  window, a locked state and narrow tiers, where `bandView` returns null today.
- The exact `frameOptions` per frame, derived from each design's custom
  properties.
- How `classic` and the layout editor (`LayoutEditHost`) interact with
  non-classic frames.
