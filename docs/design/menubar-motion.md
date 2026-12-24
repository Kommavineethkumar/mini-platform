# Motion at the menu bar

Labs, off by default: the same core switch as Mini's opening, `labs.unfold` ("Opening and icon animation" in Settings › Labs; see
[unfold.md](unfold.md)). With it on, the menu bar window comes out of Mini's icon, and the icon itself moves from one state to the
next. With it off, the window drops in as before and the icon is the still pictures of
`docs/superpowers/specs/2026-12-24-menubar-icon-and-screen-design.md`.

Asked for by the owner's side on December 24: "similar motion to the menu bar opening, and even better check if we can have the menu bar
icon avatar as animated one. That will also reflect the state or status of Mini." One switch for both is the builder's call.

## The window

Mini's opening, small and quick, for a window that opens many times a day: 560 ms (1.75 × `--dur-settle`) on one clock.

1. **Drop (0–22%).** A drop of warm glass falls out of the icon, drawn long by its weight, with Mini's face in the front of it.
2. **Spread (22–58%).** It lands flat and grows until the window's rounded edge holds it. The face swings over to its place in the head.
3. **Clear (58–92%).** The glass lightens and goes, the rows rise under it, and Mini blinks.

- It comes out of the icon wherever that is: the desktop says how far along the window's edge, and which edge (a taskbar at the bottom of
  the screen turns the motion over). Opened by its key with no icon to be found, it comes out of the corner the system keeps its icons in.
- A window the person keeps open somewhere else (D131) has no icon to come out of, and opens as before. So does one that only stepped
  aside for a picture of the screen.
- **Never in the way.** The window under the glass takes keys and presses from its first frame. Any key, press or scroll ends the motion.
- In a view without Mini's face (the control panel, a bot's conversation) the face melts into the glass.
- Reduced motion, motion off, macOS Low Power Mode and Windows battery saver: no unfolding.

**How.** `pages/menubar/unfold.tsx` and `unfold.css` play it when `menubarShown` carries `unfold: {x, below}`
(`window_state::popover_origin`). macOS draws a glass panel and a shadow behind the page, which would show as a finished empty window
under the drop. So the desktop takes both away (`macos::show_panel`) until the page says that the warm glass covers the window
(`{type:"menubar.unfolded"}`). It gives them back on its own 0.9 s after the window opened, or 0.6 s after the page was told to
play, whatever the page does.

A page draws nothing while its window is hidden, so a window that opens again would first show the finished window of the time before.
On macOS and Linux it stays all but invisible until the page says that its first frames are drawn (`{type:"menubar.unfolding"}`), or for
0.25 s; the drop is still in the icon then. The motion is made of `transform`
and `opacity` only: these run apart from the page, which is busy when the window is new.

## The icon

What the icon *means* is unchanged: the face says what Mini is doing and the corner says that something needs the person. The motion only
says it so that it is noticed.

| Mini | How it moves | Then |
| --- | --- | --- |
| starts to work | the eyes part into three dots, the petals make one slow turn (12 s, as in the window) and the dots ripple | the dots ripple once every 7 s (macOS); still (Windows) |
| needs you | it hops, and the dot pops out | still, with the dot |
| needs you, high risk | it hops twice, with the larger dot | still, with the larger dot |
| is done | the dots draw together into eyes, it nods and blinks once | still |
| is paused | the eyes close and it turns pale | still |
| opens its window | it gives, as the drop leaves it | still |
| has nothing to do | nothing | still |

A change starts from where the icon is, so two in a row do not jump.

**A still icon costs nothing.** There is no timer that runs all the time: `TrayMotion::next` says when the next picture is due, and says
nothing while the icon rests, so the event loop sleeps as before. A picture is drawn about 30 times a second for a change (about a second),
10 times a second for the first turn, and then 12 pictures every 7 seconds: under two a second for work that goes on for an hour
(a test holds it to that). It stops with reduced motion, in Low Power Mode and under battery saver.

**Each system as far as it goes** (`tray_motion::Moves`):

- **macOS: alive.** A status item takes a new image at any time. The icon stays a template, so the menu bar colours each picture. Whether
  the icon can be seen is not used to stop it: `occlusionState` of a status item's window no longer tells on macOS 27 (Apple Developer
  Forums, thread 836113). That is why the motion has an end of its own.
- **Windows: brief.** `Shell_NotifyIcon` changes the picture as easily, but Microsoft's guidance is not to use long-running animations in
  the notification area to show continuous activity; brief ones for a change are fine. So the icon moves for a change and for the first
  turn, and rests after that.
- **Linux: still.** Every picture goes to the panel over D-Bus, and GNOME Shell has an open report that it keeps every icon picture an
  app sends (gitlab.gnome.org, gnome-shell 4944). The still pictures say the same there.

`MINI_TRAY_MOTION=still|brief|alive` tries one of the three on another system. The pictures of a day:
`MINI_TRAY_LOOKS=/tmp cargo test -p mini-desktop --lib tray_film -- --ignored`.

Files, all in `crates/mini-desktop/src`: `tray_motion.rs` (the motion as numbers, and when to wake up), `icon.rs` (`tray_rgba_posed`
draws a pose from the mark's own numbers), `tray.rs` (puts it on the icon), `bgrun.rs` and `app.rs` (keep the time).

## Not seen yet

Tried in Mini's own window on Linux, with a stand-in tray set to `alive`. On macOS and Windows the code is type-checked only: the drop
against the real glass panel and shadow, the icon at its real size in the menu bar, and what the motion costs a battery still need a look.
