# Ask about what is on your screen

Date: 2026-12-24
Decision: D133
Builds on: `2026-12-24-menubar-ask-see-start-design.md` (the box) and the box's attachments (`ui/shell/src/pages/menubar/attach.ts`).

## What the person does

In Chat, the box has one **+**. It offers what they copied, then a picture of a window, of part of the screen, or of the whole screen.
Choosing a picture makes the menu bar window step aside. On a Mac the system's own pointer appears: click a window, or drag over a part.
Escape gives up. The window comes back where it was, on the view and the words they left, with the picture above the words, large enough
to check. They say what to do with it and send, or take it out with the x.

On Windows Mini copies every screen once and lays the copy over them, darker (`screen_picture/win.rs`). The person draws a part, or points at a window, and it shows as it was, with a line around it. The part or the window is then cut from the copy: what another window covered stays covered. Escape, a right click or another app coming to the front gives up. Nothing is written to a file and the clipboard is left alone.

This is off until the person turns on "Screen pictures on Windows" in Settings › Labs (core switch `labs.winpicture`), because it has only run on its own, under Wine. The main window tells the desktop how the switch stands (`menubar.picture.lab`, taken from the main window alone), and the desktop tells the box what it may offer. While it is off, or not known yet, the box offers nothing and an ask is refused, as before. Before it leaves Labs, try on a Windows computer: the three choices and Escape, two screens at different scales, and that Mini's own window is not in the picture.

Where the computer cannot take pictures (Linux on Wayland, Windows with the switch off), the + is the plain "Add what you copied" button.

## Permission

macOS asks whether Mini may record the screen the first time a picture is asked for, never at start. Until it is allowed the box says so
in one line, with a button that opens the right list in System Settings. macOS applies it when Mini is opened again.

## How it works

1. `{type:"menubar.picture", what}` from the menu bar window, and from no other window (`app.rs`).
2. `Native::hide_for_picture` hides the window and keeps its page, so nothing typed is lost however long the person takes to choose.
3. `screen_picture.rs`: macOS runs `/usr/sbin/screencapture` into a private folder and removes it; X11 reads the root window. One at a
   time, 24 MB at most, given up after 3 minutes.
4. The window is shown again and gets `menubarPicture({ok, mime, data} | {ok:false, reason})` (`state/screenPicture.ts`).
5. `attachScreen` makes it as small as any picture from the box (at most 1568 pixels on its longest side) and it travels with the message as
   one of `agent.ask.v1`'s `attachments`. The conversation in the menu bar keeps only its name.

If Mini is locked while the picture is taken, the picture is dropped and the window stays away.

## Checked, and not

Checked in the real app on Linux (X11) and end to end with the real Agent (`tools/e2e/menubar.e2e.mjs`). The macOS part compiles for
Apple silicon and its arguments are tested, but it has not been run on a Mac. To try there: each of the three choices, Escape, a second
screen, the first permission question, and Mini's own window as the picture.
