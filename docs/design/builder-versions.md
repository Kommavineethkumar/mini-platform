# Versions of an app (Builder)

## History

On for everyone. The version words in the header, **More › History** and the `H` key (when no box has the cursor) open it for the app on
screen. A narrow header has no room for the version, so there it is More.

- **The timeline.** Every version, newest first, grouped by day: a real picture of it, its name or the words that made it, its number
  and when. Marks say which one is on screen, which one people have (Published), and which were undone or replaced. `Named` leaves
  only the ones with a name. The up and down arrows, Home and End walk it, and Escape closes it.
- **A large look.** The version you pick runs beside the timeline (above it on a narrow screen) with the app's examples, and
  **What this version changed** says it in words.
- **Compare.** Any two versions, side by side or with the [slider](builder-compare.md), and what is different in words.
- **Names.** `Name this version` gives one a name, which can be changed or taken away, each with Undo.
- **Restore this version.** The version comes back as a new one on top, so nothing after it goes. The notice has Undo, and so has the
  header. While Builder makes a change nothing can be restored, and History says so.

Nothing is dropped by a new change after Undo or `Go back`: the versions it takes the place of leave the chat and stay in History as
**Replaced**, with the number they had. So two rows can say "Version 5", one of them replaced.

### What is stored

All of it is in the app's own draft, one value of at most 600 KB. A name is `called` on its turn; replaced versions are in `past`
(at most 60). A page is stored as what is different from an earlier one (`core/app/pack.ts`), so 60 versions of a 40 KB app fit where
about 15 did. The first page and the one on screen are always stored whole. When it still does not fit, the oldest go first and
named ones last; the timeline keeps the words of a version whose page went and says it is no longer kept. Drafts stored before this
open as they were, and damaged entries are left out one by one.

- `apps/builder/src/core/versionHistory.ts`: the timeline, names, words and restoring.
- `apps/builder/src/core/app/history.ts`: `setAside`, and what goes first (`prune`).
- `apps/builder/src/ui/VersionHistory.tsx`, `useVersionHistory.tsx`: the screen, the notices and the wiring.

### Not done

- An older Mini that opens a draft stored by this one shows the first page, the one on screen and any other stored whole; if it saves,
  the packed ones go.
- What an app has saved is not part of a version: restoring changes the app, never its records.
- Versions are not shared: a copy of an app starts without the replaced ones.
- Tried in Builder on its own page in Chromium, not inside the desktop app.

# Versions in pictures (Labs)

Turned on with the Builder setting `labsVersions` (also in Settings › Labs). Off by default.

## What it does

Once an app has two versions, a row of small pictures sits above Builder's chat: one picture per version, oldest on the left,
newest on the right. The version on show has an accent ring; versions after it (after an Undo or a step back) are faded. The line
under the row names the version you are looking at: "Version 3 (on show): Make it blue".

Pressing a picture shows that version. Going back works like **Go back to this version**: the later versions stay, faded, and
pressing one of them brings it back. A new change after going back takes them out of the row; they stay in History. While a change runs the row is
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
