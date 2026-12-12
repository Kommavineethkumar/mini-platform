# Research: Shapes, Spine, Pearl, Dial

Scope: the four mock themes, read from `ui/mock/designs/{shapes,spine,pearl,dial}.{html,css,js}`, the shared core
(`ui/mock/core/core.css`, `core.js`), the drafts in `ui/mock/concepts.html`, and, for the mapping, `ui/kit/src/tokens.css`,
`ui/shell/src/state/themePack.ts` and the four shipped `ui/shell/src/themes/*/theme.json`.

Conventions: **[V]** verified by reading the cited file. **[I]** inference. Paths are relative to `ui/mock/` unless they start
with `ui/`. Line numbers are those I read; where a statement rests on a whole section rather than one line, the file is named
without a line and marked "(section)".

## 0. Findings that change the brief

1. **Seven designs are on the core, not eight.** Only `dial, night, pearl, pencil, poster, shapes, spine` link `core/core.css`.
   `index.html` (Tint) and `matte` do not (grep of `designs/*.html`, `index.html`, `matte/*` for `core/core.css`). The gallery
   lists nine themes (`themes/themes.js:30-49`; Tint and Matte have their own mode keys). `THEME-FORMAT.md:7` also says
   "seven core designs". [V]
2. **The four themes already ship as theme packs**, with tier 1 and tier 2 only (`ui/shell/src/themes/{shapes,spine,pearl,dial}/theme.json`).
   None has a `style` (tier 3) or any `x-*` own token. Each sets only 7 kit tokens per mode (ground, raised, ink, muted, faint,
   accent, on-accent) plus `radius`, `layout`. [V] So the "what must the design system provide" list in section 8 is the delta
   between the mock and what those packs plus the shell already express.
3. **The `--m-r` values map exactly onto the pack `radius` scalar.** The kit's `--r-xl` is 12px (`ui/kit/src/tokens.css:194`) and
   `themePack.ts:96,206` scales every kit radius by `radius`. Shapes 1.5 → 18px = `--m-r` 18; Spine 0.5 → 6px; Pearl 1.35 →
   16.2px (mock 16); Dial 0.85 → 10.2px (mock 10). [V arithmetic, I that `--r-xl` is the intended counterpart]
4. **Pack own-tokens are colour only.** `themePack.ts:93-94,112` accepts `x-*` values only as hex (`#rgb`, `#rrggbb`, `#rrggbbaa`).
   Dial's lengths (`--c --s --r1 --r2`), Pearl's gradients and shadows, and Shapes' mask image cannot be expressed as own tokens
   today. `ui/mock/TOKEN-MAP.md:98` proposes five value types (colour, length, duration, shadow, image); the code has one. [V]
5. **Core defaults used silently.** Dial never sets `--m-find`, `--m-on-find`, `--m-font`, `--m-mono`; Pearl and Spine set find
   but not font. Shapes sets find only in light (dark inherits). Nobody overrides `--m-font`, `--m-mono`, `--m-spring`, `--m-ease`
   except Pearl (`--ease`, a local name, not `--m-ease`). So **all four share the core typeface (Google Sans / Google Sans Code)**. [V]

## 1. Shared substrate (applies to all four)

Core contract, `core/core.js:1-22`, `core.css:17-31`. [V]

- A design owns its markup and CSS and keeps no state. It reads `Mini.S` and asks for changes with `data-do` / `data-arg`.
- Core hooks a design must render: `[data-pane="0|1"]`, `[data-view]`, `[data-field]`, `[data-seam]`, `[data-do]`.
- Core writes on `<html>`: `data-theme`, `data-app`, `data-split`, `data-working`, `data-busy`, `--m-split`. On panes: `hidden`,
  `data-app`, `data-focus`, `data-busy`, `data-typed`, `data-loading`.
- Core JS owns: the seam drag (ratio clamped .28–.72, arrow keys ±.04; `core.js:410,728,734-742`), menus, the ⌘K palette, toast,
  shortcuts (Alt+1..6, "/", Enter), theme toggle (`localStorage mini.core.theme`), `data-tip` tooltips.
- 20 core `--m-*` names: bg, ink, ink2, ink3, fill, line, accent, on-accent, pop, pop-shadow, find, on-find, font, mono, r, ease,
  spring, top, bottom, split (`core.css:17-31`). Light/dark defaults are listed in section 2 as the "core" column.
- Load order: design CSS loads after the core's dark block, so a design that sets a var in `:root` must also set it in
  `[data-theme="dark"]` (`core.css:6-7`). All four do. [V]
- Icons: core 24px grid, stroke 1.7, round caps, 29 names (`core.js:44-75`). Shapes replaces the six **app** glyphs with its own
  shapes; the others use core icons. [V]
- Reduced motion: core zeroes all animation/transition durations (`core.css:180-182`); Spine (`spine.css:177-180`) and Dial
  (`dial.css:156-161`) add their own; Shapes and Pearl rely on the core. [V for Spine/Dial lines; I for Shapes/Pearl, from not
  having found one]

## 2. Per-theme findings

### 2.1 Shapes

**1. Character.** Confident, toy-like: an ultramarine wall carries the sidebar and the app switcher is six geometric shapes; the
content sits on an off-white "paper" with a 28px radius. Butter and coral are accents for newness and activity. **Light and dark both**
(`shapes.css:6-23`); the concepts draft is light only (§3).

**2. `--m-*` values and own properties** (`shapes.css:6-23`) [V]

| Token | Light | Dark | Core default (L/D) |
|---|---|---|---|
| `--m-bg` | #fbfaf5 | #0c0d1f | #fff / #121216 |
| `--m-ink` | #12133a | #eeeeff | #16171d / #f1f1f4 |
| `--m-ink2` | #4b4d78 | #a9abd6 | #5c5e6b / #a6a8b4 |
| `--m-ink3` | #6f7196 | #8083b2 | #73758a / #8c8e9c |
| `--m-fill` | #ecedfb | #191b3b | #f1f1f4 / #1e1f26 |
| `--m-line` | rgba(18,19,58,.12) | rgba(238,238,255,.12) | rgba(20,22,40,.1) / rgba(255,255,255,.11) |
| `--m-accent` | #2a33c9 | #8d95ff | #2a33c9 / #8d95ff |
| `--m-on-accent` | #fff | #0c0d1f | #fff / #0c0d1f |
| `--m-pop` | #fff | #1a1c40 | #fff / #1f2028 |
| `--m-pop-shadow` | 0 0 0 1px rgba(18,19,58,.08), 0 20px 56px rgba(18,19,58,.22) | 0 0 0 1px rgba(238,238,255,.1), 0 20px 56px rgba(0,0,0,.6) | core |
| `--m-find` / `--m-on-find` | #ffd84d / #12133a | inherits | #ffd84d / #16171d |
| `--m-r` | 18px | 18px | 12px |
| `--m-top` / `--m-bottom` | 28px / 72px | same | 40px / 96px |
| `--m-font` `--m-mono` `--m-ease` `--m-spring` | not set | not set | core |
| **own** `--ultra` | #2a33c9 | #1c2286 | – |
| **own** `--coral` `--butter` `--navy` | #ff6a48 #ffd84d #12133a | same (not re-checked per mode) | – |
| **own** `--me` | #2a33c9 | #3640d8 | – |
| **own** `--clover` | data-URI SVG mask | same | – |
| **own** `--edge` (on `.stage .sh`, dark) | – | `color-mix(in srgb, var(--c) 45%, #fff)` | – |
| **own** `--c` (per site/app) | per-site colour | | – |

**3. Beyond tokens** [V unless noted]
- *Shape language:* six SVG shapes on a 24 viewBox, stroke 1.8, spring transform .45s (`shapes.js:14-24`): circle, clover, squircle,
  arch, pill, diamond. Apps: browser→circle, agent→clover, notes→squircle, files→arch, terminal→pill, editor→diamond. Sites:
  repo/so→diamond, mdn/essay→squircle, map/ax→arch, yt→pill, hn→circle.
- *Radii:* paper 28px; sidebar rows pill (999); well pill (44px high); send 40px circle; busy-stop 13px-radius square; start-page
  site tiles 60px shapes.
- *Colour as structure:* body background is `--ultra` (`shapes.css:27`); the sidebar has no panel, it is the wall, text white.
- *Shadows:* pop shadow above; paper has none in the gallery (the draft has `0 20px 50px -20px rgba(8,10,60,.6)`).
- *Type:* h1 44px, -.03em. Body is core (15px/1.55). 
- *Gradients, blur/material:* none in the gallery; the draft's corner glow `radial-gradient(90% 70% at 0 0,#3E49E6,transparent 62%)` was dropped (§3).
- *Density:* roomy. Switcher buttons 38px, rows 40px, top bar 64px, agent well 56px high.
- *Motion:* app buttons opacity .5→1, hover rotate 14° + scale 1.08; agent shape spins 2.4s coral when `[data-working]`; status pill
  has a spinning coral clover; doing-step mark is a coral clover mask (core `m-spin .9s`).
- *Icons:* only the six app shapes are custom; every other icon is core.
- *Narrow:* ≤860px the sidebar folds to a 64px rail (`shapes.css:200-216`); close-tab is hidden under 861px (`GAPS.md:47`; "left as designed",
  `GAPS.md:91`).

**4. Chrome structure** (vs the core default)

| Region | Shapes | Class |
|---|---|---|
| Sidebar | 272px grid column on the wall (`shapes.css:29`). Top: 6-column `.apps` row of shape buttons. Middle: context lists (Tabs+Bookmarks for browser, Chats for agent, `M.list(app)` otherwise). Footer: butter 32px avatar + profile + ⌘K "key" pill | **Restructured** (the core has no sidebar at all; the shell's default sidebar has a vertical app list) [I on the shell comparison] |
| Top bar | none global; per pane, 64px high, grid `ttl well tools`; browser `nav well tools` (well ≤560px); agent `ttl tools / view / well` with the well at the bottom (56px, max 720, `--m-bottom` 24px) | **Restructured** (field placement differs by app) |
| Tab strip | none; tabs are sidebar rows | **Restructured** |
| Pane frame | `.stage` "paper": margin 10 10 10 0, radius 28, bg `--m-bg`. Split = grid `calc(var(--m-split)*100%) 1px 1fr`. Seam has a 5×44px accent pill on hover | **Restyled** |
| Window | wall + paper | **Restyled** |
| Toast | offset to paper centre (`shapes.css:197`) | restyled |

JS needed: none beyond the core. It builds once, then `put()` diffs HTML so animations do not restart. [V]

**5. Patterns the core lacks.** Shape-as-icon app switcher with open/current states; context-sensitive sidebar lists; `.apps` row at the top
of a sidebar; paper-on-wall two-layer window; coloured site tiles (`--c`); status pill with a spinning mark.

### 2.2 Spine

**1. Character.** Typographic and hairline: a 56px ruler of tick marks down the left edge that magnifies like a macOS dock under the pointer
and opens to a 300px list over the page. Large, light, tight headings; one electric-blue accent. **Light and dark both** (`spine.css:6-23`);
the draft is light only.

**2. Tokens** (`spine.css:6-23`) [V]

| Token | Light | Dark | Core default |
|---|---|---|---|
| `--m-bg` | #fff | #0b0b0c | #fff / #121216 |
| `--m-ink` | #0c0c0d | #f2f2f3 | |
| `--m-ink2` | #55555c | #b0b0b8 | |
| `--m-ink3` | #6e6e76 | #8f8f98 | |
| `--m-fill` | #f3f3f5 | #18181b | |
| `--m-line` | #e4e4e8 (opaque) | #26262b (opaque) | rgba, translucent |
| `--m-accent` | #1c2cff | #8b95ff | |
| `--m-on-accent` | #fff | #0b0b0c | |
| `--m-pop` | #fff | #151517 | |
| `--m-pop-shadow` | 0 0 0 1px rgba(12,12,13,.1), 0 18px 50px rgba(12,12,13,.16) | 0 0 0 1px rgba(255,255,255,.1), 0 18px 50px rgba(0,0,0,.6) | |
| `--m-find` / `--m-on-find` | #ffe24d / #0c0c0d (both modes) | | #ffd84d |
| `--m-r` | 6px | 6px | 12px |
| `--m-top` / `--m-bottom` | 32px / 80px | | 40 / 96 |
| not set | `--m-font --m-mono --m-ease --m-spring` | | |
| own `--pale` | #c8c8cd | #55555e | placeholder / ghost text |
| own `--spine` / `--spine-open` | 56px / 300px | | |
| own `--m` (per row, runtime) | 0..1 set by JS | | lens magnification |
| own `--w` (per row) | 16px open items, 9px bookmarks/apps | | mark length |

**3. Beyond tokens** [V]
- *Type:* h1 `clamp(40px,9cqi,96px)` / 400 / -.05em / lh 1 (large, light, tight). Word list 21px/500. Pane title breadcrumb 14px/600.
  Rows: font `13px + 4px×--m`, weight `400 + 200×--m` (variable-weight lens). Section labels reveal on hover.
- *Radii:* 6px; `.m-me` radius 0; chips are flat text.
- *Borders:* hairlines everywhere. The address "line" is a bottom border only (`border-bottom: 1px`, max-width 620 on browser); focus
  = accent border + 1px accent shadow. Seam is a 1px line with a 2px accent overlay on hover. Own messages: 2px accent left rule, no bubble.
- *Shadows:* spine open `1px 0 var(--m-line), 40px 0 80px -40px rgba(0,0,0,.2)`; pop shadow as above.
- *Gradients/blur:* none.
- *Density:* compact; rows 28px; top line 56px; agent line 52px, `width min(100%-48px,680px)`.
- *Marks:* each list item is a 2px bar. States: current = 3px accent bar + accent label + weight 600; new/open = ink bar; working = accent
  bar blinking `sp-blink 1.1s steps(1)`. Bar grows 12px×`--m`.
- *Motion:* spine width .28s `var(--m-ease)`; blink; caret is a 7×15px blinking block in the status button; doing-step mark blinks.
- *Iconography:* core icons; the send is an arrow, busy-stop a square, both accent. Dot beside the page title takes the site colour (`--c`).
- *Narrow:* ≤720px split stacks vertically; the seam cannot be moved at ≤720px (`GAPS.md:51`). Collapsed ruler labels are invisible but
  still clickable; hover can stick on touch (`GAPS.md:48`).

**4. Chrome structure**

| Region | Spine | Class |
|---|---|---|
| Sidebar | `.spine`, absolute, full height, z 5, 56px → 300px on `:hover` or `:has(:focus-visible)`; **overlays** `.stage` (inset-left `--spine`, no reflow). Sections: Tabs (+), Chats (+), the app's list, Bookmarks (browser only), Apps at the base with the footer (avatar ring, "Search ⌘K") | **Restructured** (overlay rail, not a column) |
| Top bar | per pane, 56px, grid `ttl line tools`; title is a breadcrumb "App / title" | **Restructured** |
| Tab strip | none; tabs are marks in the spine | **Restructured** |
| Pane frame | no frame; hairline seam | **Restyled** (flatter than core) |
| Window | edge-to-edge | **Restyled** |
| Toast | offset by the spine width (`spine.css:175`), radius 6 | restyled |

JS needed: the pointer **lens**, `spine.js:66-88`: `pointermove` sets `--m = max(0, 1-(d/64)²)` per row, rAF-throttled; `pointerleave`;
`focusin/out` for keyboard. A plain `:hover` expansion needs no JS; the magnification does. [V]

**5. Patterns the core lacks.** Hover-expand overlay rail; magnifying mark list (continuous per-item 0..1 parameter); per-item "mark
bar" as the item's only glyph; hairline-only text input ("line"); headline-sized empty-state type; marks that blink for working.

### 2.3 Pearl

**1. Character.** A grey, glassy instrument: no sidebar, no top bar, one floating glass "island" at the bottom holding an orb, nav, the single
address/message field and tools, with a shelf of lists that unfolds out of it. The orb lights up as a pearl only while the agent works.
**Light and dark both** (`pearl.css:6-31`); the draft is dark only.

**2. Tokens** (`pearl.css:6-31`) [V]

| Token | Light | Dark |
|---|---|---|
| `--m-bg` | #eceef2 | #0b0c0e |
| `--m-ink` | #16171a | #f1f2f4 |
| `--m-ink2` | #4b4e56 | #b9bcc4 |
| `--m-ink3` | #646871 | #8e929b |
| `--m-fill` | rgba(22,23,26,.06) | rgba(255,255,255,.08) |
| `--m-line` | rgba(22,23,26,.11) | rgba(255,255,255,.12) |
| `--m-accent` | #16171a (monochrome) | #f1f2f4 |
| `--m-on-accent` | #fff | #0b0c0e |
| `--m-pop` | #fff | #1b1c20 |
| `--m-pop-shadow` | 0 0 0 1px rgba(22,23,26,.08), 0 18px 50px rgba(22,23,26,.18) | 0 0 0 1px rgba(255,255,255,.1), 0 18px 50px rgba(0,0,0,.7) |
| `--m-find` / `--m-on-find` | #ffe24d / #16171a | |
| `--m-r` | 16px | 16px |
| `--m-top` / `--m-bottom` | 56px / 128px (172px ≤600px) | |
| own `--glass` | rgba(255,255,255,.66) | rgba(34,35,40,.62) |
| own `--glass-edge` | inset 0 0 0 1px rgba(255,255,255,.7), 0 0 0 1px rgba(22,23,26,.07), 0 18px 50px -12px rgba(22,23,26,.3) | inset 0 1px 0 rgba(255,255,255,.13), 0 0 0 1px rgba(255,255,255,.08), 0 24px 60px -14px rgba(0,0,0,.85) |
| own `--back` | radial-gradient(120% 80% at 50% 0, #fbfbfc 0, #e4e6eb 70%) | radial-gradient(120% 70% at 50% 0, #22242a 0, #0b0c0e 62%) |
| own `--bead`, `--orb` | radial gradients | |
| own `--ease` | cubic-bezier(.3,1.3,.5,1) (local name; `--m-ease` untouched) | |
| own `--pl-a` | `@property` `<angle>` for conic rotation | |
| own `--pearl` | conic-gradient(#7cc4ff, #c5a8ff, #ffb3d6, #ffd9a0, #9dcfd6, #7cc4ff) | |

**3. Beyond tokens** [V]
- *Material:* glass island, `backdrop-filter: blur(22px) saturate(1.7)`; rim and glow are `::before/::after` conic-gradient masks, lit only
  on `html[data-busy]` or `:has([data-loading])` (glow opacity .55, blur 9px, 4s `pl-turn`). The page background is a radial
  gradient (`--back`).
- *Radii:* island 28px; well 22px; shelf pills 32px high; orb 28px circle (big orb 56px on the hello screen); go button 32px circle.
- *Type:* h1 `clamp(34px,7cqi,68px)` / 500 / -.04em. Start sites are 60px grey beads with a letter (no site colour).
- *Density:* island `width min(100%-24px,760px)`, bottom 16px; bar grid `orb nav well tools` 44px; shelf rows 44px, grid
  `84px | 1fr | 32px` (64px ≤600px) with a fade-masked horizontal pill list.
- *Focus:* inset 1.5px ink ring on the well.
- *Pane state:* unfocused pane view opacity .72; panes carry only a floating `.tag` (28px glass chip; hidden when unsplit on browser).
- *Motion:* shelf open `grid-template-rows 0fr→1fr`, .4s `var(--ease)`; orb turns coloured (conic, 3s) only on `[data-working]`; the
  doing-step mark is a pearl ring (spin 1.2s).
- *Iconography:* core icons; beads (grey radial discs) for sites and orb.
- *Toast:* bottom 100px (132px ≤600px). Narrow ≤600px: bar re-grids to two rows, split stacks.
- Known faults: the address field has no accessible name (`GAPS.md:49`).

**4. Chrome structure**

| Region | Pearl | Class |
|---|---|---|
| Sidebar | none; its job is the shelf in the island. Footer = avatar bead + "Search ⌘K" | **Restructured** (removed) |
| Top bar | none; floating `.tag` per pane | **Restructured** |
| Tab strip | pill list in the shelf (open = inset ring, current = ink fill, status dot = spinning pearl when working) | **Restructured** |
| Pane frame | `.stage` absolute inset 0, no frame | **Restyled** |
| Field | one shared `[data-field]` **outside** any pane, in the island's `.well`; core routes it to the focused app (`core.js` rule, summary §2) | **Restructured** |
| Window | gradient backdrop + island | **Restyled** |

JS needed (`pearl.js`): shelf open/close state. It opens by orb click, by hover (`@media hover:hover`, .12s delay), or `data-open`; it
closes on press, Escape or outside `pointerdown`; `data-shut` holds it closed until `pointerleave`. [V from the summary read; line numbers not re-verified]

**5. Patterns the core lacks.** Floating bottom island holding nav + field + switcher; single shared field for two panes; shelf that
unfolds inside the island; state-driven orb (rest = grey, working = conic colour); glass material with conic rim/glow; `@property` angle animation.

### 2.4 Dial

**1. Character.** An instrument: the six apps sit on a quarter-circle fan that springs out of a hub in the bottom-left corner, with a tick
ring that counts open tabs and chats. Warm orange needle on neutral paper, monospaced caps for labels. **Light and dark both** (`dial.css:7-20`).

**2. Tokens** (`dial.css:7-20`) [V]

| Token | Light | Dark |
|---|---|---|
| `--m-bg` | #f4f4f2 | #131314 |
| `--m-ink` | #1b1c1e | #ececea |
| `--m-ink2` | #54565b | #a5a6aa |
| `--m-ink3` | #6c6e74 | #8c8d92 |
| `--m-fill` | #e9e9e6 | #212123 |
| `--m-line` | rgba(20,20,24,.13) | rgba(255,255,255,.14) |
| `--m-accent` | #c2410c | #ff8a4c |
| `--m-on-accent` | #fff | #1a0d05 |
| `--m-pop` | #fcfcfb | #1c1c1e |
| `--m-pop-shadow` | 0 0 0 1px rgba(20,20,24,.1), 0 12px 34px rgba(20,20,24,.16) | 0 0 0 1px rgba(255,255,255,.1), 0 12px 34px rgba(0,0,0,.55) |
| `--m-r` | 10px | 10px |
| `--m-top` / `--m-bottom` | 28px / 120px | |
| not set | `--m-find --m-on-find --m-font --m-mono --m-ease --m-spring` | (core defaults) |
| own `--c` | 50px (dial origin offset from left/bottom) | |
| own `--s` | 36px item size | 32px ≤560px |
| own `--r1` / `--r2` | 148px / 212px | 128px / 184px ≤560px |
| own per-item `--a` `--i` `--r` | angle, stagger index, radius (0 when closed) | runtime |

**3. Beyond tokens** [V]
- *Type:* `font-variant-numeric: tabular-nums` on html/body; body is `position: fixed`. h1 weight 400 / -.01em. `.m-date` mono caps 12px. Model
  chip mono 12px/500. Card headings 11px mono caps with a tick-rule `repeating-linear-gradient`.
- *Radii:* well 17px (34px high); card 18px; hub 46px circle; start-page "knobs" 52px circles (double inset ring, accent ring on hover).
- *Geometry:* items positioned polar: `rotate(-a) translate(r) rotate(a)`. Inner arc `--r1` holds the 6 apps at 3°–87°. Outer arc `--r2` holds
  New tab (+), New chat (+), Search everything, Profile at 8°–82° (`--i` offset +6). Stagger delay `i×28ms`. Two guide circles
  (`clip-path: inset(0 0 50% 50%)`, solid and dotted). Open apps carry a 6px ink dot.
- *Tick ring:* 68px SVG around the hub; one tick per open tab (len 5) or chat (len 4), max 36 (`GAPS.md:45` notes it stops at 36); current in
  accent; `rotate(k·360/n)`; turns 14s linear when `[data-working]`.
- *Card:* 300px, radius 18, pop bg; Tabs / Chats / Bookmarks as plain rows; opens beside the arcs, above them ≤560px.
- *Hello gauge:* 104px, `repeating-conic-gradient` ticks masked to a ring, a 36px accent needle at rotate 38°, turning 4s when working.
- *Density:* line 8px 10px padding; well flex `1 1 240px`, max 680; the well wraps to its own row at ≤520px container; model hides ≤400px.
- *Motion:* pulse 1.2s; fan springs; ring turns; reduced-motion rule `dial.css:156-161`.
- *Iconography:* core icons only.
- Faults: open fan sits over page text with no scrim; no arrow-key movement in the fan (`GAPS.md:45-46`). Address field has no accessible name (`GAPS.md:49`).

**4. Chrome structure**

| Region | Dial | Class |
|---|---|---|
| Sidebar | none. `.dial` is `position: fixed` at left/bottom `--c`, 0×0 origin; `.hub` 46px; `.fan` arcs; `.card` for lists | **Restructured** |
| Top bar | per pane, slim "line" (8px 10px, flex-wrap): side button (only when split; accent ring when focused), nav, well, tools. A 2px accent bar tops the focused pane's line when split | **Restyled + small restructure** |
| Tab strip | none; tick ring + card list | **Restructured** |
| Pane frame | none; split indicated by the focused-pane accent bar | **Restyled** |
| Window | flat, edge-to-edge | **Restyled** |

JS needed (`dial.js`): `dial.set(open)` toggles `data-open`, `inert` on the fan and card, and aria. Closes on any `[data-do]` click (except
`close-tab`, which keeps it open), Escape, or outside `pointerdown`. The tick ring is generated as SVG in JS. [V]

**5. Patterns the core lacks.** Radial/polar placement of controls from CSS variables; hub that opens a fan; tick ring as a tab/chat counter;
analogue gauge empty state; knob buttons; two-arc layout with stagger; floating card list.

## 3. Where `concepts.html` differs from the gallery in ways that matter

`concepts.html` (462 lines) is a static three-concept board (`#pick` 1 Shapes / 2 Spine / 3 Pearl, `#view` Browser/Agent, `?c=1|2|3`, storage
key `mini-concept`). Dial is not in it. Its only behaviour is the Spine lens `wireSpine` (`concepts.html:432-438`). It has **no dark mentions
at all**: Shapes and Spine are light-only and Pearl is dark-only. All three draw traffic-light dots (`.lights`) and use their own 14-icon set
`I` and a 40-viewBox shape set `SH`. [V]

| Theme | Draft | Gallery | Why it matters |
|---|---|---|---|
| Shapes | Palette ultra #2932C4, mist #C3C8FB, butter #FFD957, coral #FF6B4E, paper #FCFBF7, ink #11133A, soft #EDEEFB (`concepts.html:37-123`) | ultra #2a33c9, coral #ff6a48, butter #ffd84d, navy #12133a, bg #fbfaf5 | Values drifted; the gallery is the one that ships as `theme.json` |
| Shapes | Wall has a corner glow `radial-gradient(90% 70% at 0 0,#3E49E6,transparent 62%)` | flat ultramarine | A gradient wall is not needed by the gallery |
| Shapes | Sidebar 268px with a "Personal" **space switcher** (`.c1-space`) | 272px, none | A workspace switcher is an unbuilt pattern; dropped |
| Shapes | **Current item = butter fill** | current = white row + white shape; butter reserved for "new" | Colour semantics of "current" changed; a theme needs a `current` colour separate from `accent` |
| Shapes | One 52px top bar on the wall outside the paper (translucent address pill, "Agent is working") | per-pane 64px bars inside the paper | Global top bar vs per-pane bar: different chrome ownership |
| Shapes | Start: 66px search box, 46px butter send, 68px site shapes; agent composer 64px pill; user bubble ultra radius 26 26 6 26; no split | 44px pill well, 40px accent send, 60px shapes, core `.m-me`, split supported | Drafts have no split view |
| Spine | Rail 64→340px, top at 52px under a 52px top "line" with breadcrumb + Agent status + kbd | 56→300px, full height, per-pane line | Rail dimension changes |
| Spine | Rows magnify in **height** (`13px + 17px×--m`, font `11.5px + 8px×--m`) | fixed 28px rows; font `13px + 4px×--m`, weight `400 + 200×--m` | The lens drives size in the draft, weight in the gallery: the per-row parameter is the same, the property differs |
| Spine | Gaussian `Math.exp(-(d*d)/4200)` on `mousemove` | quadratic `1-(d/64)²`, pointer + focus | Gallery adds keyboard focus |
| Spine | `h4` section labels reveal on hover (height 0→22px), no "+" | "+" on Tabs and Chats | |
| Spine | **The headline is the input**: `.ask` `clamp(64px,9vw,128px)` pale, with a caret, plus bottom `.say` field over a 92px gradient fade | input is a top hairline line; h1 `clamp(40px,9cqi,96px)` | Draft merges title and field; gallery separates them |
| Spine | Numbered `ol` plan with hairlines; own messages 3px blue left rule at 21px | core plan; 2px rule | |
| Pearl | Dark only; `#0B0C0E` surround, an 8px-padded "card" window radius 20, radial bg `#212328→#17181B`, noise overlay (`mix-blend overlay`), centred 44px window title | light + dark; full-bleed `--back` gradient; no window card | Window chrome and grain dropped |
| Pearl | Island 680 wide, bar 62px, radius 31, `rgba(44,45,51,.74)`, blur(26px) saturate(1.7), bottom 30px | 760 wide, bar 44px, radius 28, `--glass`, blur(22px) saturate(1.7), bottom 16px | Different dimensions |
| Pearl | Bar order: decorative **grip** (`cursor: grab`, title "Drag to move", no JS) + 44px squircle **app keys** (Browser, Agent, All apps; pressed = lit rim) + dashed separator + inset dark well + **always-coloured 40px conic orb at the right** (glow `0 0 24px rgba(170,170,255,.5)`, 6s turn) | orb at **left**, grey at rest and coloured only when working; no grip; no app keys (apps are in the shelf) | Orb semantics changed: decoration → state indicator. A drag grip implies a movable island; the gallery has none |
| Pearl | Shelf = **thumbnail "mini" cards** (104px tall, flex row, `bottom: 100%`) above the island on `:hover`/`:focus-within`, opacity + translateY(12px) scale(.97), .22s/.35s | grey pill rows **inside** the island, `grid-template-rows` .4s | Cards-with-thumbnails vs pills: the gallery has no thumbnail concept |
| Pearl | h1 gradient text 46px/500; site buttons 60px dark circles with brand-colour glyphs | h1 solid, 34–68px; grey beads, no brand colour | |

**Reading:** the drafts are an earlier iteration [I]. The gallery adds dual light/dark, split panes, context-sensitive lists and core
integration, and drops window chrome, the space switcher, thumbnails and the decorative grip. Spec work should follow the gallery.

## 4. Matrix: theme × variation group

| Group | Shapes | Spine | Pearl | Dial |
|---|---|---|---|---|
| Colour | chromatic wall (ultramarine) + off-white paper; butter/coral secondary; accent = wall blue | near-white/black, electric-blue accent, hairline neutrals | grey scale, **monochrome accent** (= ink), pearl conic as the only colour | warm neutral, orange accent |
| Modes | light + dark | light + dark | light + dark | light + dark |
| Type | core face; h1 44px/-.03em | core face; h1 40–96px/400/-.05em; variable weight lens | core face; h1 34–68px/500/-.04em | core face; tabular nums, mono caps labels |
| Shape (radius) | 18 (paper 28; pill + circle controls) | 6 (0 on bubbles) | 16 (island 28, well 22) | 10 (card 18, well 17, hub/knobs circles) |
| Material | solid | solid | **glass** (blur 22 + saturate 1.7, conic rim) | solid |
| Density | roomy (rows 40, bars 64) | compact (rows 28, bars 56) | medium (bar 44, rows 44) | slim (line 8px pad, well 34) |
| Chrome structure | wall sidebar + paper, per-pane bars | overlay hover-rail, per-pane line | no sidebar/top bar; bottom island + shelf | no sidebar; corner fan + card, slim per-pane line |
| Iconography | custom shape set for apps + core | core; mark-bars as glyphs | core; beads | core; ticks, knobs, gauge |
| Motion | spring rotate/scale (.45s), spin 2.4s | width .28s, lens, steps(1) blink | shelf .4s, conic turn 3–4s, glow | fan stagger 28ms, ring 14s, needle 4s, pulse 1.2s |
| Own scripted piece | none | pointer lens | shelf open/close | fan open/close + ring |

## 5. Closest existing kit/pack equivalent for each requirement

Kit names from `ui/kit/src/tokens.css` (cited lines). Pack fields from `themePack.ts`. `ui/mock/TOKEN-MAP.md:1-70` already maps the 20
`--m-*` names; I re-checked the ones below against the code. [V]

| Requirement | Closest existing | Notes |
|---|---|---|
| `--m-bg` | `--ground` (`tokens.css:24`); pack `ground` (required) | The kit has 6 surfaces (`desk side field ground raised raised2 wash`); a pack derives 5 of them by mix (`themePack.ts:122-126`) |
| `--m-pop` | `--raised` / `--pop` (`tokens.css:34`); pack `raised` | |
| `--m-ink` | `--ink` (`tokens.css:25`); pack `ink` | |
| `--m-ink2` | `--muted` (pack `muted`) | **Name trap:** kit `--ink2` is the dark one (`tokens.css:25`); the pack derives `ink2` from ink/ground at 8% (`themePack.ts:127`) so a theme's own `--m-ink2` value is not settable |
| `--m-ink3` | `--faint` (pack `faint`) | |
| `--m-fill` | `--fill` (`tokens.css:28`) | **Not settable in a pack**: not in `REQUIRED`/`OPTIONAL` (`themePack.ts:89-90`) |
| `--m-line` | `--hair` (`tokens.css:26`) | Not settable; the kit hair is translucent. Spine's opaque line has no kit equivalent |
| `--m-accent` / `on-accent` | `--sys-accent` (`tokens.css:345`) + `--on-accent`; pack `accent` + `on-accent`, paired | Applies only while the person has no own accent (`:not([data-accent])`, `themePack.ts:247`) |
| `--m-pop-shadow` | `--pop-shadow` (`tokens.css:35`) | Not settable |
| `--m-find` / `on-find` | `--mark` (`tokens.css:63`) is a magenta annotation colour, a different role | no equivalent for the find highlight |
| `--m-font` / `--m-mono` | `--sans`, `--mono` (`tokens.css:175,178`), `--font-display` (177) | No pack field; all four use the default anyway |
| `--m-r` | `--r-xs…--r-2xl` (4–14px, `tokens.css:194`); pack `radius` scalar 0–1.5 (`themePack.ts:81`) | Scalar covers all four. Does not cover per-component radii (paper 28, island 28, pills 999, circles) |
| `--m-ease` | `--ease` (`tokens.css:251`) | Not settable |
| `--m-spring` | `--ease-pop` (`tokens.css:251`) is close (.3,1.2,.5,1) vs core (.34,1.56,.64,1) | not the same curve; not settable |
| `--m-top` / `--m-bottom` / `--m-split` | none (layout) | `layout.field` moves the field (`themePack.ts:51`), but not the spacing |
| Durations (.28s, .4s, .45s, 1.1s…) | `--dur-fast…--dur-exit` 70–170ms (`tokens.css:250`) | The mock's durations are longer and literal; reduced motion drops kit durations to 90ms (`TOKEN-MAP.md:76`) |
| Text size scale | `--fs-*` ×`--text-scale` (`tokens.css:186-189`) | Mock sizes (44px h1, 96px h1) exceed `--fs-head` 20px: **no display scale** |
| Tracking | `--tracking-tight` -.022em etc. (`tokens.css:191`) | Spine/Pearl h1 -.05/-.04em exceed it |
| Row/hit sizes | `--row` 28, `--hit` 28, `--hit-sm` 24, `--icon-hit` 26 (`tokens.css:195,199`) | Shapes rows 40, Pearl 44 exceed it; touch grows them (`TOKEN-MAP.md:72`) |
| Material (glass) | `--mat-thin/regular/chrome` + `-filter`, `--mat-rim`, `--blur` (`tokens.css:42-44,196`); `--ns-glass*` (68-69); pack `material: solid\|any` | Pearl's `--glass` ≈ `--mat-thin` (rgba .8 vs .66). Pearl pack says `material: "solid"` yet the mock is glass: [I] the shipped pack gives up the glass |
| Gradient background (`--back`) | none | |
| Conic rim, orb, pearl | none | `--ns-stage-glow` (75) is a radial gradient glow, a different job |
| Own colour tokens | pack `x-*` hex (`themePack.ts:83,112`), max 24 | Covers Shapes' `--coral --butter --ultra --me`, Spine's `--pale`, Pearl's solid colours |
| Own lengths / shadows / images / angles | none | Dial `--c --s --r1 --r2`; Pearl `--glass-edge`, `--pearl`, `--pl-a`; Shapes `--clover`, `--edge` |
| Switcher placement | `layout.switcher`: `side dock island strip fan` (`themePack.ts:44`) | Pearl = `island`, Dial = `fan`; Shapes = `side` (default); Spine = rail + `working:mark` |
| Sidebar | `layout.sidebar`: `full rail hidden` (`:37`) | Shapes `full`, others `rail` |
| Field placement | `layout.field`: `top bottom island` (`:51`) | Pearl `island` |
| Lists | `layout.lists`: `drawer card shelf` (`:69`) | Dial `card`, Pearl `shelf`; Spine's overlay hover-rail ≈ none of them |
| Working signal | `layout.working`: `pill dot banner mark` (`:58`) | Spine `mark`, Pearl `dot`; Shapes' spinning clover and Dial's ring: no equivalent |
| Narrow rule | `layout.narrow`: `drawer sheet strip` (`:72`) | none of the four sets it |
| Density | `layout.density`: `comfortable compact` (`:74`) | none sets it; Spine is compact in the mock |
| Tier 3 style | `style` in a closed dialect: parts `sidebar app item topbar pane pane-head palette palette-item`; state `current`; no `url()`, no hiding or moving (`THEME-FORMAT.md:130-137`) | Can restyle Shapes' pills, but can **not** express Spine's lens, Dial's polar geometry, or Pearl's island interior (position/size are blocked) |

Check on what each shipped pack drops (compare section 2 to the `theme.json` read): `--m-fill`, `--m-line`, `--m-pop-shadow`, find,
`top/bottom`, all own tokens, the glass material, per-component radii, shapes, tick ring, lens, orb. [V]

## 6. What the design system must provide for these four to be expressible as themes

Ordered roughly by how many of the four need it.

### 6.1 Tokens

1. **Display type scale** (h1 up to 96px, weight 400–500, tracking down to -.05em) distinct from `--fs-head` 20px. Needed by Spine, Pearl, Shapes, Dial (h1 sizes 34–96px).
2. **Radius roles beyond the scalar**: panel/paper (28), island (28), well (22/17/pill), control pill (999), circle. Today one scalar scales 4–14px only.
3. **Fill and line as settable theme tokens** (`--fill`, `--hair`), including an opaque-line option (Spine) and a pop shadow (`--pop-shadow`). All four set them in the mock and none can in a pack.
4. **Typed own tokens**: length, duration, shadow, angle, image/mask in addition to colour (Dial 4 lengths; Pearl glass-edge, pearl conic, angle; Shapes mask). `TOKEN-MAP.md:98` already proposes this.
5. **Accent semantics**: allow `accent` equal to `ink` (Pearl monochrome); add a separate **"current"** colour (Shapes draft butter vs white) and a **"working"** colour (Shapes coral, Dial/Spine/Pearl accent).
6. **Find highlight** (`find`, `on-find`).
7. **Glass material tokens a theme may set** with its own values (tint alpha, blur, saturate, rim), and a theme `material: glass` rather than `solid|any`.
8. **Backdrop gradient** (Pearl `--back`) and an optional wall colour distinct from `ground` (Shapes: the sidebar is the wall, the paper is the ground).
9. **Motion tokens**: a spring curve (`--ease-pop` is close, not equal) and a "slow" duration (.28–.45s, 1.1s+ loops) alongside `--dur-*`; reduced-motion must still collapse them.
10. **Site/app colour** (`--c`) as a per-item token (Shapes tiles, Spine dot, Poster-style).
11. **Hit/row sizes per theme** (`--row`: 28 / 40 / 44) that keep the touch growth.

### 6.2 Chrome slots / variants

1. **Switcher variants:** `side-shapes row` (6-column grid of buttons at the top of the sidebar), `overlay-rail` (Spine; expands over the page without reflow), `island` (Pearl; have it), `fan` (Dial; have a straight column but not the arc), `hub + ring`.
2. **Radial placement** as a variant of `fan`: polar angle/radius from tokens (Dial `--r1 --r2`, angles, stagger). The shell's fan is a straight column (`THEME-FORMAT.md:178`).
3. **Sidebar as a wall** (Shapes: coloured column that the content "paper" sits on, with inverse text colours) and a **paper** pane-frame slot (margin + radius + background).
4. **Pane head variants:** `title + well + tools` (Shapes), `breadcrumb + hairline line + tools` (Spine), `none + floating tag` (Pearl), `slim line + side button + focus bar` (Dial). `pane-head` is a named part in tier 3 but its layout cannot be changed there.
5. **Field slots:** top / bottom / island (have it) plus a **single shared field outside the pane** routed to the focused pane (Pearl) and a **hairline** field style (Spine).
6. **Lists variants:** `shelf` inside the island (have), `card` (have), plus Spine's overlay list; **thumbnail cards** only in the draft, not needed.
7. **Working signal variants:** `mark` (have), `dot` (have), plus **orb/hub state** (Pearl orb lights; Dial ring turns) and a **status pill with spinner** (Shapes).
8. **Seam variants:** hairline + accent overlay (Spine), pill handle (Shapes), none (Pearl, Dial: focus bar).
9. **Empty-state (start/hello) variants:** headline scale, site tiles as shapes / beads / knobs, hello mark as clover / orb / gauge.
10. **Narrow rules:** Shapes folds to a 64px rail; Spine/Dial stack the split at ≤720; Pearl re-grids the bar to two rows. Maps to `layout.narrow` (`drawer sheet strip`) only partially.
11. **Toast anchor** relative to the chrome (paper centre, spine offset, island height).

### 6.3 Component variants

- **Icon set slot:** an "app glyph" set replaceable per theme (Shapes' 6 shapes), with a `spring` hover transform; stroke weight/caps (core 1.7, round; Shapes 1.8) as a token.
- **Nav row/list item variants:** pill row (Shapes), mark-bar row (Spine), pill chip (Pearl), plain row with heading ticks (Dial card).
- **Buttons:** circular send/go; square stop; ink-filled go (Pearl); arrow-only send (Spine).
- **Well/input:** pill fill (Shapes, Dial 34px), hairline (Spine), glass well with inset focus ring (Pearl). Focus-ring variants (2px accent shadow / border + shadow / inset ink).
- **Message bubbles:** bubble with radius pair (core 20/20/6/20), ruled-left no bubble (Spine), glass (Pearl).
- **Chip variants:** pill with ring (core), flat underlined text (Spine), glass (Pearl).
- **Tooltip/menu/palette:** use `--m-pop`/`--pop-shadow`; radius from the scalar. No change in these four. [I]
- **Interactive scripted parts** a theme can select but not ship: hover-lens list (Spine), shelf (Pearl, built), fan (Dial, built as a column), tick ring.

### 6.4 Guards

Each of the four overlays a list on the page with no scrim (Dial) or keeps labels invisible but clickable (Spine). The design system should state
the accessibility rules a theme cannot bypass: accessible name on the field (`GAPS.md:49`), focus order independent of drawn order (`THEME-FORMAT.md:159`),
and the same hit size when touch grows.

## 7. Things I could not determine

- **Per-mode values of Shapes' `--coral --butter --navy`** beyond what is listed (read once, not re-checked per mode).
- **Whether Shapes/Pearl carry their own reduced-motion rule.** I did not find one; core's blanket rule would apply. Not confirmed by search.
- **Exact `pearl.js` and `dial.js` line numbers** for the behaviours summarised; I read them in an earlier pass and did not re-cite lines.
- **How the real shell currently draws each pack** (I read `theme.json` and `themePack.ts`, not `sidebar.css` or the apps); section 5's "closest existing" notes on layout come from the type definitions and `THEME-FORMAT.md`, not from running the app.
- **Whether the Pearl pack's `material: "solid"` is intentional** (it conflicts with the mock's glass) [I: it is a simplification, since `solid` keeps tokens opaque].
- **Whether any of the four pack files have a `style`**: none do (`theme.json` sizes 644–744 bytes), but I have not run the packs through `parseThemePack`.
- Remaining unread: `GAPS.md` sections A, C, D, E, `themes.js:60-188`, `tokens.css` beyond the lines cited.
