# Molt: a new version changes in place

Lab: **Molt**, core setting `labs.molt`, off by default. Code: `ui/shell/src/state/molt.ts` (the sequence, pure parts
tested), `state/moltShell.ts` (frames, bridge, presses), `frame/Molt.tsx` and `frame/moltGl.ts` (the veil and the note).

## The reference

A desktop agent app shows "Update ready: your sessions keep running while it restarts". Pressing Restart dissolves the
window into a dark veil with a split-colour edge and sparks that runs out from the press, and the new version comes
back with the agent still writing mid-reply. The point is that an update is not an interruption.

## What Mini does with it

Mini's apps are many small documents in panes, not one window, so Molt works per app:

1. **Nothing stops while it downloads.** When you update an app that is open, its panes keep running the version they
   have (AppFrame holds the old binding, `moltHeld`) while the host fetches and checks the new one. A small drop
   breathes where you pressed, so you can see something is on its way.
2. **The app is told to save.** Before the swap each of its documents gets `lifecycle discarding`, the contract's
   existing "save now" (CONTRACT §5). No new permission and no new message.
3. **The veil travels.** A ring with an uneven, moving edge closes from where you pressed. It reaches each pane of
   that app in turn by its distance from the press, and enters each one from the side that faces the press, so two
   Notes panes on opposite sides of the window go dark one after the other, like the change passing through the room.
   Panes of other apps are never covered: they keep running. A pane that is not showing is never covered either: an
   app kept alive behind Library (or another page in its place) changes unseen, and the Island and Voice, which are not
   panes, change at once.
4. **The swap happens under the shut veil.** The old documents soften (blur) as the veil closes, the frames swap, and
   the veil opens from the same side once each pane's new document says hello, or after five seconds for an app
   without the SDK.
5. **It says what changed.** A short note in the pane names the new version and the first line of its "what's new", or
   says that your other panes kept running.

The veil uses the theme's own desk and accent colours, so it looks like the room you are in rather than a stock effect.
The edge splits into three offset bands (the chromatic edge in the reference) and sparks twinkle near it.

### Three more places it fits

- **Making an app.** When `mini app dev` links a rebuilt app again (a Builder or Agent rebuild), its panes reload under
  the same veil instead of flashing blank. No note: you know you rebuilt it.
- **Updated elsewhere.** A pane whose app changed version without a molt of ours (another window, the host on its own)
  opens out of the veil once its new document is ready, with the note.
- **Mini itself.** Install and restart in Settings › About closes the veil over the whole window before Mini replaces
  itself, and the next start opens out of it with "Mini x.y.z is in place". If the install fails, the window opens
  again at once.

## Motion and fallbacks

- Reduced motion (Mini's setting, or the system's unless you picked full motion): no ring, no travel, a short fade.
- No WebGL: a plain veil in the desk colour clips to a growing circle, then fades.
- The veil never takes clicks. The whole-window veil holds occlusion (`occlude("molt")`) so native pages are pictured
  under it.

## Not done

- Not yet seen in a running Mini; covered by `state/molt.test.ts`, `state/moltShell.ui.test.ts` and `frame/molt.ui.test.ts`.
- An app's live state is not carried across: the new document opens from what the app saved. Carrying in-memory state
  across versions would need a new SDK message and is left for later.
