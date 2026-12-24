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

Our first answer to it (PR 902) kept a small flower on a sharp desktop, waved a petal, and peeked over the window at the
end. Vinny: "The reference was way good and immersive. Ours was not, and also, the waving of the flower is not good. We can
have its petals rotating around the center." Side by side, at matching moments, that was plain, and it is why this version
is a new motion and not a tuned one:

| In the reference | In our first answer | Now |
| --- | --- | --- |
| The cat is over half the screen tall and cut off by its edge | A flower a fifth of the window, whole | 54% of the height windows may use, and nearer still as it looks over the edge |
| The whole desktop goes out of focus, and comes back | Sharp throughout | The system's own blur, faded in and out |
| Light washes up over the lower half, and a rainbow ring crosses the screen | A small glow at the icon, a thin ring | The light is wider than the screen; the ring goes past its far corner |
| It stops, looks round, looks at you | A blink in passing | A look to the side, your pointer, a blink, over a full second |
| Weight: it comes up, goes past, settles | Drawn curves | Springs, for the way, the shape and the petals, each with its own |
| The window forms round it | A capsule spread over it | It comes at you: its centre becomes the window as its petals sweep past |

The wave and the peek are gone. The petals do what a flower can do: they wind back, let go, turn once round the still face,
each a little behind the last, go slightly too far, and settle.

## What Mini does with it

The reference is a mascot that leaves the screen's edge to become a window. Mini's mark is a creature too: six petals
round a warm centre, with eyes, and the window is that warm centre, opened. It is told two ways:

- **In full, once** (4 s to the window): when the switch is turned on in Labs, and at the first start after the motion
  itself has changed (`EDITION` in `unfold_dock.rs`, kept in `<profile>/unfold-seen`). It is an introduction.
- **Short, every other start** (1.2 s, as before): the same size, light, soft desktop and turning petals, in one breath from
  the Dock to the middle. An opening that is lovely once is in the way the fortieth time, and Mini must never be held back
  by it. The page is loading all the while, and any key or click ends either telling at once.

## In the window (everywhere but the Mac's Dock)

The short telling in one window of 1.5 s, in CSS on the page (`unfold.css` has the story in percent of its clock). Its
springs are the desktop's, sampled into `linear()`, and its light has the same colours; a test in `unfold_dock.rs` holds the
two together. A page may be white, so the soft page has a thin wash of the eyes' ink for the light to show against.

## From the Dock (macOS)

Mini is opened from its Dock icon, so that is where the flower comes from. The desktop starts the opening itself, before
the shell exists, in a window over the whole screen that takes no clicks, drawn with Core Animation (the frames are worked
out in Rust and handed over as keyframes, so it runs at the display's own rate however busy the start is):

1. **Hush.** The desktop goes out of focus. Light wells up along the Dock's edge, level with Mini's icon, full of rising
   pollen. The little flower in Mini's tile perks up and ducks under the edge of the screen. The tile is empty from here on
   (a faint socket in the flower's shape, `assets/brand/mini-dock-ghost-512.png`).
2. **Up.** It comes up from behind that edge, large, as a ring of light leaves it and crosses the screen. In full it stops
   half way over the edge, leaning in: a look to the side, then your pointer, a blink.
3. **Wind up, let go.** It sinks, its petals drawn in and turned back; then it rises to the very middle of the screen
   (between the menu bar and the Dock, wherever the window is) while the petals fly open and turn once round (half round in
   the short telling), throwing off pollen. The face never turns.
4. **Rest.** The light is round it now. It finds your pointer again, blinks, and draws a breath. If Mini's page has not
   drawn yet it waits here, breathing (at most until 2.6 s from the start).
5. **Open.** It shuts its eyes and comes at you. Its centre is the glass: a circle that grows until it meets the window's
   edges and takes their shape, while the petals sweep past and fade. The window is shown under it, the desktop is sharp
   again, the glass clears, and Mini's Dock icon has its flower back with a last glint.

A preview page can play these very frames: the ignored test `export_the_frames` in `unfold_dock.rs` writes them out as
JSON (`MINI_UNFOLD_OUT=<dir> cargo test -p mini-desktop --lib unfold_dock -- --ignored`).

Where Mini's tile is: read from the Dock through accessibility when Mini is already allowed to use it (it never asks),
and otherwise worked out from the Dock's own settings (its edge, icon size, the apps kept in it, recent apps, and the
running apps that are not kept). A Dock on the left or right, or one that hides itself, works the same way.

The page's own opening plays instead wherever this one does not: on Windows and
Linux, with reduced motion, when Mini starts in full screen or hidden, or when the tile or the window is on another
screen. The desktop marks the page when it has played the opening, so the page does not play it twice.

The shell tells the desktop the switch, the motion setting and the theme's warm colour each time one changes
(`{type:"window", op:"unfold"}`), and the desktop keeps them in `<profile>/unfold.json` for the next start.

## Choices

- **Where it plays.** On macOS over the desktop, as above, also when the switch is turned on in Labs (the window steps
  aside while the flower flies, and comes back under the glass). Elsewhere in the shell, in the window's own middle: a
  page cannot trust where its window is on the screen, so it never guesses.
- **The window opens onto it.** The desktop builds the main window hidden and shows it on the page's first frame. The
  player is built before that frame and holds its clock until the window has really drawn twice, so a slow start still
  sees the flight from its beginning.
- **Never in the way.** Any key, click, scroll or touch ends it in 0.2 s, and the shell underneath is already loading
  the whole time, so the opening never adds waiting: Mini is usable the moment it ends, or the moment you press
  anything. It plays once a launch (a reload of the shell does not replay it) and only in a main window, never in the
  palette, island, a runtime or a popped-out pane. The menu bar window has a small one of its own.
- **Soft, never covered.** Vinny asked for no black or white backdrop, and there is none: the desktop is only out of
  focus. On macOS that is an `NSVisualEffectView` over the screen (`FullScreenUI`, always its dark look, at 85%),
  which brings the system's slight tint with it. With Reduce transparency (where it would be a solid sheet) or in Low
  Power Mode it is left out, and the desktop stays sharp.
- **The light's colours.** Gold, then coral, rose and violet as it thins. A thin yellow laid over a blue desktop turns
  green, and a thin white one grey; nothing can add light to what other apps draw, only lie over it.
- **Motion.** Motion "off" skips it. Reduced motion (the system setting, or Motion "reduced" in Settings) shows the
  flower still in the middle and lets it fade in 0.9 s: nothing travels, scales or flies. Forced colours skip it.
- **The flower is the mark.** It is drawn from the mark's own numbers (`assets/brand/mini/icon.svg`, which tests check
  it against): six opaque petals, each with its own gradient from `#FFE489` at the tip to `#FC9E3D` at the centre, the
  flat `#FC9E3D` centre and the two `#211742` eyes. No extra shine, rims, see-through petals or glints, so the flower
  that leaves the Dock is the one in the Dock. At the size it is now, each part lays a soft shade on the one under it
  and the centre is a little lighter at its rim: without that, six petals of one colour are one shape. On a Mac it
  starts at the Dock flower's exact size (it changes size out of sight, under the edge): the bundled app's glass icon
  (`Mini.icon`, 12 to the unit on the 1024 canvas, which the Dock fits into 824 of the tile) or a bare binary's flat
  icon (`mini-icon.svg`, 9.156 to the unit). The bundled app's flower keeps the glass icon's thin lit edge on each
  layer. The Mac layers are drawn a quarter sharper than the screen, because it is nearer at the edge; the page's are
  CSS shapes, sharp at any size. Dec 18: Vinny saw an earlier hand-drawn copy (translucent petals with highlights, a
  glass bead centre, eyes with glints, drawn at 1x on a Retina screen and about 5% smaller than the Dock's flower) and
  asked for the real one.

## Themes

A pack (yours, or one your company publishes through the portal) can colour the warm layer with its own token `x-unfold`;
without it, it is the mark's own `#FC9E3D`.

## Next

- Bring the Dock flight to Windows (from the taskbar button) and to Linux docks that say where their icons are.
- Let a pack choose a different flight (from the menu bar, or from the pointer) as Theme wipe lets it choose an
  arrival.