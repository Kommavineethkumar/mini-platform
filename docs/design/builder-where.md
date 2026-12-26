# Show where it changed (Builder, Labs)

Settings > Labs > **Show where it changed** (Builder setting `labsWhereChanged`, off by default).

## What it does

When Builder makes a change and you keep it, the new version of your app shows, and Builder's own pointer, a small arrow named
"Builder", moves through the app to each part that is new or changed. It rings each one for a moment with a label, **New** or
**Changed**, and moves on; earlier rings dim as it goes, and when it has been everywhere the whole walk fades. It visits five
places at most; the last label says how many more there are ("Changed · 3 more").

You lead. The moment you move your pointer, press a key, scroll or touch the app, Builder's pointer steps aside and fades, so the
walk never gets in the way of trying the change.

Under the change in the chat a quiet line counts the places ("2 new parts and 1 changed in your app.") with **Show me**, which
walks it again. The line is only on the change that is on show; after Undo or going back to another version it goes away. A change
with nothing to point at (how the app saves, say) gets no line and no walk.

With reduced motion the pointer does not travel: the places ring together, then fade.

## How it knows what changed

Every version, once its page has been still for a moment after loading, notes each visible part: where it is (a path from the
page's body, the same kind Point at your app uses) and a fingerprint of the part itself: its own words (not its children's), a few
attributes (class, src, href, placeholder, label, title, role) and its computed look (colour, background, size and weight of type,
corners, padding, border, shadow, alignment, display).

When a change lands, the stage sends the new version the notes of the version before, and the new version compares:

- A part whose fingerprint the version before also had is not new, wherever it moved to. So adding a row at the top does not
  make every row below it "changed".
- Of the rest, a part at a place the version before had is **Changed**; at a new place it is **New**.
- Only the outermost is kept: a new card is one stop, not one per line in it.
- Parts of the version before whose fingerprint is gone are counted as taken away (outermost only). They can't be pointed at, so
  they are only counted in the chat's line.

The comparison is in `diffMarks` (tested) and repeated inside the frame's script, which runs from its source text.

## Inspiration, and what Mini adds

From [affectUI](https://www.affectui.com)'s **Agent Cursors**: an agent's own named pointer, working in the same space as you, and
the idea that you lead and the agent's presence fades when you act. Only the idea was taken; no code, art or wording.

What Mini adds:

- The pointer is not decoration: it walks through what this change actually did, worked out by comparing the two versions as they
  render, so it also finds changes that came from styles or from the app's own script.
- Moved parts are told apart from changed ones, so a list that grew by one item shows one stop.
- The chat keeps a plain count with Show me, so the walk can be seen again without redoing anything.
- With Point at your app also on, the places you pointed at are not lit twice: the walk covers them.

## Safety

Nothing here widens what the app may do. The script runs inside the same sandboxed preview frame (opaque origin, no network, the
same CSP), only reads the page and draws an overlay that takes no clicks, and never presses anything in the app. It answers only
the parent on its own channel. The smoke run never gets it.

## Files

- `apps/builder/src/core/whereChanged.ts`: the setting, the comparison, the chat's words, and the frame script `bootWhere`.
- `apps/builder/src/core/preview.ts`: `buildAppDoc` adds the script when `where` is on.
- `apps/builder/src/ui/usePreview.ts`: passes the frame's `marks` and `toured` on.
- `apps/builder/src/ui/PreviewPane.tsx`: `AppStage` keeps each shown version's notes and sends the walk once the new version loads.
- `apps/builder/src/ui/App.tsx`: asks for a walk after each kept change; `Thread.tsx`: the line under the change.
- Tests: `apps/builder/test/where.test.tsx`.
