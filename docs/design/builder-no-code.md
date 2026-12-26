# Builder's no-code view: one flow from an idea to an app in Mini

The owner asked for the no-code view to be redesigned: easier to use, better looking, and able to carry a whole app from a
sentence to something installed. This page is the direction and the reasons. It covers Start, the working screen, the
app's details and Publish. The code is `apps/builder/src/ui`.

## What was wrong

Found by using Builder as a person would, light and dark, wide and narrow, with a scripted model.

| Where | What happened |
| --- | --- |
| Failed first version | The person's own words vanished from the chat, and the stage said "The reply has no html document and no edits." |
| More | "Home widget", "Check before sharing", "What it can access" and "Export a copy" left the no-code view for the developer studio: nine tools, "Valid manifest", an app id. For an app made from a sentence, "Add a widget" there changed nothing. |
| Chat | Every change carried two buttons, so the buttons were louder than the words. |
| Before there is an app | Undo, Redo, Publish and most of More were offered with nothing to use them on. |
| Narrow | The app and the chat were stacked, each in half a window. |
| Start | Every starter was for home life. App names were cut to make room for "New". |
| Changing the app by hand | Pointing at a part, typing over text and trying a colour each sat behind their own Labs switch, so the no-code view had none of them. |

## The direction

**The app is the subject; everything else explains it or changes it.** Three places, always the same way round:

1. **Start:** say what you need, or open an app you made.
2. **The app:** it fills the window. Try it, ask for a change, change it by hand, or see all its screens on a map.
3. **About this app and Publish:** what it is, what it can use, where it shows up in Mini, and the one press that adds it.

The owner's aim is **full-fledged apps**: several screens, data that is kept, and many changes over weeks. So the flow is judged
on the tenth change as much as the first: long histories fold, the app's plan stays readable as it grows, and what the app keeps
and connects to has one place.

A person who does not write code never leaves these three. Code and the code project stay one press away, under "For
developers".

Rules that follow from it:

- **A control shows when there is something to use it on.** No Undo, Publish or More rows for an app that does not exist yet.
- **The person's words stay.** A request that failed is still in the chat, with why, in words that say what to do next.
- **One place for each act.** Undo is in the header. A change in the chat offers what only it can: what changed, and going back
  to it.
- **Each version has a number,** so "go back to version 2" means something in the chat, the header and Publish.
- **On a narrow window, one thing at a time:** the app or the chat, full height, with the box to ask always there.

## Start in pictures

Start said what you could make in six cards of words, which all looked alike. It now shows them: each starter is its app drawn
small (`ui/StarterPictures.tsx`), a timeline, a list with states, a month, a checklist, a board and cards, over its icon and name.
A person who does not know what to ask for picks by look, and sees that an app here has screens and records in it. Pressing one
still only fills the box.

- **The box comes first.** A larger question, one line, and the box raised off the page. The pictures are under it and never louder.
- **A gentle fan where there is room for six, a straight grid of three or two where there is not.** Each card lies a little over
  the one before it, so every title shows. The card in hand comes to the front, lifts and straightens; with reduced motion it only
  comes to the front.
- **Drawn, not captured.** The pictures use the kit's colours, so they are right in light, in dark and in a theme pack, load
  nothing, and are hidden from a screen reader, which hears the name and what the app gives.
- **A soft tint behind the top of Start,** mixed from the kit's hues. The working screen has one too, mixed from the app's own
  colour. Liquid Glass and contrast themes go without.

## App first

With the chat beside it the app had about two thirds of the window, under a bar of controls, and an app with six screens showed
one. The owner chose two of three drawn directions, and they are one design (`ui/AppFirst.css`):

- **The app has the window.** The ways to work with it, **Try it**, **Edit** and **Map**, are in the middle of the header. One row
  under the app has the versions on the left, the box to ask in the middle, and the tools of the way in use on the right: View
  (width, sample data, Compare, Reload) or the tools of Edit.
- **The box covers nothing at rest.** It is one line in that row. It opens over the app's lower edge while the person writes,
  while a change runs, and when there is something to read or answer. A new version keeps it open until the person goes back to
  the app. Escape or `Back to the app` closes it, never while it holds words.
- **The chat is one press away,** under the number of versions, and then stands beside the app as before. Builder remembers that
  choice on this computer.
- **The app's screens are down the side in pictures.** They are the tabs of the running app, so the names, the order and the open
  one are the app's own (`core/screens.ts` `bootViews`). An app with one screen has no list and no Map.
- **The map** shows every screen on one board with what the plan says it is for. Pressing one opens it, `Change` starts an ask
  about it, and under the board is what the app keeps. A line joins two screens only when the app declares a link between their
  records, with the name of the field on it. The map never draws a guess.
- **The ground is tinted with the app's icon colour,** so each app's room is its own and the app stands out from it.

**The pictures are the app itself.** One copy out of sight, with sample data, opens each screen in turn and sends back its markup
(`bootShots`); what is shown has everything that could run taken out, in a frame that allows nothing (`core/pictures.ts`). One
running copy for a moment costs the same for two screens or twelve. The pictures of the last few versions are kept, so Undo shows
its own at once. A field's words are in the picture; a password never is.

**A blank preview on Linux.** WebKitGTK can load a frame's page and draw nothing of it until something else in the window moves: a new
version stood blank, and a picture stayed white in dark. `ui/repaint.ts` gives a frame another opacity for two frames after its load, at once and
again when the screen has settled, which makes the browser draw it. Only WebKit on Linux gets this. A picture's frame is also hidden until its
page is there, so a card shows its own ground and never a white flash. A new frame that shows an app calls `drawFrame` in its `onLoad`.

Under 720 px, and with the no-code view off, the app and the chat keep their old places. A narrow window has Map on its bar.

## Publish and About this app

Both were a small icon over a column of words, beside a working screen that shows the app itself. They now open on the app
(`ui/AppHero.tsx`): its screens stand on a card tinted with its icon's colour, the open one in front.

- **Publish** is the app, its name and whether this Mini has it, what it will do in Mini, and one wide button. The words and the
  rules of what it warns about are as they were (`docs/design/builder-updates.md`).
- **About this app** shows each screen as it looks, two beside each other. Pressing one opens it, `Change` starts an ask about it,
  and the last place is `Add a screen`, so an app with one screen shows where the second would go. What a list keeps is one chip
  for each detail. The order is what the app does, what is in it, what it does in Mini, what it can use, then check and keep.
- **The same pictures** as the list of screens, so opening either costs nothing new, and an app of one screen has its picture taken
  as well. With the no-code view off both keep their list in words.

## Edit mode

The ways to change an app by hand came one at a time, each with a switch in Labs. The no-code view brings them together
(`core/noCode.ts` `withNoCode`): select a part, edit text, style, Compare, ideas from the app, lining up changes
and asking without changing. Each tool follows the no-code view until the person moves its own switch in Settings › Labs, and
then keeps that choice, with the no-code view on or off. Their settings have no default in the manifest, so the host answers
`null` for "no choice yet"; Builder (`withNoCode`) and Labs (`comesWith` in `ui/shell/src/state/labs.ts`) read that the same way.

They are one choice, **Try it** or **Edit**, in the header (on the stage bar in a narrow window):

- **Try it:** the app works as it will in Mini. Its tools are what matters while trying: Empty or With sample data, Compare
  once there is a version before, the size, and Reload.
- **Edit:** a press on the app picks what to change and never presses the app's own buttons. Its tools are Select a part (on to
  start with; it opens the panel of [Click to edit](builder-click-to-edit.md), which changes words too, so Edit text has no button here), Style, Fields for what the app keeps (`builder-fields.md`), and Screens (`builder-screens.md`). One line under the app says what to do now. Esc goes back to Try it.

A part selected with Shift, to talk about it, sits in the chat box's frame with a few quick changes, on a narrow window too, while the app is shown. A change
does not end Edit, since one small change is often followed by another. While a change runs, changes by hand and Style wait and the
line says so; parts can still be selected, and what is asked for them waits in line. Opening another app starts from Try it.

A menu of tools under one button was there before. It hid the tools behind a press each time and gave no sign that pressing the
app would no longer work it. Two named modes say both.

## An app for a project

With Projects on (Labs, [projects.md](projects.md)), Start can be opened for a project. One line by the box says "For Trip", in the place
of the note about words from another app and never beside it: those words win, and then nothing of the project goes with them. Under it,
folded, is what the project is for, with "Leave it out". It goes to the model with the first version only, as background
(`core/forProject.ts`); the chat shows the person's own words. The cross makes the app for no project, for that one app.

## What was considered

- **A canvas with panels, like a design tool.** Powerful, but every control is on screen before it is needed, and D31's design
  leaves a drag-and-drop builder out of this version. Rejected.
- **A wizard (describe, choose, publish).** Clear the first time and in the way after that: most of the work is the tenth
  small change, not the first version. Rejected.
- **Chat and app side by side, tidied, with details in a sheet.** Keeps what works, and takes away the jump to the studio. Chosen
  first, and still there with the chat open.
- **A picture for each version in the chat, beside the app.** The smallest step from that, but the app gets less room and its
  screens still show one at a time. The owner passed over it for App first and the map.
- **The map as the main view.** Good for an app with many screens, in the way for one with a single screen. It is a way to look at
  the app, one press from it.

## Parts

Each part merges alone.

1. **The working screen:** header, chat, the build and failed states, narrow windows.
2. **About this app and Publish:** the app's details without the studio.
3. **Start:** starters for work, shown as pictures, and app cards that can be read.
4. **Change it by hand:** the no-code view gathers its Labs tools into one Edit mode.
5. **Room for a big app:** long histories, the app's screens and what it keeps.
6. **App first:** the app fills the window, its screens in pictures, and the map.
7. **Publish and About this app in the same look:** the app on top, its screens as pictures.

