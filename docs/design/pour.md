# Pour in from the top

Labs, off by default: Canvas, Creative and Builder each have their own `labsPour` switch ("Pour in from the top", "… in
Creative", "… in Builder"), all in Settings › Labs. The kit holds the one implementation (`ui/kit/src/pour.tsx`, the
geometry in `pourModel.ts`, looks in `pour.css`); each app only says what it can add and where a new piece lands
(`apps/canvas/src/BoardPour.tsx` + `pourBoard.ts`, `apps/creative/src/SessionPour.tsx`,
`apps/builder/src/ui/StudioPour.tsx`). With a switch off the app renders nothing of it.

## The reference

Dia's "new Splits": one dark "+ Add" pill floats in the window chrome. Pressing it drops a sheet of big icon tiles with a
short recent list; choosing a tile pours the new pane out of the pill, narrow at the pill and widening downwards like
liquid from a bottle neck, and it settles as a split while the others slide aside. In reverse, floating cards streak into
the pill as if drunk in. Calm: one pill, generous space, nothing else.

## What Mini does with it

- **One pill, top centre of the work area.** Not top right: in all three apps the top right already holds the app's own
  toolbar, people and More menu, and a second control there would crowd it. The centre is empty in all three, equally far
  from either hand, and the pour from there into the middle of the board is short and symmetrical. (Builder's centre is
  the empty middle of the canvas toolbar.)
- **Hidden in plain sight.** At rest the pill is small and half faded. As the pointer (or a drag) nears the top of the work
  area it rises to full size, and while near it leans a few pixels toward the pointer (a spring, `SPRINGS.follow`). Hover,
  focus or Alt+A bring it up at once. It never blocks the work: it is a single pill, clicks pass around it, and the sheet
  closes on Escape, on a click outside, or on Tab.
- **The room's doorway.** In a shared Canvas board or Creative session the pill carries a dot per person here, in their
  colour (up to three, then "+n"), and its spoken name says how many: "Add. 3 people here".
- **The sheet.** Up to six big tiles (the SIMPLE_FIRST budget), the rest behind "More (n)"; a Recent row of what you last
  added; and, when there is something to keep, the Pocket. It is a real `role="menu"`: arrow keys move through the tiles
  as a grid and through the rows below, Home and End jump, Enter chooses, Escape closes and puts focus back on the pill.
  The tiles are each app's own add commands, nothing invented:
  - Canvas: the shape tools (Sticky note, Text, Rectangle, Ellipse, Frame, Diamond; Pill, Hexagon, Cylinder behind More),
    running the same `create` the toolbar's click-to-place runs, centred in the view. The connector stays a tool: it
    needs two ends.
  - Creative: the board's lanes ("Ideas", "Shortlist", "Decided"…). A tile brings the lane in (on a narrow window) and pours
    its Add box out of the pill with the cursor in it, as "/" does for the first lane.
  - Builder: the studio's blocks, the ones for what is being made first (an app screen's Hero, Card, Metric, Button, Form,
    List, Chart; a bot's Trigger, Condition, AI Step, Handoff), the same `add` the Blocks list runs. A skill has no
    artboard, so no pill.
- **Pour out.** A chosen tile runs first, then a "ghost" of the new piece pours from the pill to where the piece landed:
  the ghost is the landing box, drawn with a transform and a `clip-path` polygon whose top edge is the pill's width and
  whose bottom edge lags behind, so it leaves the pill as a narrow neck and widens downward like a genie (`pourShape`,
  `pourStyle`). It is driven by the kit's `SPRINGS.glide`, so it overshoots a hair and settles; then the real piece (where it is an element) gets a
  tiny press-and-release, and the work area dims a touch while a pour is in flight. The app's own motion (Canvas's
  arrival, Creative's lane reflow) plays underneath, so neighbours ease aside where the app already reflows.
- **Drink in (beyond the reference).** Drag a selection onto the pill (Canvas shapes, a Creative card, a Builder block)
  and the pill opens up in the accent and says "Drop to keep". Drop, and the piece is drunk in along the same path run
  backwards, with two faint echoes trailing it like a motion-blur streak. Or press "Keep the selection in the pocket" in
  the sheet. Keeping is a copy: the shared board never loses anything to the pocket, which matters when others are
  working on it too. Canvas lifts a kept piece out of its frames into board coordinates and keeps frames with what they
  hold and lines between kept shapes.
- **The pocket.** The kept pieces sit in the sheet as chips; one pours a copy back out (a new id, centred in the view on
  Canvas, a new card in its lane in Creative, at the end of the screen in Builder), with the same pour motion. "Empty the
  pocket" clears it. The pocket stays per app and in memory only: nothing is stored or sent, and it empties when the app
  closes. Mini has a way for apps to hand each other things (`mini.intents.send`), but none of these three apps declares
  an intent handler today, and the cross-app handover is another lane's work; so the pocket does not travel between apps
  yet. When that lands, the pocket's items are already plain data (`PocketItem`) ready to hand over.
- **Spoken.** Each keep and pour back is said in a polite status line ("Kept Sticky note: Ship it in the pocket. Open Add
  to pour it back.").

## Theme and motion

- Colours are tokens only: the pill is `--ink-fill` / `--on-ink` (dark on a light theme, light on a dark one), the sheet
  `--menu-bg` and `--menu-shadow`, the stream the accent. A theme pack can set `x-pour` (the stream) and `x-pour-pill` /
  `x-pour-pill-ink` (the pill). Presence dots use each person's `--peer` hue.
- Only `transform`, `opacity`, `scale`, `translate` and `clip-path` move, all on the shared springs or duration tokens.
- Reduced motion (Mini's own setting or the system's): no genie, no lean, no stagger; the ghost appears at the landing
  box and fades, the sheet fades in, the pill only changes opacity. Every moving rule has both reduced forms, so the kit's
  motion scan passes.

## Tests

`ui/kit/src/pour.test.tsx` (the geometry, keyboard, Alt+A, reduced motion, the pocket and HTML drops),
`apps/canvas/test/pour.ui.test.tsx`, `apps/creative/test/session-pour.test.tsx`, `apps/builder/test/studio-pour.test.tsx`
(switch off renders nothing; tiles are the app's real commands; keep and pour back). All run in happy-dom: the motion
itself has not been checked in a real Mini window.
