# Themes: Pencil, Night, Poster, Matte — what each asks of a shared design system

Sources are under `ui/mock/` unless a path says otherwise. **V** = verified by reading the cited file. **I** = inference.
Line cites are to the file as it stood on `main` (git status: only `packages/catalog.json` modified).

## 0. Two corrections to the brief (V)

- **Matte is not on the shared core.** `ui/mock/themes/themes.js:22-47` lists it as a standalone page (`ui/mock/matte/index.html`). Seven themes use `core/`; Tint and Matte do not. `GAPS.md:65` ("D. Tint and Matte are not on the shared core") says the same. So Matte sets **no `--m-*` tokens**. Section 2 gives its own tokens (`matte.css:6-35`) and maps them to the `--m-*` slots.
- Pencil, Night and Poster **do** use the core (`core/core.css`, `core/core.js`, `Mini.start`). Their `:root` blocks are mirrored in `[data-theme="dark"]`, because the core's dark block comes first (`core.css:13-40`).
- The kit token count disagrees: `TOKEN-MAP.md` says 174 (`GAPS.md:36` says 133); a script count of `tokens.css` found 203 unique custom-property names. I did not reconcile them.

Core token slots (`core/core.css:13-40`): `--m-bg --m-ink --m-ink2 --m-ink3 --m-fill --m-line --m-accent --m-on-accent --m-pop --m-pop-shadow --m-find --m-on-find --m-font --m-mono --m-r --m-ease --m-spring --m-top --m-bottom --m-split`. Core defaults: radius 12px, Google Sans, `--m-top:40px`, `--m-bottom:96px`.

---

## 1. Pencil

**Character.** Warm paper and black ink, with a red margin line. The list of everything open is written on the left "leaf", and one red pencil mark means "this, now" (`pencil.css:1-5`). Dark mode is a blackboard: chalk on charcoal, with a warm chalk red.
**Modes.** Both: light "paper" (`pencil.css:6-24`) and dark "blackboard" (`pencil.css:25-31`).

### 2. Tokens (`pencil.css:6-31`)

| Token | Light | Dark |
|---|---|---|
| `--m-bg` | `#f8f3e8` | `#252624` |
| `--m-ink` / `--m-ink2` / `--m-ink3` | `#1b1916` / `#58524a` / `#6e675d` | `#efebe0` / `#bab5a9` / `#9d988d` |
| `--m-fill` | `#eee6d4` | `#303230` |
| `--m-line` | `rgba(60,45,20,.16)` | `rgba(239,235,224,.17)` |
| `--m-accent` / `--m-on-accent` | `#c6302a` / `#fff` | `#ff8070` / `#2b1410` |
| `--m-pop` | `#fcf9f1` | `#2d2f2c` |
| `--m-pop-shadow` | `0 0 0 1px rgba(60,45,20,.14), 0 14px 40px rgba(60,40,10,.16)` | `0 0 0 1px rgba(239,235,224,.12), 0 14px 40px rgba(0,0,0,.5)` |
| `--m-find` / `--m-on-find` | `#f2d46a` / `#1b1916` | `#e6c75a` / `#1b1916` |
| `--m-r` | `4px` | same |
| `--m-top` / `--m-bottom` | `20px` / `40px` | same |
| `--m-font`, `--m-mono`, `--m-ease`, `--m-spring` | not set (core values) | same |

Own properties (`pencil.css:11-17`, `:30`):

| Property | Value |
|---|---|
| `--leaf` | `236px`, the list column width |
| `--row` | `32px`; `40px` under `(pointer: coarse)` (`:151`) |
| `--rule` | `rgba(27,25,22,.55)` light; `rgba(239,235,224,.5)` dark |
| `--wave`, `--scrawl`, `--tick`, `--circle` | inline SVG `url()` data URIs used as masks |

### 3. Beyond tokens

- **Type.** The core's font and sizes: 15px body, 34px start heading (`:105`), rows 14px, group heads 12.5px/600. No text-transform. No custom family. Straight type and straight lines; only the red marks are uneven (`:1-5`).
- **Radius.** Square: `--m-r:4px`, menus 6px / items 3px, toast 4px (`:140-142`). Rows, chips and the plan are `border-radius:0` (`:107`, `:114`, `:123`). Hand-drawn blobs for hover rings: `border-radius: 54% 46% 52% 48% / 48% 54% 46% 52%` (`:82`).
- **Borders.** Hairline rules replace boxes: `1px` bottom rules on `.key`, `.row`, `.rule`, `.word`; a `1.5px` ink top rule on the plan (`:119`); a `1.5px` accent vertical margin line (`.shell::after`, `:41`). The input is a ruled line, not a box (`.rule`, `:109`).
- **Shadows, gradients, blur.** None, except the popover shadow token. Focus is `box-shadow: inset 0 0 0 1.5px var(--m-accent)` on a blob outline (`:82`). The margin line is `color-mix(in srgb, var(--m-accent) 78%, transparent)`.
- **Material.** Solid. The existing pack says `"material":"solid"` (`ui/shell/src/themes/pencil/theme.json`).
- **Density.** Comfortable list: 32px rows (40 on touch), 48px key, 44px rule, 52px profile row (`:54-75`).
- **Iconography.** The core's stroke icons, with `.mk` at `stroke-width:1.3` and 14px (`:64`). Hand-drawn red marks are used as masks: wave underline (current), scrawl (working), tick (focused pane in split), circle (plan step in progress) (`:19-34`).
- **Motion.** `draw` is a `clip-path: inset(0 100% 0 0)` reveal over .35–.8s on `--m-ease`; `scrawl` is a 1.8s linear loop; hover colour 0.15s. `prefers-reduced-motion` removes all animation (`:165`).

### 4. Chrome structure (V, `pencil.css:41-60`, `pencil.html`, `pencil.js`)

| Part | Versus core | Kind |
|---|---|---|
| Sidebar | `.shell` is a grid `var(--leaf) | 1fr`; `.leaf` is a full-height left list on `--m-bg`, with no card and no fill, plus a margin line pseudo-element across the whole window | Restructured (the core has no list column) |
| Top bar | None as a bar. Each pane has `.head` (title, crumb, tools) with an ink title; the field sits under it as a ruled line `.bar` | Restructured |
| Tab strip | `.strip{display:none}` on desktop. On ≤720px it becomes a 44px column button that opens the leaf as a drawer (`:155-160`) | Hidden, then restructured |
| Pane frame | No frame; panes sit on paper. The split seam is `1px` `--m-line` and turns accent on hover (`:45-52`). Focused pane gets a drawn tick before the title | Restyled + a mark |
| Window | No chrome. Under 720px: the margin line goes to 44px and the leaf slides over (`translate`, 0.2s) | Restructured |

JS needed (`pencil.js`): a `put()` helper (`:19`) that rewrites the lists; the `MARKS` table and `mk()` (`:30-36`) that draw the list icons; drawer open/close with Escape, a click on the stage closing it, and a click on `[data-do]` closing it (`:65-68`). **I:** the red marks need only CSS plus `data-st` / `aria-current`; the JS is list rendering, which the real shell already owns.

### 5. Controls and patterns the core lacks

- The ruled-line field (`.rule`) in place of a boxed input.
- A hand-drawn red mark system that is not a colour: an underline for the current item, a scrawl for working, a tick for the focused pane and a circle around the current plan step, all as masks painted with the accent.
- A ticked plan list (`.m-plan` / `.m-step`) with a drawn tick and circle (`:115-124`).
- A blob focus ring that replaces the outline.
- A list-only sidebar with no rail, set into the page with a margin line.

---

## 2. Night

**Character.** Dark first, with one line of light. Everything you press is dim until you point at it; a single "lamp" shows what is current (`night.css:1-6`). Dawn is the light version, with the lamp as a darker stroke and no glow.
**Modes.** Both. The design's own face is dark; `:root` holds Dawn and `html[data-theme="dark"]` holds Night (`night.css:8-27`).

### Tokens (`night.css:8-27`)

| Token | Dawn (light) | Night (dark) |
|---|---|---|
| `--m-bg` | `#eaeff5` | `#07080c` |
| `--m-ink` / `--m-ink2` / `--m-ink3` | `#212b3d` / `#47546a` / `#5a6780` | `#e1e5ee` / `#a7aebf` / `#838b9e` |
| `--m-fill` / `--m-line` | `#dce4ee` / `#cdd6e2` (opaque) | `#12141b` / `#181b25` (opaque) |
| `--m-accent` / `--m-on-accent` | `#1d4ed8` / `#fff` | `#7cc8ff` / `#04101a` |
| `--m-pop` | `#f6f9fc` | `#0e1017` |
| `--m-pop-shadow` | `0 0 0 1px rgba(33,43,61,.07), 0 14px 34px rgba(33,43,61,.14)` | `0 0 0 1px rgba(124,200,255,.08), 0 18px 44px rgba(0,0,0,.65)` |
| `--m-top` / `--m-bottom` | `20px` / `28px` | inherited |
| `--m-find`, `--m-r`, fonts, easings | not set | not set |

Own properties:

| Property | Dawn | Night |
|---|---|---|
| `--dim` (resting colour of all chrome) | `#566278` | `#7a8399` |
| `--lamp` | `#1d4ed8` | `#7cc8ff` |
| `--lamp-hot` | `#5b86f5` | `#e0f4ff` |
| `--glow` | `0 0 0 transparent` | `0 0 6px 1px rgba(124,200,255,.6), 0 0 20px 3px rgba(124,200,255,.24)` |
| `--rail` / `--strip` | `44px` / `42px` (`:15`; `--strip` is `52px` on coarse pointers) | same |

`--lw` and `--lx` (lamp width and x) are written by JS (`night.js:122`).

### Beyond tokens

- **Type.** Core font. 12.5px tab titles, 14px field, 11.5px bookmark heads at `letter-spacing:.04em` (`:51-52`). A 11px/600 avatar. No heading overrides found.
- **Radius.** Controls 9px (`.rb`), popover rows 8px, avatar and working dot 50%, lamp 2px. Not driven by `--m-r`.
- **Borders.** Almost none. The only line is the seam, an inset `12px 0` stroke of `--m-line`, which turns `--dim` on hover (`:93-98`). The field has a 1px `--m-line` underline (`:120`).
- **Shadows and gradients.** `--glow` on the lamp, working dot and go button (dark only). Agent working: lamp `linear-gradient(90deg, lamp 30%, lamp-hot 50%, lamp 70%)` at 300% width (`:88`). `.halo` is a 64px `radial-gradient` of the lamp (`:139`).
- **Material.** Solid. The existing pack says `material:"solid"`, `radius:1`.
- **Density.** A 44px rail and 32px buttons; a 42px strip; 30px tabs (`:61-70`).
- **Iconography.** Core icons at `stroke-width:1.6`, 17px (`:34`). Open apps get a 3px dot (`.rb[data-open]::before`).
- **Motion.** `night-breathe` (opacity to .45) loops at 1.8s on the rail dot, 1.4s on a working tab (`:41`, `:68`, `:142`). The lamp uses `--m-spring` for transform (.5s) and `--m-ease` for width (.4s) (`:86`). The field underline is a `scaleX` over `--m-ease`. Reduced motion zeroes the transitions and animations (`:157`).

### Chrome structure (V, `night.css:30-60`, `night.js`)

| Part | Versus core | Kind |
|---|---|---|
| Sidebar | A 44px **rail** of 32px icon buttons: apps, a bookmarks popover button, palette at the bottom, avatar. No text list. Tips open to the right. The bookmarks popover is `.bm-list`, absolutely positioned (`:48-54`) | Restructured |
| Top bar | None as such. `.main` is `grid-rows: var(--strip) 1fr`; the strip holds tabs (or chat titles), plus tools | Restructured |
| Tab strip | A 42px strip with quiet titles and a **sliding lamp** under the current tab, positioned by measuring (`night.js:122`, `--lw/--lx`) | Restructured; needs measuring JS |
| Pane frames | A 2px lamp line along the top edge of the focused pane (`.pane::before`, `:102`). The Agent bar is at the foot. The split seam is a short centred stroke | Restyled plus one mark |
| Window | Two columns: rail + main. At ≤720px the second pane goes under the first (`:147-150`) | Restyled |

JS (`night.js`): `put()` (`:22`); the rail and strip are drawn by `rail()` / `strip()`; `light()` measures the current tab for the lamp and re-runs on window resize and font load (`:122`, `:166`); bookmarks open/close with Escape and an outside `pointerdown` (`:78-81`). **I:** the lamp position is the only JS-computed style.

### Controls the core lacks

- The sliding **lamp** (a single shared indicator that moves between items); its "hot" state means Agent working.
- A **bookmarks popover** on the rail.
- A **halo**: a radial glow on the start page.
- A field with an animated underline (`.well`, `scaleX` on focus).
- Dimmed-until-hover chrome (a `--dim` resting colour).
- A tab with a pulsing working dot.

---

## 3. Poster

**Character.** Flat colour, Swiss type, a strict grid. Every app owns one colour and an ink that reads on it; the left field and each pane's band take the app's colour (`poster.css:1-4`). No gradients, no shadows, no rounded corners, and no lines but heavy rules.
**Modes.** Both. The per-app colours are given for dark too, and the pairs are stated as at least 4.5:1 in both modes (`:2-3`; **not independently verified**).

### Tokens (`poster.css:6-25`)

| Token | Light | Dark |
|---|---|---|
| `--m-font` | `"Helvetica Neue", Helvetica, Arial, sans-serif` | same |
| `--m-bg` | `#fff` | `#0a0a0a` |
| `--m-ink` / `--m-ink2` / `--m-ink3` | `#0a0a0a` / `#3d3d42` / `#5f5f66` | `#f4f4f0` / `#c4c4c0` / `#a0a09c` |
| `--m-fill` / `--m-line` | `#f1f1ee` / `#d9d9d4` | `#171717` / `#2e2e2e` |
| `--m-accent` / `--m-on-accent` | `#0a0a0a` / `#fff` | `#f4f4f0` / `#0a0a0a` |
| `--m-pop` | `#fff` | `#0a0a0a` |
| `--m-pop-shadow` | `0 0 0 3px #0a0a0a` (a solid ring, not a shadow) | `0 0 0 3px #f4f4f0` |
| `--m-find` / `--m-on-find` | `#ffd60a` / `#0a0a0a` | not set (inherits light) |
| `--m-r` | `0` | same |
| `--m-top` / `--m-bottom` | `32px` / `56px` | same |

Own properties: `--field: clamp(240px, 21vw, 340px)`; `--band: 72px` (56px under 720px, `:164`). **Per-app pair `--c` (fill) / `--k` (ink on it)**, set on `[data-app=…]` (`:20-36`):

| App | Light `--c` / `--k` | Dark `--c` / `--k` |
|---|---|---|
| browser | `#1f3dff` / `#fff` | `#1a2fb8` / `#fff` |
| agent | `#ff4a2b` / `#0a0a0a` | `#b8230c` / `#fff` |
| notes | `#ffd60a` / `#0a0a0a` | `#7a6200` / `#fff` |
| files | `#12c46f` / `#0a0a0a` | `#00753f` / `#fff` |
| terminal | `#7b2dff` / `#fff` | `#5a1fc4` / `#fff` |
| editor | `#ff6bb8` / `#0a0a0a` | `#a8236c` / `#fff` |

### Beyond tokens

- **Type.** Helvetica stack. Heavy weights (800), tight tracking (`-.06em`, `-.065em`), container-relative sizes: `font-size: 21cqi` for the app name, `15cqi` for the number, `clamp(44px,14cqi,128px)` for the start title at `line-height:.88` (`:46-48`, `:131`). Upper-case tags and group heads with `.04em` tracking. Tabular numerals on numbers.
- **Radius.** Zero everywhere (`--m-r:0`, toast `border-radius:0`, `:158`).
- **Borders.** Heavy rules: `4px` group tops, `8px` section tops, a `10px` seam, a 4px (8px on focus) field underline, a `10px` bottom border on the current block (`:52`, `:85`, `:106`, `:137`, `:140`). Focus is a `3px` outline in `--k` (`:92`).
- **Shadows, gradients, blur.** None.
- **Material.** Solid. Existing pack: `material:"solid"`, `radius:0` (`ui/shell/src/themes/poster/theme.json`).
- **Density.** 32px rows, 64px dock blocks, `--band` 72px, 40px icon buttons, 56px start-page rows. Large, loose targets.
- **Iconography.** Core icons, `stroke-width:2.2` at 20px in the band, `2.4` for close (`:97-98`, `:63`).
- **Motion.** Stepped: `po-slide 1s steps(16)`, `po-sweep 1.1s steps(14)`, `po-blink`; background colour transition `.3s` on body and `--c` changes (`:38`, `:43-45`). Reduced motion stops the loops, and the sweep becomes a steady 35%-opacity block (`:176-182`).

### Chrome structure (V, `poster.css:40-130`, `poster.js`)

| Part | Versus core | Kind |
|---|---|---|
| Sidebar | A coloured **field** column in the current app's `--c`: a big number, a giant app name, grouped numbered lists, a Search/profile foot, and a **2×3 dock** of six solid colour blocks (`.dock`, `:80`) | Restructured |
| Top bar | A per-pane **band** (72px, 3-column grid: nav / line / tools) in the app's colour, with a 4px underlined field (`:111-123`) | Restructured |
| Tab strip | None. Tabs and chats are numbered rows in the field | Removed from the strip, restructured as lists |
| Pane frames | No frame. The split seam is a 10px solid ink bar, absolutely positioned (`:106-108`). The focused pane's band gets an ink bottom rule | Restyled |
| Window | Two columns: field + stage. At ≤720px the field becomes a short band above the page; the dock turns into six slim blocks; the lists fold into a dropdown opened by a "Lists" button (`:163-181`) | Restructured |

JS (`poster.js`): `set(open)` for the Lists dropdown (click toggle, Escape, close on `[data-do]` click, `:70-72`); setting `data-n` (the number) and `data-app` on the field (**I**, from `.field::before{content:attr(data-n)}`, `:46`). The colour change is pure CSS on `[data-app]`.

### Controls the core lacks

- **Per-app colour identity** that recolours the sidebar and bands as the app changes.
- A **dock of colour blocks** with a 10px current-bottom marker and a 10×10 open-square.
- A **numbered, grid-aligned list** (a `3ch` number column).
- A **working banner** (`.work`) with a stepped sliding block in the field, and a working band bar.
- Giant numeral and name typography; **heavy-rule section heads** on the start page (`.po-sites`, `.po-cols`, `.po-chips`).
- A Lists dropdown in narrow mode.

---

## 4. Matte

**Character.** One piece of matte moulded material: things are pressed in or raised out, never drawn on (`matte/DESIGN.md:8-12`). A raised sheet sits over a darker under-layer that holds the app list, and one floating bar holds all controls and the one field.
**Modes.** Both. Dark is the default `:root`; light is `[data-theme="light"]` (`matte.css:6-35`).

### Tokens (own set, no `--m-*`; `matte.css:6-35`)

| Token | Dark | Light | Nearest `--m-*` slot (I) |
|---|---|---|---|
| `--under` | `#131415` | `#dcdcd8` | `--m-bg` |
| `--sheet` | `#1e1f21` | `#f2f2ef` | no slot (content ground) |
| `--raised` | `#2c2e30` | `#fdfdfc` | `--m-pop` |
| `--well` | `#17181a` | `#e7e7e3` | `--m-fill` |
| `--tray` | `#111213` | `#cfcfcb` | none |
| `--ink` / `--ink-2` / `--ink-3` | `#f3f3f1` / `#a6a8ab` / `#8a8c90` | `#1a1b1d` / `#45474a` / `#5c5e62` | `--m-ink`, `--m-ink2`, `--m-ink3` |
| `--lit` / `--on-lit` | `#0a93f5` / `#fff` | `#0a84e6` / (inherits) | `--m-accent`, `--m-on-accent` |
| `--dash` | `rgba(255,255,255,.24)` | `rgba(0,0,0,.26)` | `--m-line` (but dashed) |
| `--hover` | `rgba(255,255,255,.06)` | `rgba(0,0,0,.05)` | none |
| `--grip` | `#7d7f83` | `#8b8d90` | none |
| `--tip` / `--tip-ink` | `#f3f3f1` / `#1a1b1d` | `#1a1b1d` / `#f3f3f1` | none |
| `--scrim` | `rgba(0,0,0,.46)` | `rgba(60,60,56,.32)` | none |
| `--bar-bg` | `linear-gradient(180deg,#323436,#2a2c2e)` | `linear-gradient(180deg,#fff,#f7f7f5)` | none |
| `--bar-shadow` | 4 layers: inset 1px top highlight, inset 1px rim, 1px ring, two drops (`0 14px 28px -10px`, `0 34px 60px -24px`) | similar, lighter | `--m-pop-shadow` (partly) |
| `--tray-shadow`, `--well-shadow`, `--rim`, `--lift`, `--sheet-shadow` | inset/ring/drop shadow lists | light variants | none (the kit has `--pill-shadow`, `--card-shadow`) |
| `--spring` / `--ease` | `cubic-bezier(.3,1.35,.5,1)` / `cubic-bezier(.2,.8,.2,1)` | same | `--m-spring`, `--m-ease` |
| `--strip` / `--listw` / `--pin` / `--peek` | `60px` / `268px` / `0px` / `0px` | same | geometry; `--pin` and `--peek` are written by JS |

`--m-find`, `--m-r`, `--m-mono` and the font have no tokens (`--m-r` ↔ hard-coded radii below). Matte's `font` is `"Google Sans", system-ui` set on `body` (`matte.css:42`). Fonts load from `kit/src/fonts` (`matte.css:3-4`).

### Beyond tokens

- **Type.** Google Sans, with Google Sans Code for code, shortcuts and site tiles; a system serif only in long-form content. Scale 40/22/16/15/13.5/12.5; title 40px/500 at `-.025em`; sentence case, no all-caps (`DESIGN.md:42-48`).
- **Radius.** A generous family: 26px sheet, 32px tray/bar-end, 22px cards, 14/16px keys, 20/24/30px, 50%, 7–12px small items; wells and the bar are full pills (`DESIGN.md:88`; `matte.css:109`, `:132`). Counted `border-radius` declarations: 50% ×5, 22px ×5, 14px ×4, 26/32/20/16/12/10px ×2 each.
- **Borders.** Almost no solid lines. Seams and dividers are **dashed** (`--dash`); levels are drawn with inset and ring shadows (`DESIGN.md` §9 forbids solid dividers).
- **Shadows and gradients.** The core of the design: raised = a 1px top highlight plus ring plus drop; well = inset rim plus an inset drop. One decorative gradient is allowed: `--bar-bg`, a 2-stop 180° gradient. A **grain overlay**: `body::before`, an SVG noise at `opacity:.055`, `mix-blend-mode:overlay`, `z-index:100` (`matte.css:43-44`).
- **Material.** Solid and layered (two physical layers: under and sheet). No blur or glass (forbidden, `DESIGN.md:§9`).
- **Density.** 44px keys in the strip, 48px keys in the bar, a 64px bar, 46px rows, 2px/8px gaps, a 40px page gutter and a 720px measure (`DESIGN.md:51-55`).
- **Iconography.** 22px SVG icons, `stroke-width:1.7`, round caps and joins (`matte.css:49`). Keys have no fill at rest, and press scales to .93. Site tiles are monochrome two-letter marks (`DESIGN.md:§2`).
- **Motion.** A spring (`--spring`, 450–550ms) for space-moving things (sheet, lit key, bar docking); an ease (150–450ms) for things that appear; presses within 120ms; nothing loops except the working mark; reduced motion makes everything instant (`DESIGN.md:§7`).

### Chrome structure (V, `matte.css:74-135`, `matte/DESIGN.md:57-70`, `matte.js`)

| Part | Versus core | Kind |
|---|---|---|
| Sidebar | **Under-layer**: a fixed 60px strip (six apps, search, profile) plus a 268px list (tabs, bookmarks, chats). The sheet covers the list; hovering the strip slides the sheet aside ("peek") with no reflow, and a drag of the sheet's left edge or Ctrl/Cmd+B **pins** the list, narrowing the sheet (`matte.js:290-293`, `:439`, `:499-520`) | Restructured |
| Top bar | None. All controls live in a **floating bar**: 64px pill, centred, `width: min(780px, 100% - 132px)`, docked bottom or top. A dark **tray** with a grip, the app's keys, a dashed seam, then the well (`DESIGN.md:61-65`; `matte.css:130-132`) | Restructured |
| Tab strip | None. Tabs are rows in the under-layer list | Removed |
| Pane frames | The **sheet** is the pane container: `position:fixed; inset 8px` with a 26px radius. Split panes sit beside a dashed seam with a grip; the bar follows the focused pane and the other dims (`matte.css:109`, `:123`) | Restructured |
| Window | Fixed, `overflow:hidden`; the sheet is inset 8px. Scrolling down makes the bar "rest" (keys fold, only the well stays) (`matte.js:489-494`) | Restructured |

JS (`matte.js`, 620 lines; not on `window.Mini`): its own state `S` (`:87`, with `pinned`, `peek`, `dock`, `theme`); `renderBar`, `renderList`, `renderPanes`, `renderStrip` (`:220-288`); `applyPull` writes `--pin` and `--peek` (`:290-293`); mouseenter/leave peek timers (`:499-502`); pull-to-pin drag handler with a threshold of `LISTW/2` (`:505-520`); bar scroll-rest (`:489-494`); a tray drag that docks the bar top or bottom (`:536`). **I:** peek/pin, the rest-on-scroll and the dock-drag are interactions, not styles; a data-driven theme cannot carry them, so each needs a named behaviour in the shell.

### Controls the core lacks

- The **floating bar** with a draggable tray, which docks top or bottom.
- The **lit key**: a 44px squircle in `--lit` that slides between apps.
- **Inset wells** (pill field with a rim and inner shadow).
- **Dashed seams** and **dot grips** on draggable things.
- **Peek/pin** list reveal.
- A dashed-joined plan with filled/blue/ring step marks.
- A **grain overlay** and a profile switcher in the strip (`S.profile`, `matte.js:87`).

---

## 5. What the existing packs already carry (V)

From `ui/shell/src/themes/*/theme.json`: **no `matte` pack exists** (BUILTIN_FILES lists night, shapes, spine, pearl, dial, pencil, poster; `themePack.ts` ~L283).

| Pack | `material` | `radius` | `layout` | Tokens set | `style` (tier 3) |
|---|---|---|---|---|---|
| pencil | solid | 0.35 | sidebar `full`, working `mark` | ground, raised, ink, muted, faint, accent, on-accent (both modes) | none |
| night | solid | 1 | sidebar `rail`, working `dot`, narrow `strip` | as above plus `x-dim`, `x-lamp`, `x-lamp-hot` | 5 rules: inset 2px lamp on the current item or app; inset 2px lamp on the pane top; hot lamp while working |
| poster | solid | 0 | sidebar `full`, working `banner` | as above (accent = ink) | 2 rules: pane-head weight 800, upper case, `.02em` tracking; current item weight 800 and a 2px ink bottom border |

So today's packs carry **colour, one radius number, and a few layout switches**. They do **not** carry Pencil's margin line, rules and marks; Night's sliding lamp and glow; Poster's per-app colours, field, dock and numerals; or any of Matte.

## 6. Matrix: theme × variation group

| Group | Pencil | Night | Poster | Matte |
|---|---|---|---|---|
| **Colour** | Warm paper/blackboard; one red pencil accent; fill and line are tints | Blue-grey Dawn / near-black Night; opaque fill and line; accent = lamp; **extra** `--dim` | White/black; ink = accent; **six per-app (c,k) pairs** | Three-level greys (under/sheet/raised) plus well and tray; one blue; **ground is layered**, not one `--bg` |
| **Type** | Core face, straight, sentence case; 34px start head | Core face, small (12.5–14px); tracked small heads | Helvetica stack; 800 weight; upper case; container-query sizes; tight tracking | Google Sans (+ Code, + serif for long-form); 40/500; sentence case |
| **Shape** | Near-square 4px; 0 on rows; blob focus rings | Mixed 8–9px controls, round dots, 2px lamp | Strictly 0 | Large: 14–32px, pills, squircle key |
| **Material** | Flat paper; hairline rules | Flat; **glow** (dark) and radial halo | Flat; heavy solid rules; ring pop | **Physical**: raised/inset shadows, rim highlights, gradient bar, grain |
| **Density** | Comfortable 32/40px rows | Compact: 44px rail, 42px strip, 30px tabs | Large and loose: 64px blocks, 72px band | Medium-large: 44/48px keys, 64px bar, 46px rows |
| **Chrome structure** | Left list + margin line + ruled field; no strip; drawer ≤720 | Icon rail + strip with sliding lamp; bookmarks popover | Coloured field column + dock + per-pane band; Lists dropdown narrow | Under-layer + inset sheet + floating, docking bar; peek/pin; rest-on-scroll |
| **Iconography** | Stroke icons + drawn red marks (mask) | Stroke 1.6, 17px; dot for open | Stroke 2.2–2.4, 20px; solid squares | Stroke 1.7, 22px; monochrome site tiles; lit squircle |
| **Motion** | Draw-on `clip-path`; scrawl loop | Breathing dot; spring lamp slide; underline `scaleX` | **Stepped** (`steps(14/16)`) sweeps; colour fade .3s | Spring for movement; ease for appearance; one loop |

## 7. Requirement → nearest existing mechanism

Kit values from `ui/kit/src/tokens.css`; pack facts from `ui/shell/src/state/themePack.ts` (the types, hex rules, `RADII`, `PACK_OWN`) and `state/packStyle.ts` (the dialect). `TOKEN-MAP.md:8-27` supplies the core→kit mapping.

| # | Requirement | Used by | Closest existing | Fit |
|---|---|---|---|---|
| R1 | Base surfaces: ground, raised, ink, muted, faint | all | `--ground --raised --ink --muted --faint` (`tokens.css:24-25`); pack REQUIRED set | **Direct** (`--m-ink2`→`--muted`, `--m-ink3`→`--faint`; the kit's `--ink2` is not the second ink: `TOKEN-MAP.md:13`) |
| R2 | Accent and on-accent per mode | all | `--accent`, `--on-accent` (`tokens.css:46`); pack OPTIONAL | **Direct**, but the kit accent is the person's own (`--sys-accent`, `:345`); pack accent is only a default |
| R3 | A third and fourth surface level (Matte `sheet` / `under` / `well` / `tray`) | Matte | `--desk --side --ground --wash --field --raised2` (`:24`); pack OPTIONAL | **Partial**: surfaces exist but there is no inset ("well") or "tray" role; derived values are computed by the pack |
| R4 | Hairline / line colour as alpha | Pencil, Night, Poster | `--hair --hair2 --hair3` (`:26`) | Derived by the shell; a pack cannot set it (hex-only, `OPAQUE`/`WITH_ALPHA`) |
| R5 | Opaque fill and line (Night's `--m-fill/line`) | Night | `--fill`, `--hair` | The kit's are translucent; **no opaque override** |
| R6 | Dashed divider colour (Matte `--dash`) | Matte | none; `--hair` is solid | **No equivalent** |
| R7 | Hover wash | Matte | `--hover` (`:28`) | **Direct** |
| R8 | Find highlight | core (Pencil, Night, Poster set values) | none (`--mark` is pink: `:63`) | **No equivalent** (`TOKEN-MAP.md:21` leaves it to the Browser) |
| R9 | Popover surface and shadow | all | `--pop`, `--pop-shadow` (`:34-35`) | **Direct**; a shadow is not hex, so a pack **cannot set it** |
| R10 | Named multi-layer elevation (bar, tray, well, rim, lift, sheet) | Matte | `--pill-shadow`, `--card-shadow`, `--canvas-shadow`, `--highlight` (`:29-31`, `:625`) | **Partial**: similar roles, no inset/well roles; not pack-settable |
| R11 | Own theme colours (`--dim`, `--lamp`, `--lamp-hot`, `--grip`, tip, scrim) | Night, Matte | pack `x-*` tokens, ≤24/mode, hex (`PACK_OWN`) | **Direct** for hex values only |
| R12 | Non-colour own values (glow shadow, gradient, easing, lengths such as `--leaf`, `--field`, `--band`, `--listw`) | Pencil, Night, Poster, Matte | `x-*` accepts hex only | **No equivalent** (tier 3 can write `var()`, `linear-gradient`, `cubic-bezier`, `steps` in values but cannot define variables: `packStyle.ts` FUNCS and VALUE) |
| R13 | Per-app colour pair | Poster | `x-*` could hold six pairs; the selector needs `[data-app]` | **No equivalent**: `PACK_PARTS` (`packStyle.ts:13-22`) has no per-app selector |
| R14 | Font family | Poster (Helvetica), Matte (Google Sans, serif body) | `--sans`, `--font`, `--font-display`, `--mono` (`:175-178`); `font-family` is allowed in `PACK_PROPS` | **Partial**: via tier 3 on named parts only, not on `:root`, so it cannot change the family globally |
| R15 | Type scale and weight/case | Poster, Matte | `--fs-*` (`:187-189`), `--text-scale` (`:186`); `font-size/weight/text-transform/letter-spacing` allowed per part | **Partial**: scale is a user setting; per-part style is possible |
| R16 | Container-relative type (`cqi`) | Poster | none | **No equivalent** (`cqi` fails the VALUE alphabet? It contains only letters, so it may pass: **not tested**) |
| R17 | Radius scale | Pencil (0.35), Night (1), Poster (0), Matte (large) | `--r-xs…--r-2xl` = 4/6/8/10/12/14px (`:194`); pack `radius` multiplier ≤1.5 (`PACK_RADIUS_MAX`) | **Partial**: Poster 0 and Pencil 0.35 fit. **Matte's 22–32px and pills (up to ~2.3× the 14px max) do not**; a 1.5 cap gives at most 21px; `border-radius` is allowed per part in tier 3 |
| R18 | Round-hole / blob / pill radius | Pencil, Matte | `border-radius` in `PACK_PROPS` | **Per part only** |
| R19 | Border weights (heavy rules, 1.5px, dashed) | Poster, Pencil, Matte | `border*` in `PACK_PROPS`; `border-style` allowed | **Per part**: `PACK_PARTS` has only sidebar, app, item, topbar, pane, pane-head, palette, palette-item |
| R20 | Material: solid / glass | all four = solid | pack `material: solid | any`; Liquid Glass block (`tokens.css:147-163`) | **Direct** (all four say solid) |
| R21 | Grain / texture overlay | Matte | none | **No equivalent** (url(), at-rules, `position` and `mix-blend-mode` are outside the dialect) |
| R22 | Motion: durations, eases | all | `--dur-fast…enter` 70–170ms (`:250`), `--ease`, `--ease-pop`, `--ease-in-out` (`:251-257`); `transition` allowed per part | **Partial**: Matte's `--spring` (450–550ms) is far above the kit's 170ms ceiling; **stepped easing (Poster)** has no token; `animation` is not allowed |
| R23 | Looping animation (breathing, scrawl, sweep) | Pencil, Night, Poster | `layout.working`: `pill dot banner mark` | **Direct for the working signal** (Night `dot`, Pencil `mark`, Poster `banner`); other loops have no equivalent |
| R24 | Sliding indicator (lamp, lit key) | Night, Matte | none; Night approximates a static line via `box-shadow: inset 2px 0 0` | **No equivalent** (position/transform not allowed) |
| R25 | Current-item mark | all | pack states `item:current` (`.sel`), `app:current`, `pane:current` (`packStyle.ts:28-34`) | **Direct** for colour, border and shadow; **not** for drawn masks (Pencil) |
| R26 | Sidebar form: list, rail, field column, under-layer | Pencil (list), Night (rail), Poster (field), Matte (under-layer) | `layout.sidebar` (`full`, `rail`, hidden…), `layout.switcher` (`side dock island strip fan`), `layout.lists` (`drawer card shelf`) | **Partial**: `full` ≈ Pencil/Poster text list, `rail` ≈ Night. Pencil's margin line, Poster's coloured field and dock, and Matte's under-layer plus sheet have **no equivalent** |
| R27 | Floating bar with docking | Matte | `switcher: island` (a floating capsule, bottom) | **Partial**: a floating capsule exists for the app switcher, not for the field and controls; no top/bottom dock choice, no tray |
| R28 | Field placement | Pencil, Poster, Night: one bar on top; Matte: floating well | `layout.field`: `top bottom island` | **Partial** (Matte ≈ `island`) |
| R29 | Narrow-window sidebar | Pencil (drawer), Night (strip), Poster (dropdown), Matte (peek/pin) | `layout.narrow`: `drawer sheet strip` | **Partial**: Night `strip`, Pencil `drawer`; Poster's Lists dropdown is not one of the three |
| R30 | Density | Pencil 32/40, Poster 64/72, Night 30–32, Matte 44/48 | `layout.density`: `comfortable | compact` | **Partial**: two values only |
| R31 | Hide the tab strip | Pencil (desktop), Poster, Matte | none; the strip is the Browser's own, which the shell does not place (`THEME-FORMAT.md:~180`) | **Out of scope** |
| R32 | Peek/pin sheet, rest-on-scroll, dock-drag | Matte | none | **No equivalent** (JS behaviour) |
| R33 | Pane frame: inset rounded sheet | Matte | `pane` part with `border-radius`, `box-shadow`, `background` | **Partial**: paint only; `position`, `inset` and size are barred by the dialect |
| R34 | Tick/circle/wave marks as masks | Pencil | `url()` is barred; `mask` is not in `PACK_PROPS` | **No equivalent** |
| R35 | Focus ring styling | Pencil (blob), Poster (3px `--k`), Matte (2px `--lit`) | `--focus-ring` (`:348`); **`outline` is barred** | **Intentionally not allowed** (`packStyle.ts:5-8`); they must use `box-shadow` |
| R36 | Contrast | all | pack contrast rules: 4.5:1 text, 3:1 faint/marks | Direct. Pencil `--m-ink3` `#6e675d` on `#f8f3e8` and Night `--m-ink3` were not computed here |

## 8. What the design system must provide for these four to be expressible as themes

### Tokens

1. **Surface roles beyond one ground**: a content-sheet ground, an under-layer ground, an inset "well", and a "tray" (Matte). Each needs light and dark values and a place in the contrast checks.
2. **Non-hex own values** in a pack: a way to declare lengths (`--leaf`, `--field`, `--band`, `--listw`, `--strip`, `--rail`), shadows (`--glow`, elevation lists), gradients (`--bar-bg`), easings, and per-mode values. Today `x-*` is hex-only (`PACK_OWN`, `OPAQUE`).
3. **Opaque fill and line overrides** and a **dashed-divider colour**.
4. **Elevation roles**: raised, inset, ring, popover, floating bar, sheet. The kit has `--pill-shadow`, `--card-shadow` and `--pop-shadow`; add inset ("well") and rim roles, settable per pack.
5. **A wider radius scale**: Matte needs 14, 16, 22, 26, 32px and pills. A single ≤1.5 multiplier against 4–14px reaches only ~21px. Needs a bigger ceiling, or explicit `--r-3xl` / `--r-sheet` / `--r-pill` steps, and a zero for Poster.
6. **A font family token that a pack may set** (Helvetica stack; Google Sans plus a serif for long-form), plus case, tracking and weight roles for headings (Poster).
7. **A longer motion scale**: a spring duration and ease (450–550ms), a stepped easing (Poster), and loop durations. The kit's `--dur-*` stops at 170ms.
8. **Per-app identity colour pair** (`--c` and `--k`) as a first-class token set keyed by app, with a contrast check in each mode (Poster).
9. **A find highlight** pair, or an explicit decision that it belongs to the Browser.
10. **A texture/grain value** (Matte): either a token or a closed "material" option.
11. **Mode keying**: use the kit's `dark` class. Matte keys `data-theme="light"` and defaults to dark, so a pack must say `light` and `dark`, never the selector (`TOKEN-MAP.md:26-27`).

### Chrome slots and variants

1. **Sidebar form**: `list` (Pencil), `rail` (Night), `field column` with a dock (Poster), `under-layer + sheet` (Matte). `layout.sidebar` and `layout.switcher` cover `list` and `rail`; the other two need new variants.
2. **A sheet frame slot**: the pane container as an inset, rounded, elevated sheet over an under-layer (Matte), or as an unframed page with a margin line (Pencil).
3. **Field and controls placement**: the existing `top|bottom|island` plus a floating bar with **dockable top/bottom** and a drag tray (Matte).
4. **A single moving indicator slot** (the lamp or the lit key) positioned over the current item (Night, Matte).
5. **A per-pane band slot** that can take the app's colour (Poster) and a drawn current-pane mark (Pencil tick, Night top line).
6. **Narrow-window behaviours**: the existing `drawer`, `sheet` and `strip`, plus a dropdown (Poster) and a peek/pin (Matte).
7. **Working signal**: the existing `pill`, `dot`, `banner` and `mark` cover Night, Pencil and Poster; Matte's rule is the bar's "working" mark (**I:** `dot` or `mark` is the nearest).
8. **Tab strip**: whether the Browser's strip is drawn (Night yes; Pencil, Poster and Matte no) is the Browser's own, so the shell must be told through the app `pack` message.
9. **Interaction behaviours**, not styles: peek, pin, rest-on-scroll and bar dock-drag (Matte); the lamp's measured position (Night). These need named shell behaviours that a pack can switch on.
10. **Scoped parts**: add `app` per-identity, `pane-band`, `field`, `dock`, `seam`, `bar`, `tray`, `sheet` and `well` to `PACK_PARTS` (today: sidebar, app, item, topbar, pane, pane-head, palette, palette-item).

### Component variants

1. **Text input**: boxed (core), **ruled line** (Pencil), **underlined with animated lamp** (Night), **thick-underline in band** (Poster), **inset pill well** (Matte).
2. **List row**: ruled and hairline (Pencil), icon-only (Night), numbered `3ch` grid (Poster), two-line raised-when-current (Matte).
3. **Current-item indicator**: a drawn mark (mask), a sliding lamp, a solid inversion (`--k` on `--c`), a raised key.
4. **Icon button**: plain; blob-ring on hover (Pencil); inverted square (Poster); lit squircle (Matte).
5. **Divider and seam**: hairline, short stroke, 10px solid bar, dashed with a dot grip.
6. **Plan/step list**: ticked and circled (Pencil), dashed-joined with filled/blue/ring marks (Matte).
7. **Working indicator**: the dot, mark, banner and pill variants already in the shell; plus a lamp gradient (Night).
8. **Start page**: heading scale (34px vs 128px), section heads (8px rules), site tiles (monochrome two-letter), and chips as ruled rows.
9. **Pop-up surfaces** (menu, palette, toast): radius family and ring-vs-shadow (Poster's `0 0 0 3px`).

## 9. Not determined

- Whether `cqi` units and `mix-blend-mode` pass the tier-3 value check or property list: I read `PACK_PROPS`, `FUNCS` and `VALUE`, not their tests.
- The exact core→kit values in `TOKEN-MAP.md` lines 40–136 and `THEME-FORMAT.md` lines 1–143 and 200–245: not fully read.
- Contrast of every Pencil/Night/Poster/Matte pair: not computed. Poster's 4.5:1 claim is from its comment (`poster.css:2-3`).
- Night's seam and pane markup and Poster's `.work` and `.blk` rules were read from truncated lines; their ends were not seen.
- Matte lines `matte.js:1-86`, `:121-220` and `:320-430` (page and thread content, menus) were not read; only the behaviours cited above were.
- Whether the Browser and Agent publish their tab and chat lists to the shell sidebar (`GAPS.md:11-14` says it was not checked).
