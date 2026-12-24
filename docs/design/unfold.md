# Unfold

Labs, off by default: core switch `labs.unfold` ("Opening and icon animation") in Settings › Labs. The same switch lets the menu bar
window come out of Mini's icon, and the icon move: [menubar-motion.md](menubar-motion.md). Turning it on plays the opening once at
once, so you can see it without restarting; after that it plays each time Mini starts.

Files: the player is one inline script in `ui/shell/index.html` (it runs before the bundle, so the window opens onto it),
the motion is `ui/shell/src/frame/unfold.css`, and `ui/shell/src/state/unfold.ts` keeps a copy of the switch in
`localStorage` (`mini.unfold`) because the switch itself is a core setting the host answers for only after the first
frame.

On macOS the opening starts in the Dock: see [From the Dock](#from-the-dock-macos). The desktop part is
`crates/mini-desktop/src/unfold_dock.rs` (the plan, every frame, the steps; tested on any system) and
`unfold_dock_mac.rs` (the overlay window and its Core Animation layers).

## The reference

A glassy, translucent macOS app icon (Skydive, on vibrant.design) that leaves the Dock and becomes its own window. Vinny's
ask: Mini's Jelly icon should do this, keeping it glassy: travel to the middle of the screen, then its deeper layer
expands into the full window, and Mini appears as that yellowish layer fades. "Motion is extremely important."

### The second reference (Dec 24)

Vinny shared a post by cats_juice on X (the first-run opening of a browser called Zan) and said Unfold could do better. We
studied its video frame by frame. A white-blue glow swells along the Dock with sparkles rising from it, and nothing else
moves; then a large furry cat comes up from behind the Dock while the desktop goes soft and a rainbow ring spreads behind
it; it looks around and waves a paw; it hops to the middle and shrinks, a dark glass card forms round it, and it stays in
that card, peeking over an edge above the welcome text. About four seconds from the glow to the card.

What it does better than Unfold did, and what Unfold does about it:

| The reference | Unfold before | Unfold now |
| --- | --- | --- |
| Light comes before motion, so the eye is there | The flower was off at once | It stirs: light, pollen, a crouch |
| The desktop answers | Nothing around the flower changed | A ring of light spreads from the Dock |
| Someone looks at you and greets you | One blink | Its eyes lead the leap and find your pointer; the first time it waves |
| The window forms round the mascot, which stays | The petals melted away | The glass opens from its centre, over it; then it peeks over the window's edge |

What we left out on purpose: the desktop does not go out of focus (macOS only blurs what is behind a window together with
a tint, and Vinny asked for a clear background), and it is not four seconds long, because Mini plays this at every start
and not only at the first.

## What Mini does with it

The reference is an icon that moves. Mini's mark is a creature: six petals around a warm centre, with eyes. So the
opening tells a short story with it instead of only flying a picture, in one clock of 1.5 s:

1. **Stir and leap (0–32%).** A warm light wells up at the window's lower edge and a few grains of pollen rise. The flower
   leaps from there to the middle, pushing a ring of light ahead of it, its eyes on where it goes. The layers do not move
   as one: the back petals trail the centre, the way jelly lags behind a spoon.
2. **Land (32–56%).** It squashes, springs back and settles; the trailing layers catch up a beat later. Then the eyes blink
   once: the same blink as the mark on the About page, so it reads as Mini, not as an icon.
3. **Breath (56–63%).** The petals draw in a little and the centre gathers: the moment before it opens.
4. **Unfold (63–84%).** It shuts its eyes, and its centre, the deepest warm layer of the mark, becomes the window: a sheet
   of the same warm glass, clipped to the centre's circle exactly where it sits, opens over the flower to the window's own
   rounded edge. The flower is seen through it, like something in amber.
5. **Clear (82–100%).** The warm layer lightens to the petals' yellow and fades, and with it the light blur, so Mini comes
   into focus underneath.

Everything is in the mark's own geometry (`assets/brand/mini`, a 64-unit canvas) scaled to the screen, so the flower
lands at 22% of the shorter side (88 to 176 px) and the centre that grows is the mark's own centre.

## From the Dock (macOS)

Mini is opened from its Dock icon, so that is where the flower comes from, as in the reference. The desktop starts the
opening itself, before the shell exists, in a window over the whole screen that takes no clicks, drawn with Core
Animation (the frames are worked out in Rust and handed over as keyframes, so it runs at the display's own rate however
busy the start is):

Nothing but the flower, its light and its glass is ever drawn: the wallpaper is always in view. (Vinny tried the first
version and asked for it to come out of the Dock, land in the very middle of the screen, and have no backdrop.)

1. **Stir (0–170 ms).** A warm light wells up on the screen's edge under Mini's icon, grains of pollen start to rise, and
   the flower, at the icon's size on Mini's tile, crouches with its foot in place. Mini's Dock icon is its empty tile from
   here on (a faint socket in the flower's shape, `assets/brand/mini-dock-ghost-512.png`).
2. **Leap (to 520 ms).** It shoots out of the Dock and bends onto the very middle of the screen (between the menu bar and
   the Dock, wherever the window is), pushing a ring of pale light out from the Dock. Its speed stretches it along its
   path, whichever way that bends (up to 40% longer, 20% narrower, the same on a small screen and a large one), with the
   petals and the centre trailing and the eyes leading.
3. **Land and look.** It arrives flat (126% wide, 80% tall), shakes a few grains loose, springs up and settles. Its eyes
   go to your pointer, and it blinks. It lands at 28% of the window's shorter side (100 to 220 points): over a whole
   desktop it should be someone who has come to see you.
4. **Wave, the first time only.** When the switch has just been turned on in Labs, it leans over and waves its upper right
   petal, looking at the pointer (1.05 s). A start does not have this: it is a hello, not a delay.
5. **Wait if Mini is slow.** If Mini's page has not drawn yet, the flower breathes in the middle of the screen until it
   has (at most until 2.6 s), so the window never opens onto a blank page.
6. **Open.** It shuts its eyes, and its own warm centre spreads over it as glass: wider first, so it is a capsule on the
   way and rounder than the window until the end. The flower is inside it, seen through it. The window is shown under the
   glass once that fills its place, about 1.15 s from the click when Mini is quick, and the glass clears.
7. **Peek, and home.** Mini can be used from here on. The flower comes up from behind the window's top edge (or past its
   side, where there is more room there), looks down at what it opened, blinks, and ducks behind the window again. A glint
   at the Dock, and its icon is whole. It is 1.7 s, beside the window and never over it; any press ends it. Where the
   window leaves no room (one that fills the screen), there is no peek and the icon is whole as the window shows.

A preview page can play these very frames: the ignored test `export_the_frames` in `unfold_dock.rs` writes them out as
JSON (`MINI_UNFOLD_OUT=<dir> cargo test -p mini-desktop --lib unfold_dock -- --ignored`).

Where Mini's tile is: read from the Dock through accessibility when Mini is already allowed to use it (it never asks),
and otherwise worked out from the Dock's own settings (its edge, icon size, the apps kept in it, recent apps, and the
running apps that are not kept). A Dock on the left or right, or one that hides itself, works the same way.

The page's own opening (rising from the window's lower edge) plays instead wherever this one does not: on Windows and
Linux, with reduced motion, when Mini starts in full screen or hidden, or when the tile or the window is on another
screen. The desktop marks the page when it has played the opening, so the page does not play it twice.

The shell tells the desktop the switch, the motion setting and the theme's warm colour each time one changes
(`{type:"window", op:"unfold"}`), and the desktop keeps them in `<profile>/unfold.json` for the next start.

## Choices

- **Where it plays.** On macOS over the desktop, as above, also when the switch is turned on in Labs (the window steps
  aside while the flower flies, and comes back under the glass). Elsewhere in the shell, over the page with only a light
  blur and no colour of its own (Vinny asked for it clear, not the theme's black or white), landing in the window's own
  middle: a page cannot trust where its window is on the screen, so it never guesses.
- **The window opens onto it.** The desktop builds the main window hidden and shows it on the page's first frame. The
  player is built before that frame and holds its clock until the window has really drawn twice, so a slow start still
  sees the flight from its beginning.
- **Never in the way.** Any key, click, scroll or touch ends it in 0.2 s, and the shell underneath is already loading the
  whole time, so the opening never adds waiting: Mini is usable the moment it ends, or the moment you press anything.
  It plays once a launch (a reload of the shell does not replay it) and only in a main window, never in the palette,
  island, a runtime or a popped-out pane. The menu bar window has a small one of its own.
- **Motion.** Motion "off" skips it. Reduced motion (the system setting, or Motion "reduced" in Settings) shows the flower
  still in the middle and lets it fade in 0.9 s: nothing travels, scales or flies. Forced colours skip it.
- **The flower is the mark.** It is drawn from the mark's own numbers (`assets/brand/mini/icon.svg`, which tests check
  it against): six opaque petals, each with its own gradient from `#FFE489` at the tip to `#FC9E3D` at the centre, the
  flat `#FC9E3D` centre and the two `#211742` eyes. No extra shine, rims, see-through petals or glints, so the flower
  that leaves the Dock is the one in the Dock. On a Mac it starts at the Dock flower's exact size: the bundled app's
  glass icon (`Mini.icon`, 12 to the unit on the 1024 canvas, which the Dock fits into 824 of the tile) or a bare
  binary's flat icon (`mini-icon.svg`, 9.156 to the unit). The bundled app's flower keeps the glass icon's thin lit edge
  on each layer. The Mac layers are drawn at twice the screen's sharpness, so they stay crisp when the flight stretches
  them; the page's are CSS shapes, sharp at any size. Dec 18: Vinny saw an earlier hand-drawn
  copy (translucent petals with highlights, a glass bead centre, eyes with glints, drawn at 1x on a Retina screen and
  about 5% smaller than the Dock's flower) and asked for the real one.

## Themes

The opening has no backdrop colour, so it sits on your desktop (macOS) or your own page. A pack (yours, or one your
company publishes through the portal) can colour the warm layer with its own token `x-unfold`; without it, it is the
mark's own `#FC9E3D`.

## Next

- Bring the Dock flight to Windows (from the taskbar button) and to Linux docks that say where their icons are.
- Let a pack choose a different flight (from the menu bar, or from the pointer) as Theme wipe lets it choose an arrival.
