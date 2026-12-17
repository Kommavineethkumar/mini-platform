# Quick style (Builder, Labs)

**Switch:** Builder setting `labsLook`, also in Settings › Labs as "Quick style". Off by default.

## What it does

Press **Style** above the app's preview. A small panel shows the app's accent colour and its typeface, as the app has them
now: eight accents (Violet, Blue, Teal, Green, Amber, Coral, Pink, Graphite) plus any colour you pick, and four typefaces from
the device (System, Rounded, Serif, Mono). Each press shows on the live app at once. **Keep** saves the new style as its own
step in the chat ("Change the style: Teal accent, Serif type", answered "Changed the style in place."), so Undo and Before and
now treat it like any other change. **Cancel** or Esc puts the app back as it was.

No model runs, so it takes no time. Light and dark both follow: every `--accent` in the app's style takes the new colour.

Style waits while another change runs, and opening it stops Point, Compare and Edit text.

## Why, and how it goes further

Trying colours by asking an AI ("make it teal… no, greener") costs a full turn each time and can change more than the colour.
Builders like Lovable offer a theme picker for this. Builder's apps already keep their colours in CSS variables on `:root`
(the system prompt asks for it), so a style is a handful of values in the app's own stylesheet:

- `--accent` changes in every rule (light and dark), `--accent-soft` follows it (`color-mix` at 12%), and `--on-accent` is
  chosen so text on a filled button reads at 4.5:1 where it can.
- The base `font-family` changes everywhere it is used, while code set in its own monospace font keeps it.
- Scripts, comments and anything outside `<style>` are left alone.

When an app keeps its colours or type some other way, the panel says so and Keep asks the AI for the same change, spelled out.

References:
- Lovable, theme and visual edits in the editor
- Panze, "AI App Builder Workspace (Agent + Code Editor)", https://dribbble.com/shots/27602401
- marked.dev, AI tag, https://marked.dev/explore?tag=ai

## Safety

The live preview is the same sandboxed frame (opaque origin, the same sandbox flags and CSP). The frame only sets CSS custom
properties and a body font on its own page, and refuses any value that could close a rule or start markup. The source change
replaces values inside `<style>` and nothing else. No capability or permission is added.

## One Edit button on the stage bar

When two or more of the ways to change the app by hand are on (Point at your app, Edit text in place, Quick style), they
share one **Edit** button with a menu: "Point at a part", "Edit text" and "Style". While pointing or editing text the
button names what is on ("Pointing", "Editing text") and a press stops it, as Esc does. With every Builder lab on, the
stage bar holds five controls (Edit, Compare, Data, Device size, Reload), inside the six that SIMPLE_FIRST allows. A
single way keeps its own button, so nothing is hidden behind a menu of one.
