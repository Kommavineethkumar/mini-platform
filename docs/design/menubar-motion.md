# Motion at the menu bar

Labs, off by default: the same core switch as Mini's opening, `labs.unfold` ("Opening and icon animation" in Settings › Labs; see
[unfold.md](unfold.md)). With it on, the menu bar window comes out of Mini's icon, and the icon itself moves from one state to the
next. With it off, the window drops in as before and the icon is the still pictures of
`docs/superpowers/specs/2026-12-24-menubar-icon-and-screen-design.md`.

Asked for by the owner's side on December 24: "similar motion to the menu bar opening, and even better check if we can have the menu bar
icon avatar as animated one. That will also reflect the state or status of Mini." One switch for both is the builder's call.

## The window

Mini's opening, small and quick, for a window that opens many times a day: 640 ms (2 × `--dur-settle`) on one clock.

1. **Drop (0–17%).** A drop of warm glass emerges flush from the icon edge, with Mini's face in it.
2. **Grow (5–60%).** Its edges run smoothly to the window's edges, the far one first and the sides right behind it, while the warm wash cools away to the window's own colour. The face glides over to its place in the head.
3. **Clear (60–92%).** What is left of the glass clears, the rows rise under it, and Mini blinks before handing off cleanly to the head's own face.

**One outline from the first frame to the last.** The drop is a rounded box with the window's own corner radius and hairline, at first as
small as those corners allow, which is a circle anchored flush to the icon edge. So the outline that arrives is the one that stays: nothing is cut off by the window's edge,
and no line snaps in when the glass goes. (Asked for on December 24: "even more smoother and richer, including no visual regression for
animation for the borders or outlines". Before, the drop was one large circle that the window's edge cut flat, its size jumped and then
stood still, and the window's line came at the end.)

- It comes out of the icon wherever that is: the desktop says how far along the window's edge, and which edge (a taskbar at the bottom of
  the screen turns the motion over). Opened by its key with no icon to be found, it comes out of the corner the system keeps its icons in.
- A window the person keeps open somewhere else (D131) has no icon to come out of, and opens with a smooth native fade-in (`FadeIn`, 160 ms). So does one with the switch off.
- **Never in the way.** The window under the glass takes keys and presses from its first frame. Any key, press or scroll ends the motion.
- In a view without Mini's face (the control panel, a bot's conversation) the face melts into the glass.
- Reduced motion, motion off, macOS Low Power Mode and Windows battery saver: no unfolding.

**How.** `pages/menubar/unfold.tsx` plays it when `menubarShown` carries `unfold: {x, below}` (`window_state::popover_origin`).
`unfoldShape.ts` works out where everything is, 60 times a second, and is tested without a screen: the shape is nine static `--sheet` parts (four corners,
four edges, a middle), each put in place by a transform with no per-frame `background-color` repaints. A corner only moves and an edge gets longer along itself, so no line is
ever stretched. They lie 1 px over each other, so no gap shows between two of them. The warm wash (`.mu-light`) is clipped strictly inside the 1 px hairline via `clip-path` and cools away by `opacity` alone. The colours and fading are `unfold.css`. macOS draws a glass panel and a shadow behind the page, which would show as a finished empty window
under the drop. So the desktop takes both away (`macos::show_panel`) until the page says that the opaque glass covers the window
(`{type:"menubar.unfolded"}`). It gives them back on its own 1.0 s after the window opened, or 0.75 s after the page was told to
play, whatever the page does.

A page draws nothing while its window is hidden, so a window that opens again would first show the finished window of the time before.
On macOS and Linux it stays all but invisible until the page paints two clean `t = 0` frames and sends `{type:"menubar.unfolding"}` (or for
0.25 s at most). All animations stay paused at `t = 0` (`data-hold`) until unveil, then start together in one tick so the person never misses the opening frames. Everything that moves runs on the compositor (`transform`, `opacity`, `clip-path`).

## Closing

Asked for on December 24: "The closing motion of the menu bar needs to be handled, right now it disappears suddenly." Closed, the window goes
back into the icon: **the opening run backwards, faster** (`FOLD_RATE = 2.25`; 284 ms). The glass comes over the rows, the face leaves
the head, and the drop glides smoothly back into the icon. It is one set of animations with one clock, so it can turn round at any moment: closed while it
still opens, it goes back from there, and opened again half way, it comes out again from there.

- Under a third of a second: fast enough never to get in the way, slow enough to read smoothly without flickering. It is closed for the desktop from the first moment:
  presses go to what is under it.
- `native/auxiliary.rs` keeps the window on screen meanwhile (`Leave::Fold`). `menubarShown` says `shown: false` with the same
  `unfold: {x, below}`. The page answers `{type:"menubar.folding"}` once the glass covers the window, and macOS's own glass and shadow
  go, then `{type:"menubar.folded"}`, and the window goes. Whatever the page does, it is gone after 0.5 s.
- A window the person keeps open somewhere else has no icon to go back into, and with the switch off there is no such motion: both fade smoothly in
  180 ms (`Leave::Fade`; not on Windows, where this window cannot fade).
- At once, as before: reduced motion, motion off, a saved battery, a lock, and stepping aside for a picture of the screen.

While the window is open the main window looks as it did: the person is still in Mini (`menubarHasPerson` in `state/desktopBridge.ts`). Its
chrome does not dim, and with the Pointer tail on the island's pill does not come back beside Voice.

## Its height

The window is as tall as what is in it. While it is seen to open it keeps the height it has, and takes the new one after. Then a new height
(another view, an answer that grows) is a glide of 200 ms (`auxiliary::Glide`), on macOS moved and resized in one atomic AppKit step
(`macos::place_window`). Only with the switch on. Linux changes height at once: while a window shrinks there, WebKitGTK draws the page's last
picture on the window's lower edge with its top cut off, for as long as the glide would last.

## The icon

What the icon *means* is unchanged: the face says what Mini is doing and the corner says that something needs the person. The motion only
says it so that it is noticed.

| Mini | How it moves | Then |
| --- | --- | --- |
| works | the logo's own petals turn behind its face, once round in 8 s. In the one-colour icon (macOS) they turn paler than the face as they set off | after about a minute the petals turn on by one every 4 s (macOS); after two rounds they rest (Windows) |
| needs you | it hops, and the dot pops out | still, with the dot |
| needs you, high risk | it hops twice, with the larger dot | still, with the larger dot |
| is done | it nods and blinks once | still |
| is paused | the eyes close and it turns pale | still |
| opens its window | it gives, as the drop leaves it | still |
| has nothing to do | nothing | still |

A change starts from where the icon is, so two in a row do not jump.

**At work it is the logo, and its petals turn** (December 24, after two versions the owner's side turned down: "the three dots is the one I
don't like in the working version, and let's keep the motion as clear and near to the original logo"). The mark is two layers, the face
over the petals, and only the lower one turns. So any frame, taken by itself, is the Mini logo with its petals a little further round: no dots
in place of the eyes, no second ring, no other size. The logo's petals are lighter than its face, and one colour cannot say that. So a
working Mini's petals are at 0.7 of their strength there (`WORKING_PETALS`), and the face stands out from them; chosen by the owner's side
from a film of both. At rest the mark is solid, as in the file. A still picture says the same: on macOS a working Mini has the paler petals
where nothing may move, too. A coloured icon that may not move (Linux, Windows after its two rounds) is the plain logo, and the window's own
line says that something is at work.

**A still icon costs nothing.** There is no timer that runs all the time: `TrayMotion::next` says when the next picture is due, and says
nothing while the icon rests, so the event loop sleeps as before. A picture is drawn about 30 times a second for a change (about a second),
20 times a second for the first minute of work, and then 28 pictures every 4 seconds: under eight a second for work that goes on for an hour
(a test holds it to that). It stops with reduced motion, in Low Power Mode and under battery saver.

**Each system as far as it goes** (`tray_motion::Moves`):

- **macOS: alive.** A status item takes a new image at any time. The icon stays a template, so the menu bar
  colours each picture. That has to be said with every picture (`tray::Slot`): tray-icon's plain `set_icon` makes it an ordinary black one
  again, which stayed black on a dark menu bar until December 24. Whether
  the icon can be seen is not used to stop it: `occlusionState` of a status item's window no longer tells on macOS 27 (Apple Developer
  Forums, thread 836113). That is why the motion has an end of its own.
- **Windows: brief.** `Shell_NotifyIcon` changes the picture as easily, but Microsoft's guidance is not to use long-running animations in
  the notification area to show continuous activity; brief ones for a change are fine. So the icon moves for a change and for two
  rounds of its petals, and rests after that.
- **Linux: still.** Every picture goes to the panel over D-Bus, and GNOME Shell has an open report that it keeps every icon picture an
  app sends (gitlab.gnome.org, gnome-shell 4944). The still pictures say the same there.

`MINI_TRAY_MOTION=still|brief|alive` tries one of the three on another system. The pictures of a day:
`MINI_TRAY_LOOKS=/tmp cargo test -p mini-desktop --lib tray_film -- --ignored`.

Files, all in `crates/mini-desktop/src`: `tray_motion.rs` (the motion as numbers, and when to wake up), `icon.rs` (`tray_rgba_posed`
draws a pose from the mark's own numbers), `tray.rs` (puts it on the icon), `bgrun.rs` and `app.rs` (keep the time).

## Not seen yet

Tried in Mini's own window on Linux, with a stand-in tray set to `alive`; closing was looked at there picture by picture. On macOS and Windows the code is type-checked only: the drop
against the real glass panel and shadow, the icon at its real size in the menu bar, and what the motion costs a battery still need a look.
