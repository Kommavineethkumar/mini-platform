# Watch it work (Builder, Labs)

**Switch:** Builder setting `labsWatchWork`, also in Settings › Labs as "Watch it work". Off by default.

## What it does

While Builder writes a change to an app that already exists, the live app beside the chat shows where each edit is about
to land, the moment that edit is known:

- The part being changed gets a soft field of dots in the app's own accent colour, dense at the edges and fading to the
  middle, inside a dotted outline with small corner squares. The dots drift slowly while the edit is written and go
  still once it is.
- Builder's pointer, with a "Builder" name tag, glides to the newest place. Under the tag, a line says what it is doing in
  plain words: "Changing the heading “Habits”", "Changing the look of the whole app", "Changing how it works".
- Every place already written keeps a quiet field and a small line with its name.
- Each line has **Leave it**. Press it and that place turns grey and hatched ("Keeping the button “Add” as it is"); that
  one edit is left out when the change is put together. **Undo** on the same line puts it back. If every edit is left out,
  nothing changes and the ask goes back in the chat box.
- When the new version shows, each place rings once with what really happened ("Changed the heading “My habits”", "Kept
  the button “Add” as it was"), then the dots settle away. A stop, Not now or a failed change fades the places with
  "Stopped. Nothing changed".

The line above the app says "Builder marks each part it is changing below. Leave it keeps one as it is." while this is on.
With Show where it changed also on, that lab's walk through the new version does the after part, so it is not done twice.

A new app, or a change the model writes as a whole new file, shows one place over the whole app ("Writing the app again"),
with no Leave it: there is nothing to keep separately.

## References, and how it goes further

- Jakub Antalik, Friends.dev, https://x.com/jakubantalik/status/2133605642258858192: real-time collaboration for coding
  agents on a shared localhost. Each person's agent has a cursor tag ("Jakub · Claude Code"), the region it is editing is
  outlined with a halftone dot field in that person's colour, and a chip says "Editing Hero.tsx" and then "Edited
  Hero.tsx". People chat at their cursors ("hands off my hero, Claude").
- Two replies under the post asked the questions this lab answers: "two agents editing one localhost, who wins the
  merge?" and "someone has to look at what actually ships".

Builder has one agent and one person, so Mini's version makes Builder's own agent a visible collaborator in the live app
and goes further in three ways:

1. **Where, before it lands.** The places come from the edit blocks as they stream, before anything is applied, and are
   named the way the person sees them ("the heading “Habits”"), not by file. A style edit is a place when its rule names
   one and "the look of the whole app" when it only touches `:root`, `html`, `body` or `*`; a script edit is a place when
   it looks one up and "how it works" when it does not.
2. **Leave it is the answer to "who wins".** "Hands off my hero" becomes a button: the person decides, edit by edit,
   while the change is still being written, and the model never gets to overrule it.
3. **A receipt on the real page.** After the change, each place says Changed or Kept on the new version, and only what is
   true: a Leave it pressed after the edit was already applied shows as Changed.

## Safety

The overlay is a script added to the same sandboxed preview document (opaque origin, the same CSP), like Point at your
app. It only reads the page and draws an overlay that takes no clicks except on its own lines; it never presses anything
in the app. It is left out of the smoke run and of installed packages. The frame is told only each place's hints (ids,
selectors, a few words, at most four each and eight places); the text an edit replaces stays with Builder. A `watch-leave`
from the frame counts only for a place id Builder knows. Commands into the frame are taken only from the parent on the
preview's channel. Leave it can only drop an edit; it cannot add one, and the change still goes through every check, the
smoke run and every permission ask as before. No permission or capability is added.

## Code

- `apps/builder/src/core/watchWork.ts`: the setting, reading edit blocks as they stream (`blocksSoFar`), where an edit
  lands (`hintsOf`), the places of a turn (`claimsAfter`, `toggleLeft`, `leftSearches`, `forFrame`, `readLeave`), and the
  frame script (`bootWatch`).
- `apps/builder/src/core/app/engine.ts`: `TurnRequest.onReply` (each reply as it arrives, with its round) and
  `TurnRequest.leave` (edits to drop when the reply is put together); `TurnResult.leftOut`.
- `apps/builder/src/core/preview.ts` (`watch` option), `ui/usePreview.ts`, `ui/PreviewPane.tsx` (`AppStage` `watch`),
  `ui/App.tsx`.
- Tests: `apps/builder/test/watchWork.test.ts`.
