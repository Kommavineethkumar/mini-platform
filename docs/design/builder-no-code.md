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
2. **The app, with the chat beside it:** try it, ask for a change, or change it by hand.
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

## What was considered

- **A canvas with panels, like a design tool.** Powerful, but every control is on screen before it is needed, and D31's design
  leaves a drag-and-drop builder out of this version. Rejected.
- **A wizard (describe, choose, publish).** Clear the first time and in the way after that: most of the work is the tenth
  small change, not the first version. Rejected.
- **Chat and app side by side, tidied, with details in a sheet.** Keeps what works, and takes away the jump to the studio. Chosen.

## Parts

Each part merges alone.

1. **The working screen:** header, chat, the build and failed states, narrow windows.
2. **About this app and Publish:** the app's details without the studio.
3. **Start:** starters for work, and app cards that can be read.
4. **Change it by hand:** the no-code view gathers its Labs tools into one Edit mode.
5. **Room for a big app:** long histories, the app's screens and what it keeps.

