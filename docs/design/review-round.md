# Review round (Canvas, Labs)

Status: Labs, Canvas setting `labsReviewRound`, off by default (Settings › Labs › Review round).

## Where it came from

A post introducing a canvas where a designer, an engineer and a PM review a live prototype together: every option sits on
one canvas, any element can be edited in place, comments pin to the exact element, and an agent turns the open feedback
into the next version while earlier versions stay one click away.

## What Canvas does

1. **Inspect.** Select any shape and edit it right beside the board: text, position, size, rotation, fill and outline.
   A multiple selection edits the colours of all of them. Every edit is an ordinary canvas change: undoable, written to
   the canvas room, and live for everyone on the board.
2. **Comments pinned to a shape.** A thread can carry `shape`, the exact shape inside its frame it is about. Its marker
   sits on that shape; in Comments it reads "On Text: Good morning". The thread still belongs to the frame (`frame`), so
   a Canvas without the lab shows it on the frame, and a thread whose shape was deleted falls back to the frame.
3. **Next version** (`nextVersion.ts`, `useVersions.ts`). With a frame (or a shape in it) selected, Inspect offers
   "Draft next version" when the frame has open comments. Mini's agent reads the frame and those threads and draws the
   frame's next version. The draft comes back to the asker alone first; only "Place beside" writes it to the board.

## Going past the reference

The reference shows an agent folding a team's feedback into the next build. We kept that and asked what would make it
feel like Mini, where people stay in charge and the board is the record:

- **Then and Next, like tracing paper.** The draft is shown beside the current frame in one picture with a slider that
  fades from one to the other. Shapes the draft adds are outlined green, shapes it changes blue, and shapes it drops are
  outlined red on the older side. The same picture compares any placed round with the one before it, as both look now.
  It is drawn with the theme's own colour tokens, so it follows light, dark and custom theme packs.
- **Rounds stay on the board.** The next version goes beside the original, never over it, labelled with its round
  ("Sign up · v2"). Each round is recorded in the `canvas-versions` room (which frame came of which, who asked, which
  shapes continue which, which comments it answered), and Inspect lists a frame's rounds as v1, v2, v3 to jump between.
- **Every comment gets a receipt.** Mini answers each thread in place, on the asker's behalf and marked as a bot: "Done
  in “Sign up · v2”: …" or "Left as it was in “Sign up · v2”: …" with the reason. Threads stay open, because closing
  one is the commenter's call. A thread Mini answered comes back into the next round as soon as anyone replies again.
- **Private until placed.** Nothing the agent drew reaches anyone until the asker looks at it and places it, and placing
  is one change they can undo.

## Collaboration and safety

- Everything shared goes through the board's own rooms (canvas, comments, versions), so it reaches exactly the people the
  board is already shared with, and nobody else. A personal canvas stays on the device.
- The agent pass only runs when the person presses the button on their own device, in a stricter read-only mode that
  changes nothing: `agent.ask.v1` with `mode: "read"`, `interactionMode: "plan"` and one step, told to use no tools.
  Teammates' comments go to it as quoted data with short names (s1, c1) in place of real ids. Its answer is parsed
  strictly: unknown kinds, colours, shapes and comments are dropped, numbers are bounded and text is cut, and the asker
  sees the draft before anything is written. Nothing here widens what the agent may do.
- The versions room validates every record (`validVersion`), and a lineage that loops stops after 50 rounds.

## What has not been tried

Nothing here has run in a live Mini or against a real agent run, and real multi-person sync has not been tried; the
tests drive the pure rules and the panel with stand-ins for the engine.
