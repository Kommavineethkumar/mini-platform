# Writing a Mini design hub page

Start from `_template.html`. Each page is one area of Mini (shell, apps, agent, portal, voice...) with bold concepts.

## Hard rules
1. Standalone full HTML document: `<!doctype html>`, charset, viewport (`viewport-fit=cover`), `<title>`.
2. Relative links only: `index.html` and sibling pages. No absolute URLs.
3. No external resources at all: no web fonts, CDNs, remote images, iframes, fetch/XHR. Inline SVG and CSS only.
4. Link `hub.css`, then your own `<style>` for concept visuals; `<script src="hub.js"></script>` then your script in a `{ }` block.
5. Light and dark through hub tokens (`--bg --surface --surface-2 --ink --ink-2 --muted --hair --accent --wild`). If you invent colors, use `light-dark()`.
6. Works at 400px, ~720px and desktop with no horizontal page scroll. Grids collapse below 720px.
7. Honour reduced motion: gate JS animation on `window.hub.reduced`; CSS is covered by hub.css.
8. Show/hide with `el.hidden`. Never `alert`, `confirm` or `prompt`.
9. Keep each page under ~1400 lines. All sample content is fictional.

## Structure
- `header.hub-top` (with `<span data-hub-theme></span>` in `.hub-slot`), `.page-head`, `nav.toc` (auto-built), concept sections, `.verdict`, footer.
- Each concept is `section.concept#id` with an `h2`, a `.tag.wild` or `.tag.grounded`, an interactive `.stage`, then the `.rationale` grid:
  Who it's for / Why it surprises / How it adapts to the open app and split panes / Trade-offs / Build cost (S, M or L).
- Label at least one concept per page "Wild". Mix in grounded ones that could ship.
- End with a `.verdict` callout: "What I'd build first".

## Design guidance
- Mocks should feel native: macOS-first (traffic lights, 12px radius, hairlines, soft shadows), and note Windows/Linux variants where it matters (caption buttons on the right, no vibrancy fallback).
- Make concepts interactive: a click, drag, toggle or keystroke that reveals the idea. Static diagrams are a last resort.
- Be specific: real labels, plausible data, concrete states (empty, busy, error), not lorem ipsum.
- Think as designer and PM: say who benefits, what it costs, and what you would cut.
- Preview by opening the file directly in a browser; no build step.
