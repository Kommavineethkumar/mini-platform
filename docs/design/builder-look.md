# Quick style (Builder, Labs)

**Switch:** Builder setting `labsLook`, also in Settings › Labs as "Quick style". On while the no-code view (`labsNoCode`) is on, until the person moves this switch.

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
- An app Builder made shows Mini's own typeface, because the theme bridge sets it. There a chosen typeface is one rule in the
  app's own style that outranks the bridge's, for the body and its headings, which the sanitizer keeps; System takes it away
  again.

When an app keeps its colours or type some other way, the panel says that the AI makes this one, and Keep asks it for the same
change, spelled out.

References:
- Lovable, theme and visual edits in the editor
- Panze, "AI App Builder Workspace (Agent + Code Editor)", https://dribbble.com/shots/27602401
- marked.dev, AI tag, https://marked.dev/explore?tag=ai

## Safety

The live preview is the same sandboxed frame (opaque origin, the same sandbox flags and CSP). The frame only sets CSS custom
properties and one typeface rule on its own page, and refuses any value that could close a rule or start markup. The source change
replaces values inside `<style>` and nothing else. No capability or permission is added.

## One Edit mode on the stage bar

When two or more of the ways to change the app by hand are on (Point at your app, Edit text in place, Quick style), or the
no-code view brings all three, they sit in one mode: a switch at the left of the stage bar says **Try it** or **Edit**. In
Edit the bar shows "Select a part", "Edit text" and "Style" in place of the data switch, Compare and Reload, so it holds at
most five controls in either mode (six is what SIMPLE_FIRST allows). Closing Style goes back to Select a part. A single way
keeps its own button, so there is no mode for one tool. The whole flow is in
[Builder's no-code view](builder-no-code.md#edit-mode).
