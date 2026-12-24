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

## What Mini does with it

The reference is an icon that moves. Mini's mark is a creature: six petals around a warm centre, with eyes. So the
opening tells a short story with it instead of only flying a picture, in one clock of 1.5 s:

1. **Rise (0–32%).** The flower leaves the bottom edge of the screen, under its middle, where the Dock is, small and
   leaning into the climb, and travels to the middle of the screen. x and y run on separate easings, so the path bends
   instead of drawing a straight line. The layers do not move as one: the back petals trail the centre, and the centre
   trails the eyes, the way jelly lags behind a spoon.
2. **Land (32–56%).** It overshoots a touch, squashes, springs back and settles; the trailing layers catch up a beat
   later. Then the eyes blink once: the same blink as the mark on the About page, so it reads as Mini, not as an icon.
3. **Breath (56–63%).** The petals part a little and the centre gathers: the moment before it opens.
4. **Unfold (63–84%).** The centre, the deepest warm layer of the mark, becomes the window: a sheet of the same warm
   glass, clipped to the centre's circle exactly where it sits, opens to the window's own rounded edge. The petals fly
   outward, grow and melt as they go. Where the warm glass meets the window's edge, the edge lights up.
5. **Clear (82–100%).** The warm layer lightens to the petals' yellow and fades, and with it the frosted veil, so Mini
   comes into focus underneath.

Everything is in the mark's own geometry (`assets/brand/mini`, a 64-unit canvas) scaled to the screen, so the flower
lands at 22% of the shorter side (88 to 176 px) and the centre that grows is the mark's own centre.

## From the Dock (macOS)

Mini is opened from its Dock icon, so that is where the flower comes from, as in the reference. The desktop starts the
opening itself, before the shell exists, in a window over the whole screen that takes no clicks, drawn with Core
Animation (the frames are worked out in Rust and handed over as keyframes, so it runs at the display's own rate however
busy the start is):

Vinny tried the first version and asked for it to be closer to the reference, which we then studied frame by frame: the
icon pops out of its Dock tile and leaves the tile behind, shoots up over the wallpaper in about a third of a second,
stretched into a teardrop by its speed, squashes flat as it arrives in the very middle of the screen, and becomes a pale
glass capsule that holds the app. Nothing but the icon and its glass is ever drawn: the wallpaper is always in view.

1. **Pop (0–90 ms).** The flower sits on Mini's tile at the icon's size and pops up out of it. Mini's Dock icon is
   swapped for its empty tile (a faint socket in the flower's shape, `assets/brand/mini-dock-ghost-512.png`), so the
   flower has really left it; the icon comes back when the window shows.
2. **Fling (to 440 ms).** It shoots out of the Dock and bends onto the very middle of the screen (between the menu bar
   and the Dock, wherever the window is), coming up to the landing from just below. Its speed stretches it like jelly:
   taller and narrower along the way (up to 45% / 22%), with the petals, the centre and the eyes trailing behind the way
   it moves. It grows to its landed size on the way and leans only a little.
3. **Squash and settle.** It arrives flat (126% wide, 80% tall), springs up taller, settles and blinks: the in-window
   keyframes (32–54%), on a quicker 1.2 s clock.
4. **Wait if Mini is slow.** If Mini's page has not drawn yet, the flower breathes in the middle of the screen until it
   has (at most until 2.6 s), so the window never opens onto a blank page.
5. **Gather and melt.** The petals draw in and swell into one drop of jelly, then melt into warm glass the size of the
   flower.
6. **Spread into the window.** The glass spreads from the middle of the screen to the window's place: wider first, so it
   is a capsule on the way and rounder than the window until the end, a little see-through while it moves. The window
   is shown under it once it covers it, and it clears, so Mini is simply there. About 1.3 s in all when Mini is quick.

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
  them and the melt grows them; the page's are CSS shapes, sharp at any size. Dec 18: Vinny saw an earlier hand-drawn
  copy (translucent petals with highlights, a glass bead centre, eyes with glints, drawn at 1x on a Retina screen and
  about 5% smaller than the Dock's flower) and asked for the real one.

## Themes

The opening has no backdrop colour, so it sits on your desktop (macOS) or your own page. A pack (yours, or one your
company publishes through the portal) can colour the warm layer with its own token `x-unfold`; without it, it is the
mark's own `#FC9E3D`.

## Next

- Bring the Dock flight to Windows (from the taskbar button) and to Linux docks that say where their icons are.
- Let a pack choose a different flight (from the menu bar, or from the pointer) as Theme wipe lets it choose an arrival.
