# Versions in pictures (Builder, Labs)

Turned on with the Builder setting `labsVersions` (also in Settings › Labs). Off by default.

## What it does

Once an app has two versions, a row of small pictures sits above Builder's chat: one picture per version, oldest on the left,
newest on the right. The version on show has an accent ring; versions after it (after an Undo or a step back) are faded. The line
under the row names the version you are looking at: "Version 3 (on show): Make it blue".

Pressing a picture shows that version. Going back works like **Go back to this version**: the later versions stay, faded, and
pressing one of them brings it back. A new change after going back drops them, as it always has. While a change runs the row is
only a look.

The row keeps the newest 12 versions and says how many earlier ones there are.

## Where it comes from

Lovable's version history and the version panels in Figma and Google Docs. They list versions as messages or times, and people
find a version by how it looked.

## What Mini adds

- **The real app, drawn small.** Each picture is the version's own html, drawn the safe way App pictures draws apps: scripts and
  frames taken out, nothing loaded from the network, a sandbox with nothing allowed.
- **Only real differences.** Turns in a row that left the same app (a fix that changed nothing, a step that came back) are one
  picture; a change that failed adds none.
- **Look before you press.** The arrow keys, Home and End walk the row and name each version under it, so you can look through
  the history without changing anything. Hovering does the same.
- **Forward too.** Faded versions can be brought back with one press, not only with Redo one step at a time.

## Not done

- Not seen in a running Mini; covered by unit and render tests.
- Pictures show the markup and styles a version starts with, never what its scripts draw later.
