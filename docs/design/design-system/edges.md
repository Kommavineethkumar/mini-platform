# Edges: corners, lines, gaps and focus

One short set for the window, its panes, menus, dialogs and every app. Built on Mini's own tokens (ui/kit/src/tokens.css) and the radius
grammar in docs/design/design-system/SPEC.md 2.6. No new colours and no new radii: use the tokens, never a number.

1. **Corners by level.** An outer thing is rounder than what is in it.
   | Level | Token |
   | --- | --- |
   | The page card (the stage), its outer corners only | `--r-3xl` 16 |
   | Dialog, sheet, palette, big popover (island) | `--c-dlg-r` / `--c-pop-r`, fallback `--r-2xl` 14 |
   | Card, panel | `--c-card-r`, fallback `--r-xl` 12 |
   | Popover with content | `--c-pop-r`, fallback `--r-xl` 12 |
   | Tile, inner card, picture in a card | `--r-lg` 10 |
   | Button, field, list row, menu | `--r-md` 8 |
   | Icon button, chip that is not a capsule, code block in a line | `--r-sm` 6 |
   | Menu row, keycap, tick box | `--r-xs` 4 |
   Something that sits against the edge of a rounded box is concentric: inner radius = outer radius − the space between.
   Where two boxes touch, both corners there are square.
2. **Lines.** One pixel (`--bw`), `--hair` (or `--line`). Stronger only when it means something: `--hair2` for the edge of a thing
   you type in or can drag, `--field-line` on fields. Never `.5px` for a border or divider: on an ordinary screen it is lost or drawn uneven.
   Rings that are half a pixel on sharp screens come only from the shadow tokens, which already switch at 2x.
3. **A shared edge is one line.** Never two lines side by side, and never a line beside a gap that already divides. Between panes the
   divider draws it, not the panes. Under a header, the header draws it (border-bottom). Between list rows, the later row draws it
   (border-top), so the first and last rows have none at the box's own edge. A full-width divider touches both sides of its box; an
   inset one is inset the same on both sides.
4. **A box has a ring or a border, not both.** A raised box (card, menu, dialog) takes its edge from its shadow token
   (`--card-shadow`, `--pop-shadow`, `--win-shadow`), so it has no border. A flat box in a page has a 1px `--hair` border and no shadow.
   A card within a card is flat.
5. **Gaps.** From the spacing scale. Cards side by side 8 or 12, the same across and down. Around the page card 3 (6 in a narrow window).
   Touching panes have no gap, only the line.
6. **Focus ring.** 2px (`--bw-strong`) solid `--focus-ring`, on `:focus-visible` only. Offset 2px outside where there is room, −2px inside
   when the thing touches an edge or its box clips. It follows the thing's own corners. A pressed or picked state is never shown by this ring.
7. **Clipping.** A rounded box that scrolls or holds pictures or rows with a hover fill clips them (`overflow: clip` or `hidden`), so no
   square corner shows through a round one. A sticky header in it takes its top corners.
8. **Dark, more contrast, less transparency, forced colours.** The tokens change by themselves; a literal rgba line doesn't. In forced
   colours shadows disappear: a raised box then needs `outline: 1px solid CanvasText` (or a transparent border).
9. **Themes.** Mini's packs set radii through the `--c-*` names, so keep `var(--c-card-r, var(--r-xl))` and don't shorten it.

## The window

What the window does with these rules (`ui/shell/src/styles.css`, `frame/Panes.tsx`):

* **The page card** is drawn once, by the shell's `::before`: corner 16, a hairline from `--card-lift`, 3px of room round it. In dark that
  hairline is light, on every platform.
* **Panes touch.** They have no shadow, no ring and no gap. The divider draws the 1px between them (`.grip`), the bar's line is the top.
* **A pane in the card's corner is 17, not 16** (`--pane-out-r`). With the same corner its fill covers half of each soft pixel of the card's
  line, and the line comes out as dots.
* **The pane in use** wears `.pane-ring`: one solid pixel over the lines that are there, the same tone on all four sides. It is an element
  of its own, after the dividers, because a pane's shadow lies under them.
* **Every divider** (between panes, above the dock, under the docked strip, beside the side panel, beside the sidebar) is the hairline at
  rest and 3px of `--sys-accent` under the pointer, with the keyboard and while dragged. Only the divider in use lights up.

Tests: `ui/shell/src/paneEdges.test.ts`, `ui/shell/src/frame/Panes.ring.ui.test.ts`, `ui/shell/src/radiusGrammar.test.ts`, `ui/kit/src/elevation.test.ts`.
