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
3. **Next version** (second part, `nextVersion.ts`): Mini's agent reads a frame and its open threads and returns the
   frame's next version, placed beside it, with an answer in every thread it addressed. Versions are kept in the
   `canvas-versions` room so each frame lists its earlier and later versions.

## Collaboration and safety

- Everything shared goes through the board's own rooms (canvas, comments, versions), so it reaches exactly the people the
  board is already shared with, and nobody else. A personal canvas stays on the device.
- The agent pass only runs when the person presses the button on their own device, in a stricter read-only mode that
  changes nothing; teammates' comments go to it as untrusted data, and its answer is validated before Canvas writes it.
  Nothing here widens what the agent may do.
