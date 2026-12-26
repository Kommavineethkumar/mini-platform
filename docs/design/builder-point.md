# Point at your app (Builder, Labs)

**Switch:** Builder setting `labsPointAt`, also in Settings › Labs as "Point at your app". On while the no-code view (`labsNoCode`) is on, until the person moves this switch, as **Select a part** in [Edit mode](builder-no-code.md#edit-mode). There a press opens the panel of [Click to edit](builder-click-to-edit.md), and Shift and a press pins parts as below.

## What it does

While Builder shows your app beside the chat, a **Point** button sits above the preview. Press it (the preview gets an
accent outline) and move over your app: each part you hover is outlined, with its name in plain words ("Button: Add
habit"). Click a part to pin it. Hold Shift to pin up to three; a second click on a pinned part takes it off. Esc, or
Point again, stops.

Pinned parts sit in the chat box's own frame, above the words, numbered like the rings
drawn on the app, each with an × to take it off. Under them
are a few one-press changes that fit the kind of part (a button: Stand out more, Quieter, Clearer words, Remove; a list:
Roomier, Add sorting, Add a search, Empty state; and so on). Or type what should change. While a
change runs, a quick change waits in line when Line up changes is on.

The ask goes to the model with a short note naming each pinned part, where it is (a CSS path) and its first markup, and
"change only what I pointed at, unless the change needs more". The chat shows only your words, with "About the button
“Add habit”" under them. Once the new version loads, the parts you pointed at glow briefly, so you see what changed
without hunting for it.

## References, and how it goes further

- Panze, "AI App Builder Workspace (Agent + Code Editor)", https://dribbble.com/shots/27602401: the prompt and the app
  side by side, the agent's steps visible.
- Sujon Hossain, "Oripio AI App Builder Dashboard", https://dribbble.com/shots/27670684: kinds and templates to beat the
  empty prompt box.
- marked.dev, AI tag, https://marked.dev/explore?tag=ai: one-press refine chips beside a result.
- Lovable's visual select is the familiar starting point: click an element, then describe the change.

Mini's version adds: several numbered pins at once; names in plain words instead of tags; changes that fit the kind of
part, one press each; a glow on the changed parts after the new version shows; and clicks while pointing never reach the
app, so pointing at "Delete all" deletes nothing.

## Safety

The pointer is a script added to the same sandboxed preview document (opaque origin, `allow-scripts allow-modals`, the
same CSP). It only reads the page and draws an overlay; it adds no capability and no permission, and it is left out of
the smoke run and of installed packages. Messages from the frame are checked for shape and clipped (text 40, markup 160
characters) before they reach the ask. Commands into the frame are taken only from the parent on the preview's channel.

## Code

- `apps/builder/src/core/point.ts`: the setting, pins, the ask note and its parsing, tweaks, and the in-frame pointer.
- `apps/builder/src/core/preview.ts`: `buildAppDoc` adds the pointer when `point` is set (never with `smoke`).
- `apps/builder/src/ui/usePreview.ts`, `PreviewPane.tsx`: the Point button, pins and glow sent to the frame.
- `apps/builder/src/ui/Thread.tsx`, `App.tsx`: pins above the box, quick changes, and the ask that carries them.
- Tests: `apps/builder/test/point.test.ts`, `apps/builder/test/thread.test.tsx`.
