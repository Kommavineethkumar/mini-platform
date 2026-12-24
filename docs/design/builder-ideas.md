# Ideas from your app (Builder, Labs)

**Switch:** Settings › Labs › "Ideas from your app" (Builder setting `labsIdeas`). On while the no-code view (`labsNoCode`) is on, until the person moves this switch.

## What it does

After a change in Builder works, the chat offers a few ideas for the next one. Without this lab they are the same four
every time ("Make it look friendlier", "Add a search box", ...). With it on, the ideas come from the app itself:

- **What makes the app harder to use first.** Buttons that show only an icon and have no name a screen reader can say;
  fields whose only label is the hint inside them.
- **Then what a list usually grows into.** A friendly empty state, remembering entries between visits, a search box, a
  count (or "how many are done and how many are left" when things can be ticked off), undo for a delete, sorting.
- **Then the look.** Dark mode, a visible focus outline.

Each idea carries one short sentence about this app ("1 button shows only an icon, so a screen reader can only say
“button”."). It shows as the chip's tooltip and, once the idea is pressed, as a line above the chat box until the words
are changed. A press only fills the box; nothing is sent until the person sends it. Ideas step aside while a
part of the app is selected, which has quick changes of its own. At most three are shown. An idea the
person already asked for in this app is not offered again, and when fewer than three are found the plain follow-ups fill
the rest, leaving out one the app already does (it can search, edit, save a file, or has an overview).

## References and how it goes further

Lovable and similar builders suggest next steps after each generation. Those suggestions usually come from the model and
are generic. Mini's go further in three ways:

1. **Read, not guessed.** The rules read the app's one HTML file (markup, `<style>`, `<script>`) in `core/ideas.ts`, with
   no model call, so they are instant, free and the same every time for the same app.
2. **Each one says why, about this app.** The person sees the reason before sending, which also teaches what makes an app
   good.
3. **Care before features.** Accessibility gaps come first, so the easiest next step is also the kindest one.

## Code

- `apps/builder/src/core/ideas.ts`: `ideasFor(html, asked, max)` and the ordered rules. Pure.
- `apps/builder/src/ui/Thread.tsx`: an `ideas` prop shown in place of `suggestions`, and the "why" line.
- `apps/builder/src/ui/App.tsx`: reads the switch and works out the ideas when the app or its asks change.
- Tests: `apps/builder/test/ideas.test.tsx`.
