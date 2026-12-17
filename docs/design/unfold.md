# Unfold

Labs, off by default: core switch `labs.unfold` ("Unfold") in Settings › Labs. Turning it on plays the opening once at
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
   trails the eyes, the way jelly lags behind a spoon. A band of light crosses the glass while it climbs.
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

1. **Lift (0–720 ms).** The flower sits on Mini's tile, at the tile's size, with the icon's dark tile behind it. It is
   picked up (a small pop), climbs straight out of the Dock, and the dark tile shrinks and fades behind it after a third
   of the way: what reaches the middle is the glass flower alone. It bends onto the middle of the screen along a curve
   and comes up to the landing from just below, so the landing's overshoot carries on the climb. It leans into the way
   it travels and is upright as it lands; the petals, then the centre, then the eyes trail behind the way it moves,
   harder where it moves fastest.
2. **Land, blink, breath.** The page's own keyframes (32–63% above), on the same clock.
3. **Wait if Mini is slow.** If Mini's page has not drawn yet, the flower breathes in the middle of the screen until it
   has (at most until 2.6 s), so the window never opens onto a blank page.
4. **Unfold over the desktop.** The warm centre opens to the window's place on the screen; the window is shown under the
   sheet once the sheet covers it, and the sheet clears, so Mini is simply there. The petals fly out over the desktop.

Where Mini's tile is: read from the Dock through accessibility when Mini is already allowed to use it (it never asks),
and otherwise worked out from the Dock's own settings (its edge, icon size, the apps kept in it, recent apps, and the
running apps that are not kept). A Dock on the left or right, or one that hides itself, works the same way.

The page's own opening (rising from the window's lower edge) plays instead wherever this one does not: on Windows and
Linux, with reduced motion, when Mini starts in full screen or hidden, or when the tile or the window is on another
screen. The desktop marks the page when it has played the opening, so the page does not play it twice.

The shell tells the desktop the switch, the motion setting and the theme's warm colour each time one changes
(`{type:"window", op:"unfold"}`), and the desktop keeps them in `<profile>/unfold.json` for the next start.

## Choices

- **Where it plays.** On macOS over the desktop, as above. Elsewhere in the shell, as an overlay over a frosted veil of
  the theme's own ground: the veil keeps the flight readable over any wallpaper. The landing point is the screen's middle in the window's coordinates, clamped so the
  flower stays inside the window when the window is off to one side.
- **The window opens onto it.** The desktop builds the main window hidden and shows it on the page's first frame. The
  player is built before that frame and holds its clock until the window has really drawn twice, so a slow start still
  sees the flight from its beginning.
- **Never in the way.** Any key, click, scroll or touch ends it in 0.2 s, and the shell underneath is already loading the
  whole time, so the opening never adds waiting: Mini is usable the moment it ends, or the moment you press anything.
  It plays once a launch (a reload of the shell does not replay it) and only in a main window, never in the palette,
  menu bar, island, a runtime or a popped-out pane.
- **Motion.** Motion "off" skips it. Reduced motion (the system setting, or Motion "reduced" in Settings) shows the flower
  still in the middle and lets it and the veil fade in 0.9 s: nothing travels, scales or flies. Forced colours skip it.
- **Glass.** Each petal is translucent, so where two overlap the glass is denser; a white rim on the lit edge and a deep
  warm inner edge give it thickness, and a small highlight sits on each. The centre is a glass bead. Nothing is a picture:
  it is all CSS on a few elements, so it is sharp at any size.

## Themes

The veil is the theme pack's own ground (`--ground`), so the opening is always in your theme. A pack (yours, or one your
company publishes through the portal) can colour the warm layer with its own token `x-unfold`; without it, it is the
mark's own `#FC9E3D`.

## Next

- Bring the Dock flight to Windows (from the taskbar button) and to Linux docks that say where their icons are.
- Let a pack choose a different flight (from the menu bar, or from the pointer) as Theme wipe lets it choose an arrival.
