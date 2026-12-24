# Builder

Builder makes a Mini app from what a person describes. This page covers only what a person meets around the hand-offs with
Canvas and Creative; the rest of Builder is described in its code (`apps/builder/src`) and its tests.

## Start

Start asks one question, `What do you want to make?`, with one box and `Make it`, a few starters, `Continue <name>` and
`Your apps`. The box has the keyboard when Start opens. Enter makes the app; Shift+Enter starts a new line.

## The working screen

The app is on the right and the chat about it on the left. The header has `Apps` (back to Start, where the other apps and a new
one are), the app's name with the version on screen, `Undo`, `Redo`, `More` and `Publish`. Undo, Redo and Publish wait for an app
to use them on.

Each change in the chat ends with one quiet line: `Version 3`, whether it is `On screen` or `Undone`, when, `Show changes` and
`Go back`. While the first version is made, the stage lists the steps and, once Builder has planned it, what the app will do. An
ask that comes to nothing stays in the chat with why, `Try again` and `Change what I asked`.

Under 720 px the screen shows the app or the chat, with the box under either. It turns to the chat by itself when only the person
can go on. The reasons for this layout are in [Builder's no-code view](../design/builder-no-code.md).

## Hand-offs with Canvas and Creative

The same words and icons name each destination in Canvas, Creative and Builder
([cross-app flow](../design/cross-app-flow.md#canvas-creative-and-builder)).

### Arriving: Make an app from this

`Make an app from this` in Canvas (a frame or shapes) or Creative (a session or one card) opens Builder on Start with the box
filled in: a sentence and an outline of what came. Above the box a small note says where it came from, `From Canvas: Trip
planner` or `From Creative: Offsite ideas`, with that app's icon, `Open in Canvas` (or `Open in Creative`) to go back to the
frame or session, and a Dismiss button that takes the note away and leaves the words. Nothing is made until the person
presses `Make it`; they can change the words first.

A send Builder cannot read, or one sent more than 10 minutes ago, is said on Start (`That was sent a while ago, so Builder did
not fill it in. Try again from Canvas.`) and the box stays as it was. The same send is filled in once: a reload that brings
the view back does not fill it in again.

### Leaving: Send to…

On the working screen, `More` has one row, `Send to…`, for an app Builder wrote (not for a page made in the visual editor). It
shows its rows in the same menu, with `Back`:

- `Get feedback in a session` opens Creative's `Start a session about this` sheet for a Review session named `Review: <app
  name>`, with no cards; people add what they think once it starts.
- `Put on a board` puts a small frame set on the open board in Canvas: the app's name, the person's first ask, and a frame
  each for its headings, buttons and fields.

Both carry the way back (`Open in Builder` there opens this app). The app's code, its data and its later changes stay in
Builder. When Creative or Canvas is not installed or is turned off, a line at the top of the working screen says so, with
what to do.

`{ project }` in Builder's view params opens one of the person's apps; when it is not there any more, Start says so under
`Your apps`.
