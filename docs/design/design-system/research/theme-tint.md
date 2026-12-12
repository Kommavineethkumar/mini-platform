# Theme research: Tint

Source: `ui/mock/index.html` (27 lines), `ui/mock/mock.css` (474 lines), `ui/mock/shell.js` (818), `ui/mock/browser.js` (1369), `ui/mock/agent.js` (1685). Tint does not use `ui/mock/core`.

Conventions: **[V]** verified by reading or script count, with `file:line`. **[I]** inference. Line numbers for large ranges are block starts or ranges, not exact single lines. Counts are `mock.css / browser.js / agent.js`; mock.css counts exclude the `:root` blocks.

## 0. What Tint is

**[V]** A "tinted window, white cards" look (mock.css header comment). Three surfaces:

- **tint**: the window. Three radial washes over `--desk`, plus a grain layer.
- **card**: the white rounded pane body (`.pane-body`) with a soft shadow.
- **ink**: near-black transient surfaces (`.palette`, `.toast`, `.tip`, switcher tiles).

One accent colour per tint means "you are here". Layout rule: one strip per view (where you are, one field, one menu).

**[I]** The header comment says each workspace may pick its own tint. `prefs` has a single global `tint` (shell.js:295), so per-workspace tint is **not implemented**.

## 1. CSS custom properties

All are defined in `:root` (mock.css:20-60), `:root.dark` (63-83), and `:root[data-tint=X]` / `:root.dark[data-tint=X]` (57-61, 84-87).

### 1.1 Tint-independent properties

| Property | Purpose | Light | Dark | Tint override |
|---|---|---|---|---|
| `--ground` | card (pane body) fill | `#fff` | `#1b1a21` | none |
| `--raised` | dialog/menu/card fill | `#fff` | `#292831` | none |
| `--wash` | field/bubble fill | `#f4f3f8` | `#24232b` | none |
| `--ink` | primary text | `#1a1922` | `#ededf2` | none |
| `--ink2` | secondary text | `#3b3a47` | `#cac9d3` | none |
| `--muted` | tertiary text/icons | `#6b6979` | `#9a98a7` | none |
| `--faint` | placeholder/disabled | `#a09eac` | `#6c6a79` | none |
| `--line` | border | `rgba(26,25,34,.12)` | `rgba(255,255,255,.13)` | none |
| `--hair` | hairline | `rgba(26,25,34,.07)` | `rgba(255,255,255,.07)` | none |
| `--on-accent` | text on accent | `#fff` | `#15122e` | peach/mint/sky/graphite dark override (see 1.2) |
| `--agent` | agent colour | `#c2521a` | `#f0894e` | none |
| `--warn` | warning | `#a56700` | `#e0a43a` | none |
| `--ok` | success | `#17804f` | `#4cc38a` | none |
| `--danger` | error | `#cf3030` | `#ff6b63` | none |
| `--badge-red` | count badge | `#e5484d` | `#e5484d` | none |
| `--hover` | hover fill | `rgba(26,25,34,.055)` | `rgba(255,255,255,.06)` | none |
| `--press` | pressed fill | `rgba(26,25,34,.1)` | `rgba(255,255,255,.11)` | none |
| `--sel` | selection fill | `color-mix(accent 13%, transparent)` | accent 18% | follows `--accent` |
| `--agent-wash` | agent tint fill | `rgba(194,82,26,.11)` | `rgba(240,137,78,.14)` | none |
| `--ok-wash` | ok fill | `rgba(23,128,79,.11)` | `rgba(76,195,138,.14)` | none |
| `--danger-wash` | danger fill | `rgba(207,48,48,.1)` | `rgba(255,107,99,.14)` | none |
| `--strip` | control fill on tint | `rgba(255,255,255,.5)` | `rgba(255,255,255,.055)` | none |
| `--strip-on` | active control on tint | `rgba(255,255,255,.88)` | `rgba(255,255,255,.12)` | none |
| `--strip-edge` | control inner edge | `rgba(255,255,255,.75)` | `rgba(255,255,255,.06)` | none |
| `--mat-regular` | floating-card fill | `rgba(255,255,255,.94)` | `rgba(41,40,49,.95)` | none |
| `--glass` | Liquid Glass fill | `rgba(255,255,255,.62)` | `rgba(41,40,49,.62)` | none |
| `--blur` | backdrop recipe | `blur(24px) saturate(1.6)` | same | none |
| `--rim` | glass inner rim | `inset 0 0 0 1px rgba(255,255,255,.7)` | `.07` alpha | none |
| `--ring` | inner border | `inset 0 0 0 1px var(--line)` | same | none |
| `--card-shadow` | small card | `0 0 0 1px var(--hair), 0 1px 2px rgba(34,26,80,.05)` | `0 0 0 1px var(--hair), 0 1px 2px rgba(0,0,0,.3)` | none |
| `--view-shadow` | pane body | `0 0 0 1px rgba(44,34,100,.05), 0 1px 2px rgba(44,34,100,.05), 0 14px 34px -18px rgba(44,34,100,.26)` | `0 0 0 1px rgba(255,255,255,.07), 0 14px 34px -16px rgba(0,0,0,.7)` | none |
| `--pop-shadow` | menus, floating | `0 0 0 1px rgba(26,25,34,.07), 0 4px 12px rgba(34,26,80,.07), 0 24px 56px -14px rgba(34,26,80,.3)` | `0 0 0 1px rgba(255,255,255,.09), 0 6px 16px rgba(0,0,0,.3), 0 24px 56px -14px rgba(0,0,0,.7)` | none |
| `--glow` | accent button glow | `0 1px 2px color-mix(accent 30%), 0 6px 14px -6px color-mix(accent 55%)` | `0 1px 2px rgba(0,0,0,.3), 0 6px 16px -6px color-mix(accent 45%)` | follows `--accent` |
| `--scrim` | modal backdrop | `rgba(32,26,60,.2)` | `rgba(0,0,0,.46)` | none |
| `--ink-bg` | ink surface fill | `#17161d` | `#2b2a34` | none |
| `--ink-fg` | ink text | `#f3f2f7` | same (not overridden) | none |
| `--ink-fg2` | ink text 2 | `#d9d8e2` | same | none |
| `--ink-dim` | ink muted | `rgba(243,242,247,.58)` | same | none |
| `--ink-faint` | ink faint | `rgba(243,242,247,.36)` | same | none |
| `--ink-hover` | ink hover | `rgba(255,255,255,.08)` | same | none |
| `--ink-press` | ink pressed | `rgba(255,255,255,.14)` | same | none |
| `--ink-line` | ink border | `rgba(255,255,255,.1)` | same | none |
| `--ink-shadow` | ink elevation | `0 0 0 1px rgba(255,255,255,.06), 0 8px 24px rgba(12,10,30,.22), 0 32px 80px -20px rgba(12,10,30,.6)` | dark variant exists (values not recorded) | none |
| `--grain` | noise overlay | inline SVG feTurbulence, baseFrequency .85, numOctaves 2, alpha .055, 180px tile | same | none |
| `--sans` | UI family | `"Google Sans","Product Sans",-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif` | same | none |
| `--mono` | code family | `"Google Sans Code",ui-monospace,"SF Mono","Cascadia Mono",Menlo,Consolas,monospace` | same | none |
| `--text-scale` | global text multiplier | `1` (set inline on `html` by `applyPrefs`) | same | none |
| `--fs-micro/-meta/-sm/-body/-title/-lead/-head` | type scale, each x `--text-scale` | 10.5/11.5/12.5/14/15/16/22px | same | none |
| `--lh` | line-height | `1.5` | same | none |
| `--r-xs/-sm/-md/-lg/-xl/-2xl` | radii | 6/8/10/12/14/18px | same | none |
| `--r-view` | pane-body radius | `14px` | same | none |
| `--row`, `--hit` | row / hit height | `32px` | same | none |
| `--icon-hit` | icon button | `30px` | same | none |
| `--field-h` | field height | `34px` | same | none |
| `--menu-row` | menu row | `32px` | same | none |
| `--dock-h`, `--dock-btn` | dock | `44px`, `30px` | same | none |
| `--bar-h` | strip height | `var(--dock-h)` = 44px | same | none |
| `--sbw` | sidebar width | `256px` | same | none |
| `--rail` | rail width | `68px` | same | none |
| `--gap` | gutter between cards | `8px` | same | none |
| `--fast/--base/--slow` | durations | 140/220/340ms | same | none |
| `--ease` | standard easing | `cubic-bezier(.2,.8,.2,1)` | same | none |
| `--spring` | overshoot easing | `cubic-bezier(.3,1.4,.5,1)` | same | none |

`color-scheme: dark` is set in `:root.dark` (mock.css:63).

### 1.2 Per-tint properties

Each tint rewrites **only** these properties. Light first, then dark.

| Property | lilac (default) | peach | mint | sky | graphite |
|---|---|---|---|---|---|
| `--tint-a` L | `#e7e0fb` | `#fde5d6` | `#d9f2e4` | `#d9e9fc` | `#e8e8ec` |
| `--tint-b` L | `#f8e3ee` | `#fbdfe6` | `#e6f2da` | `#e3e4fc` | `#eeedf0` |
| `--tint-c` L | `#e0e9fc` | `#fdeeda` | `#d6eff0` | `#d6eff8` | `#e3e4e9` |
| `--desk` L | `#ece8f8` | `#fbe9df` | `#e0f1e6` | `#deebf9` | `#e9e9ed` |
| `--accent` L | `#5b4bdb` | `#c4385a` | `#12795a` | `#1f66d1` | `#26252d` |
| `--accent-lite` L | `#a99dff` | `#ff9fb4` | `#6fdcb2` | `#8fbcff` | `#ececf1` |
| `--on-lite` L | `#15122e` | `#2e0f18` | `#06261b` | `#0a1c3a` | `#17161d` |
| `--link` L | `#4a3cc7` | `#b02f4e` | `#0e6a4e` | `#1a58b8` | `#3d3c48` |
| `--on-accent` L | `#fff` | `#fff` | `#fff` | `#fff` | `#fff` |
| `--tint-a` D | `#221b45` | `#40201c` | `#12352a` | `#14294a` | `#222228` |
| `--tint-b` D | `#321a37` | `#3b1a2a` | `#22331a` | `#1f1f4a` | `#26252b` |
| `--tint-c` D | `#141d3a` | `#33230f` | `#10313a` | `#0f303d` | `#1c1d22` |
| `--desk` D | `#121117` | `#151110` | `#0f1412` | `#0f1217` | `#121214` |
| `--accent` D | `#a99dff` | `#ff9fb4` | `#6fdcb2` | `#8fbcff` | `#ececf1` |
| `--on-accent` D | `#15122e` | `#2e0f18` | `#06261b` | `#0a1c3a` | `#17161d` |
| `--link` D | `#b6acff` | `#ffb3c4` | `#8ae6c2` | `#a6caff` | `#cfcfe0` |

Also: `--side` = `var(--desk)` (not overridden).

- **[V]** Light tint rules are mock.css:57-61; dark are 84-87 (graphite is line 61 in light).
- **[V]** The dark tint rules do not set `--accent-lite` or `--on-lite`.
- **[I]** In dark mode those two therefore fall through from the light tint rule (or lilac's `:root`), which is the same value as in light. The ink scope (`.palette/.toast/.tip`) re-maps `--accent` to `--accent-lite`, so it keeps a light-mode value in dark. That is probably intended, because ink surfaces are dark in both modes.
- **[V]** There are exactly 5 tints (`TINTS`, shell.js:651).

### 1.3 Scoped ink remap

**[V]** `.palette`, `.toast`, `.tip` re-map the following locally, with `color-scheme: dark`:

- `--ink` ← `--ink-fg`
- `--ink2` ← `--ink-fg2`
- `--muted` ← `--ink-dim`
- `--faint` ← `--ink-faint`
- `--hover` ← `--ink-hover`
- `--press` ← `--ink-press`
- `--line` and `--hair` ← `--ink-line`
- `--wash` ← a translucent white
- `--accent` ← `--accent-lite`
- `--on-accent` ← `--on-lite`
- `--sel` and `--ring` follow

Children use the ordinary tokens, so the same components render correctly on ink. This is a **token-scope inversion** pattern.

## 2. Scales as used

Counts from a regex tally script over the four files. Only distinct values and counts are listed.

### 2.1 Font sizes

| Value | mock / browser / agent | Token |
|---|---|---|
| `var(--fs-sm)` 12.5 | 15 / 9 / 19 | |
| `var(--fs-meta)` 11.5 | 4 / 8 / 8 | |
| `var(--fs-lead)` 16 | 2 / 4 / 0 | |
| `var(--fs-head)` 22 | 1 / 2 / 2 | |
| `var(--fs-micro)` 10.5 | 3 / 1 / 1 | |
| `var(--fs-title)` 15 | 0 / 0 / 2 | |
| `var(--fs-body)` 14 | 1 / 0 / 0 | body default |
| `0` | 1 / 0 / 0 | icon-only chip trick |
| `.93em` | 1 / 0 / 0 | code |
| `16px` | 1 / 0 / 0 | palette input |

### 2.2 Weights

- 500: 12 / 7 / 5
- 600: 10 / 2 / 7
- 400 (body) and 600 (headings) in base. Only 400/500/600 are used.

### 2.3 Families

`--sans` (default), `--mono` (code, kbd, `.br-*` urls, dev panel). `@font-face`: Google Sans 400-700 and Google Sans Code 400-600 from `../kit/src/fonts`.

### 2.4 Other type values

- Letter-spacing: `.04em` x6, `.02em` x2, `-.015em`, `-.005em`, `.03em`.
- Line-height: 1.2, 1.25, 1.5 (`--lh`), 1.55, 1.7.

### 2.5 Radii

| Value | mock / browser / agent |
|---|---|
| `--r-md` 10 | 11 / 2 / 8 |
| `--r-sm` 8 | 6 / 3 / 4 |
| `--r-lg` 12 | 6 / 1 / 2 |
| `50%` | 4 / 1 / 1 |
| `--r-2xl` 18 | 2 / 0 / 2 |
| `--r-xl` 14 | 1 / 2 / 1 |
| `--r-xs` 6 | 0 / 2 / 1 |
| `--r-view` 14 | 1 / 0 / 0 |
| `2px` | 1 / 2 / 1 |
| `7px` | 3 / 0 / 0 |
| `9px` | 1 / 0 / 1 |
| `8px` | 2 / 0 / 0 |
| `13px` | 1 / 0 / 1 |
| `3px` | 0 / 0 / 1 |
| `11px`, `16px`, `6px`, `5px`, `18px` | 1 each (mock) |

Off-scale literals (7, 9, 13, 11, 16, 5, 3, 2) are a normalisation candidate.

### 2.6 Spacing

**[V]** There is no spacing token except `--gap` 8px. Values are literal.

- `gap`: 8px 12/8/14; 6px 6/6/14; 4px 5/4/15; 2px 8/5/7; 10px 2/2/9; 12px 5/1/1; 14px 2/3/2; 1px 0/3/4; 7px 2/0/0; 5px 1/1/0; 16px 1/1/0; 18px 0/2/0; 20px 0/2/0; 28px 0/1/0; 1em 0/1/0.
- Padding atoms, top ones: `0` 35/15/17; 8px 7/8/17; 4px 7/9/9; 10px 14/1/9; 6px 6/8/8; 2px 2/9/8; 12px 7/2/5; 5px 8/1/0; 14px 5/2/1; 3px 2/4/1; 20px 3/0/4; 28px 1/5/0; 9px 4/1/0; 24px 0/2/3; 22px 4/0/0; 18px 3/1/0; 16px 2/1/1; 7px 3/0/0.
- Page-level values: 30/32/36/40/44/64px and 8vh.

**[I]** The effective grid is a 2px base (2/4/6/8/10/12/14/16/18/20), with 8px and 6px as the dominant gaps.

### 2.7 Control sizes

| Size | Used for |
|---|---|
| 17 | `.badge` |
| 22 | `.switch` height, `.lead` icon |
| 24 | `.swatch` |
| 26 | `.chip`, `.btn.sm` |
| 30 | `.icon-btn`, `--dock-btn` |
| 32 | `.btn`, `.item`, `.mi`, `--row` |
| 34 | `.field`/`.input`, sidebar app tile |
| 36x22 | `.switch` |
| 38x32 | `.br-pin` |
| 40 | rail item, palette footer |
| 42 | palette `.item` |
| 44 | `--bar-h` |
| 54 | palette query row, sheet header |
| 60 | `.empty` glyph |

### 2.8 Shadows and elevation

| Recipe | mock / browser / agent |
|---|---|
| `var(--pop-shadow)` | 6 / 1 / 2 |
| `none` | 8 / 0 / 0 |
| `var(--ring)` | 6 / 0 / 0 |
| `inset 0 0 0 1px var(--hair)` | 0 / 0 / 4 |
| `var(--glow)` | 3 / 0 / 0 |
| `inset 0 0 0 1px var(--strip-edge)` | 3 / 0 / 0 |
| focus ring `0 0 0 1.5px accent, 0 0 0 4px sel` | 3 / 0 / 0 |
| `var(--ink-shadow)` | 2 / 0 / 0 |
| `var(--card-shadow)` | 0 / 1 / 1 |
| `0 0 0 1px var(--agent), var(--card-shadow)` | 0 / 0 / 2 |
| `var(--rim), var(--view-shadow)` (liquid pane) | 1 |
| `var(--view-shadow)` | 1 |
| singles: tooltip, switch knob, seg pressed, swatch ring | |

Elevation levels as tokens:

1. card (`--card-shadow`)
2. view (`--view-shadow`)
3. pop (`--pop-shadow`)
4. ink (`--ink-shadow`)
5. glow (accent)

Every one has a 1px hairline ring in its first layer (a "ring + soft drop" recipe).

### 2.9 Blur and material recipes

- **Classic**: `.pane-body` is opaque `--ground` + `--view-shadow`. Floating cards (hidden sidebar, zen bar) use `--mat-regular` + `--blur` + `--pop-shadow`.
- **Liquid Glass** (`.win[data-material="liquid"]`):
  - The window background adds accent, agent and accent radial colour washes at 30%/22%/22% above the tint gradients.
  - `.pane-body` = `color-mix(--ground 84%, transparent)` + `--blur` + `--rim, --view-shadow`.
  - `.bar .field`, `.search-pill` and `.bar .chip` get `--blur`.
  - The hidden sidebar uses `--glass`.
- `--blur` is used 5 / 1 / 0 times. The scrim uses `blur(3px)` once.
- Window background: `--grain` + 3 radials over `--desk`:
  - `95% 75% at 0% 0%` tint-a
  - `80% 70% at 100% 0%` tint-b
  - `100% 80% at 55% 100%` tint-c
  - each fading to transparent at 72%

### 2.10 Motion

- Durations: `--fast` 140ms (most used, mostly with `--ease`), `--base` 220ms (opacity), `--slow` 340ms (max-width, transform, tooltip pop).
- Easings: `--ease`, `--spring` (pop, switch, grip).
- Keyframes: `pop`, `fade`, `slide`, `pulse`, `spin`, `br-slide`, `agflash`.
  - pop: `--slow`/`--base` `--spring`, or `--fast --ease` in the browser suggestion list.
  - fade: `--base`/`--fast`.
  - slide: `--slow --ease`.
  - pulse: 1.4s ease-in-out infinite (agent uses 1s).
  - spin: .9s linear infinite.
  - br-slide: 1.1s `--ease` infinite.
  - agflash: 1.2s.
- Agent CSS has no `transition:` declarations.
- Reduced motion: `@media (prefers-reduced-motion)` and `:root[data-motion="reduce"]` set 1ms.
- Opacity values: 1, 0, .5, .55, .35, .45, .3, .4, .6, .85.

## 3. Chrome anatomy

### 3.1 Window (`ui/mock/index.html`)

**[V]**
```
a.skip
div.win#win[data-side]
  .lights (3 <i>, 12px dots, 8px gap, left 16px; hover #ff5f57/#febc2e/#28c840)
  .edge#edge
  aside.side#side
  main.stage#stage[tabindex=-1]
div#layers   (z 100)
div#toasts[role=status][aria-live=polite]  (z 200)
```

Script order: shell.js, browser.js, agent.js. The HTML default is `data-side="hidden"`, but the prefs default is `side:"full"` (shell.js:295).

### 3.2 Sidebar (`renderSide`, shell.js:516-535)

DOM: `.side-top` (hide-sidebar icon-btn, absolute, left 76px, row-reverse) → workspace `.item` (layers icon, name, chevron) → `.item.search-pill` (kbd ⌘K) → `.side-slot` (focused app's `.side-app`, with `.side-h` headings) → `.side-apps` (wrapped 34px tiles, top hairline; pinned `.item`s + "All apps") → `.side-foot` (account `.item`, inbox icon-btn, settings icon-btn).

| Mode | Attribute | Behaviour [V, mock.css] |
|---|---|---|
| **full** | `data-side="full"` | 256px wide. Padding `bar-h 8px 10px 10px`, gap 6px. `.item[aria-current=true]` gets `--strip-on` + strip-edge inset + a small shadow. |
| **rail** | `data-side="rail"` | 68px. 40px icon-only items, radius `--r-lg`. `.lbl`, `.kbd`, `.side-slot`, `.side-h` hidden. The active pinned app is a solid accent tile with `--glow`. First pane's bar padding-left 20px. |
| **hidden** | `data-side="hidden"` | The sidebar is a floating card: absolute, inset `6px auto 6px 6px`, radius `--r-2xl`, `--mat-regular` + `--blur` + `--pop-shadow`, `translateX(calc(-100% - 28px))`, transition `--slow --ease`. Active item uses `--sel`. Stage gets left padding `--gap`. |
| **hidden + peek** | `#win.peek` | Transform removed. `#edge` (8px, from top `--bar-h`, hidden unless side is hidden) `mouseenter` peeks. Side `mouseleave` calls `unpeekSoon` (300ms). Stage `mousedown` unpeeks. Command `peek` is bound to mod+alt+\ (shell.js ~799-802). |

### 3.3 Stage, panes and grips

- **[V]** `.stage` has padding `0 var(--gap) var(--gap) 0` and `[data-panes=N]` with N = 1..3 (`setPanes`).
- `.pane` has `container: pane / inline-size` and `[data-app=id]`. `.pane.focused` marks the focused pane.
- `.pane-body` has `--ground`, `--r-view`, `--view-shadow` and `isolation:isolate`.
- `.grip` is the gap between cards, with `cursor: col-resize`. Its `::after` is a 4×36px handle that grows to 56px and turns accent on `.drag`. Resize is clamped to 18%-82%, with keyboard arrows.
- Unfocused panes in a split get `.bar` opacity .55 unless hovered or focused.

### 3.4 Top strip (`makePane`, shell.js:344+)

`section.pane` > `.bar-hot` (hover zone) + `header.bar` (44px) + `.pane-body`.

`.bar` children:

- `.bar-grip`: the sidebar handle icon-btn. Shown only in the first pane when the sidebar is hidden.
- `.bar-cap`:
  - `.bar-l`: `.lead` (22px accent-filled app icon with `--glow`; `.lbl` and `.chev` expand on bar hover, max-width 150px/14px) + `.bar-nav`.
  - `.bar-sep` (display:none).
  - `.bar-field`: width `clamp(200px, 40cqi, 460px)`, growing to `clamp(240px, 52cqi, 600px)` on focus-within. `.bar .field` is `--strip` + `--strip-edge`.
  - `.bar-r`: app `.bar-chips`, shell `.bar-chips`, `.bar-actions`, `.more` icon-btn.
- **`.quiet`** elements are opacity 0 and collapse until the bar is hovered, focused or has an expanded child. They are always visible under `@media (hover:none)`.
- **Container query** `@container pane (max-width:720px)`: drops the lead label and chevron, shrinks the field, and shrinks chips with icons to icon-only. At 520px the field flexes.
- **Zen** (`#win.zen`): the bar becomes an absolute floating card (radius `--r-lg`, `--mat-regular` + `--blur` + `--pop-shadow`). It is hidden by `translateY(calc(-100% - 24px))` until `.bar-hot` or the bar is hovered, focused or `aria-expanded`. The stage gets top padding `--gap`. Lights are hidden when the sidebar is hidden.

The app ctx (`mount`, shell.js) exposes: pane, body, nav, field, chips, actions, side, args, setTitle, setMenu, onArgs, onCleanup, isFocused.

### 3.5 Shell chips (`renderShellChips`, shell.js:544-558)

Last pane only: activity `chip.agent` with `.pulse`; Presenting `chip.accent`; Quiet/DND chip; inbox bell icon-btn with `.dot`.

### 3.6 Tabs (browser.js)

- **In sidebar slot** (`tabList`, browser.js:653-719): `.br-tabs.hover-host` > `.br-th` (header "Tabs" with quiet new-tab and options buttons), `.br-pins` (38×32 `.br-pin`), `.item.br-tab` (favicon `.br-fav`, `.lbl`, markers `.br-mark`, quiet close button), group heads `.item.br-grp` with `.br-dot` (colour `var(--${g.color})`) and `.br-ind` children, snoozed rows with `.br-sn`.
  - `GROUP_COLORS = ["accent","ok","warn","agent","danger"]` (browser.js:14).
  - Row states: `aria-current`, `.sleep` (opacity .6), `.drop` (`inset 0 2px 0 accent`), draggable.
- **In-pane strip** (`.br-tabstrip`, 30px; `.br-st` tabs). Setting `strip: "auto"|"always"|"never"` (browser.js:97, UI 1217). Auto shows it only when `prefs.side === "rail"`.
- Pane body order (browser.js:1034): `slots.strip, slots.strips, scrollEl, slots.dev`. `.br-strips` holds `.br-s` info strips (`.agent`, `.bad`). `.br-scroll` holds the page. `.br-devwrap` is the 240px dev panel.
- Address: `.br-omni` > `.field.br-field` (`.br-lock` + `input.br-input`) + `.br-sugg` listbox (`.br-sg`, `.br-hints`). `.br-load` is a 2px loading bar appended to the bar.

### 3.7 Agent view (agent.js:737+)

- ctx.nav is back, ctx.field is `.ag-ftitle`, plus chips and actions.
- ctx.side holds `.ag-side.hover-host` > `.ag-sh`, `.input.ag-search`, `.ag-list.scroll`.
- Body: `.ag-root` (container-type inline-size) > `.ag-main` (`.ag-banners`, `.ag-scroll.scroll` > `.ag-col`, `.ag-dock`) + `.ag-insp` (340px; an absolute overlay under 760px container width). Page mode: `.ag-page`/`.ag-pg`.

### 3.8 Overlays (`#layers`, shell.js layers API)

API: `pushLayer, menu, contextMenu, popover, dialog, confirm, prompt, sheet, toast, showTip, palette, switcher`.

| Layer | Class | Anatomy / states [V] |
|---|---|---|
| Layer root | `.layer` | `#layers` z 100. `.layer.scrim` is centred, with scrim + `blur(3px)`. `.top` aligns to start with padding-top 13vh. `.right` stretches to the end with padding `--gap`. |
| Menu | `.menu` | min 220 / max 360, padding 5. `.mi` rows (`.hot`, `.danger`, disabled, `.check`, `.hint`), `.mh` headings, `hr`. |
| Popover | `.pop` | padding 12, min 240. |
| Dialog | `.dialog` | 460px, radius `--r-2xl`, `--raised`, header/body/footer. |
| Sheet | `.sheet` | 440px right drawer, radius `--r-xl`, 54px header. `.set-row` rows. |
| Palette (ink) | `.palette` | 640px, radius 16, 54px query row, `.scope` tabs with `b` counts and an accent underline, `.list`, `.item` 42px with `.glyph` 28px (accent when `.hot`), 40px footer. |
| Switcher (ink) | `.tiles` / `.tile` | grid minmax(92px), glyph 44px radius 13. |
| Toast (ink) | `#toasts`, `.toast` | fixed top `bar-h + 10px`, z 200, min 40px, with action button. |
| Tooltip (ink) | `.tip` | z 300. |
| Empty | `.empty` | 60px glyph, radius 18. |

Keyframes `pop`, `fade` and `slide` animate these.

## 4. Settings model

**[V]** `prefs` default (shell.js:295): `{ theme:"auto", tint:"lilac", scale:1, material:"classic", side:"full", zen:false, motion:true, dnd:false, presenting:false, workspace:"Personal", sideLayout:"Browser", pinned:[…6 apps], recent:[], flags:{} }`. A migration at ~296 resets prefs where `look !== 2`.

| Setting | UI (shell.js:680-690) | Values | Output (`applyPrefs`, ~731-740) |
|---|---|---|---|
| theme | Appearance → Theme | auto / light / dark | `html.dark` class (auto follows the OS) |
| tint | swatches | lilac / peach / mint / sky / graphite | `html[data-tint]` |
| scale | Text size | .9 / 1 / 1.15 / 1.3 (Small / Default / Large / Larger) | `html` inline `--text-scale` |
| material | Material | classic / liquid | `#win[data-material]` |
| side | Sidebar | hidden / rail / full | `#win[data-side]` |
| zen | Focus mode | bool | `#win.zen` |
| motion | Motion | bool | `html[data-motion="full"\|"reduce"]` |
| peek | transient, not stored | bool | `#win.peek` |
| sideLayout | Sidebar layout | Browser / Day / Stacks / Tab Zero / Sites (`SIDE_LAYOUTS`, shell.js:299) | **none** |
| workspace | Workspace menu | Personal / Local (`WORKSPACES`, shell.js:298) | label only |
| panes | Views menu | 1 / 2 / 3 | `.stage[data-panes]` |
| dnd, presenting | shell menu | bool | chips only |
| flags | General, Notifications, Voice, Workspace, System, Privacy and security | `simple()` rows | stored only |
| browser `strip` | Browser settings | auto / always / never | in-pane tab strip visibility |

- **[V]** `sideLayout` appears only at shell.js lines 295, 485 and 686. It is stored but has no visual effect.
- **[I]** The five layouts are placeholders for sidebar variants that are not built.
- Shell menu (shell.js:474-509) also exposes the sidebar, views, presenting and DND.

## 5. Component inventory

| Component | Classes | Variants / states |
|---|---|---|
| Icon button | `.icon-btn` | 30px, radius `--r-md`, muted. Hover, pressed, disabled (.35), `:has(b)` count, `.dot` badge, `.quiet` |
| Button | `.btn` | primary (accent + glow), danger, agent, ghost, `.sm` (26px). 32px |
| Field / input | `.field`, `.input`, `textarea.input`, `select.input` | 34px. `--wash` + `--ring`. Focus `0 0 0 1.5px accent, 0 0 0 4px sel`. In the bar: `--strip` |
| Search pill | `.search-pill` | sidebar search with `.kbd` |
| Chip | `.chip` | 26px. agent, ok, danger, accent, line. Icon-only under container 720px |
| Badge | `.badge`, `.dot` | 17px, red |
| Kbd | `.kbd` | |
| Pulse / spinner | `.pulse`, `.spin` | |
| Toggle | `.switch` | 36×22, spring easing |
| Segmented | `.seg` | pressed state |
| Swatch | `.swatches`, `.swatch` | 24px, 5 tint gradients (hard-coded gradient pairs) |
| List row | `.item` | 32px. `aria-current`, `.hot`. Rail and hidden variants. Palette variant is 42px |
| Menu | `.menu`, `.mi`, `.mh`, `hr` | `.hot`, `.danger`, disabled, `.check`, `.hint` |
| Popover | `.pop` | |
| Dialog | `.dialog` | header/body/footer |
| Sheet | `.sheet`, `.set-row` | right drawer |
| Palette | `.palette`, `.scope`, `.glyph` | ink |
| Switcher | `.tiles`, `.tile` | ink |
| Toast | `.toast` | ink, with action |
| Tooltip | `.tip` | ink |
| Empty state | `.empty` | |
| Pane chrome | `.bar`, `.lead`, `.bar-field`, `.grip` | zen, quiet, container collapse |
| Browser | `.br-tab`, `.br-pin`, `.br-grp`, `.br-s`, `.br-sugg`, `.br-tabstrip`, `.br-omni`, `.br-load` | `.sleep`, `.drop`, `.agent`, `.bad` |
| Agent | `.ag-bubble`, `.ag-card`, `.ag-box`, `.ag-send`, `.ag-run`, `.ag-pre`, `.ag-hunk`/`.ag-dl.add\|.del`, `.ag-bar`, `.ag-banner`, `.ag-sug`, `.ag-drop`, `.ag-meter`, `.ag-insp` | agent colour language |

**[I]** `.br-*` and `.ag-*` were skimmed, not exhaustively catalogued. Inline `style:` values in the JS were not tallied.

## 6. Closest existing token in `ui/kit/src/tokens.css`

### 6.1 Properties (section 1)

| Tint | tokens.css | Status |
|---|---|---|
| `--ground`, `--raised`, `--wash`, `--desk`, `--side` | same names | Equivalent role. Values differ (kit `--desk #e9e9ea`, `--ground #fafafb`) |
| `--ink`, `--ink2`, `--muted`, `--faint`, `--line`, `--hair`, `--hover`, `--press`, `--sel` | same names | Equivalent |
| `--accent`, `--on-accent` | same names | Kit `--accent` is `var(--sys-accent)` (system accent), so a per-theme accent goes through the pack |
| `--link`, `--badge-red`, `--agent`, `--agent-wash`, `--ok`, `--warn`, `--danger` and their `-wash` | same names | Equivalent. Kit adds `-ink` and `-line` variants |
| `--mat-regular` | same name | Equivalent role, different recipe (kit adds `--mat-regular-filter` and `--mat-rim`) |
| `--glass` | `--float-bg` / liquid overrides | Partial |
| `--blur` | same name | Kit is `blur(26px) saturate(1.7)`. Tint is 24px / 1.6 |
| `--card-shadow`, `--pop-shadow` | same names | Equivalent role. Recipes differ |
| `--view-shadow` | `--canvas-shadow` | Closest |
| `--scrim` | same name | Equivalent |
| `--sans`, `--mono`, `--text-scale` | same names | Same stacks and semantics |
| `--fs-*` | same names | Names match, values differ: kit 10.5/11/12/13/14/15/20 vs Tint 10.5/11.5/12.5/14/15/16/22. `--fs-meta`, `--fs-lead`, `--fs-head` mapping needs checking |
| `--lh` | same name | Kit 1.45, Tint 1.5 |
| `--r-xs..--r-2xl` | same names | Kit 4/6/8/10/12/14, Tint 6/8/10/12/14/18. Packs scale radii with one multiplier (`RADII`, themePack.ts) |
| `--row`, `--hit`, `--icon-hit`, `--field-h`, `--menu-row` | same names | Kit 28/28/26/30/24, Tint 32/32/30/34/32. Kit has coarse-pointer overrides |
| `--ease` | same name | Identical `cubic-bezier(.2,.8,.2,1)` |
| `--spring` | `--ease-pop` | Kit `(.3,1.2,.5,1)`, Tint `(.3,1.4,.5,1)` |
| `--fast/--base/--slow` | `--dur-fast/-base/-layout/-enter/-exit` | Kit 70/100/140/170/100ms vs Tint 140/220/340ms. Different scale |
| `--gap` | `--sp-*` | `--sp-2` = 8px. Not a token role |
| `--tint-a/b/c`, `--grain`, `--strip`, `--strip-on`, `--strip-edge`, `--glow`, `--rim`, `--ink-*`, `--accent-lite`, `--on-lite`, `--bar-h`, `--sbw`, `--rail`, `--dock-h`, `--dock-btn`, `--r-view` | | **No equivalent** (grep of `ui/kit/src`) |
| `--rim` | `--mat-rim` | Different recipe |

Motion attribute: tokens.css uses `data-motion="reduced"` (24 hits). Tint uses `"reduce"`. **Mismatch.**

### 6.2 Scales (section 2)

- Font sizes, weights, families: see 6.1. Weights have no kit tokens in Tint (literal 500/600).
- Radii: tokens exist, values differ.
- Spacing: kit `--sp-1..--sp-12` = 4/8/12/16/20/24/32/40/48. Tint uses a 2px base, so it **does not map** (6, 10, 14, 18 are off the kit grid).
- Shadows: see 6.1.
- Blur/material: kit has `--mat-thin/-regular/-chrome` with filters. Tint's two-mode switch (classic/liquid) is similar to the kit's liquid overrides (tokens.css:146-166), which set `--desk/--side/--ground` to transparent and `--raised/--wash/--field` to translucent. Tint instead keeps `--ground` and mixes it at 84%. **No exact equivalent.**
- Motion: see 6.1.

### 6.3 Chrome (section 3)

No equivalent for sidebar widths, rail, hidden-peek, tint wash, zen bar, or container-query bar collapse in tokens. Layout is controlled by the theme pack layout enums: sidebar full|rail|hidden (**matches Tint's 3 modes**), density comfortable|compact, switcher side|dock|island|strip|fan, field top|bottom|island, working pill|dot|banner|mark, lists drawer|card|shelf, narrow drawer|sheet|strip (`themePack.ts`). Tint's concepts of peek, zen and container collapse are not in those enums. **[I]**

## 7. What the design system must provide for Tint to be expressible as a theme

Current theme pack (`ui/shell/src/state/themePack.ts`, 460 lines): `ThemePack { id, name, material: "solid"|"any", radius (≤1.5), layout, style, light, dark }`. `PackPalette { ground, raised, raised2, desk, side, wash, field, ink, ink2, muted, faint, accent|null, onAccent|null, x }`.

- `x` keys must match `^x-[a-z][a-z0-9-]{0,30}$`, max 24.
- Required: ground, raised, ink, muted, faint.
- Colours must be plain hex. Contrast minimums: text 4.5, marks 3.
- The tier-3 `style` stylesheet is sanitised (`sanitizePackStyle`).

Tint needs more than the palette can carry (an accent family per tint, gradients, alpha colours), so the design system must provide:

### 7.1 Tokens

1. **Tint wash set**: `tint-a/b/c`, `desk`, `grain`, and a window-background recipe (3 radials + grain). Light and dark values per tint. A **tint axis** is orthogonal to light/dark, so the theme data shape needs `variants[tint][mode]`.
2. **Accent family per tint**: `accent`, `on-accent`, `accent-lite`, `on-lite`, `link`, with derived `sel`, `glow`. The pack's single `accent` is not enough.
3. **Three surface tiers**: tint, card, ink. Ink tier tokens: `ink-bg/fg/fg2/dim/faint/hover/press/line/shadow`, plus a **scoped remap** class (a primitive for "inverted surface") that works for `.palette`, `.toast`, `.tip`, and ideally any dark-in-light element.
4. **Control-on-tint tokens**: `strip`, `strip-on`, `strip-edge`.
5. **Alpha-capable colours**: `hover/press/line/hair/scrim/*-wash`. The pack validator forbids transparency on the standard keys (only `x-*` allow alpha), so alpha tokens must be derived or allowed.
6. **Elevation**: `card`, `view`, `pop`, `ink`, `glow`, `ring`, `rim` shadow recipes, per mode.
7. **Materials**: `mat-regular`, `glass`, `blur`, and a liquid recipe that includes a colour wash layer (accent/agent) and a pane-body mix at 84%.
8. **Type**: sizes 10.5/11.5/12.5/14/15/16/22 (the kit's differ), `lh` 1.5, weights 400/500/600, letter-spacing values.
9. **Radii**: a 6/8/10/12/14/18 set, plus `r-view`. Radii are currently scaled by a single multiplier (a pack cannot yield 6→18 from the kit's 4→14 scale exactly).
10. **Sizes**: `row/hit` 32, `icon-hit` 30, `field-h` 34, `menu-row` 32, `bar-h` 44, `sbw` 256, `rail` 68, `gap` 8, `dock-h/btn`.
11. **Motion**: durations 140/220/340ms, `ease`, `spring` (1.4 overshoot), and reduced-motion attribute naming unified (`reduce` vs `reduced`).
12. **Status**: `agent`, `warn`, `ok`, `danger`, `badge-red`, with `-wash` variants.
13. **Spacing**: a documented scale that either adopts a 2px base or normalises Tint's 6/10/14/18 values.

### 7.2 Chrome slots and variants

1. **Window**: tint background layer + grain; traffic-light slot (`.lights`).
2. **Sidebar**: full / rail / hidden (floating card) with **peek**, an edge hover zone and an unpeek delay. Sidebar slots: top (hide button), workspace, search pill, app-specific `side` slot, pinned apps, footer.
3. **Strip** (44px) with slots: grip, lead (app icon + collapsing label), nav, field, chips, shell chips, actions, more. Behaviours: **quiet** (reveal on hover/focus), **container-query collapse** (720/520px), unfocused-pane dimming.
4. **Zen** variant: the strip becomes a floating drop-down card, revealed by a hot zone.
5. **Stage**: 1-3 panes of card surfaces with gutters (`grip`) that resize 18-82% with keyboard support. Card radius `r-view`.
6. **Tabs**: sidebar tab list with pins, groups, snoozed rows, or an in-pane strip (`auto|always|never`, with auto tied to the sidebar being a rail).
7. **Overlay classes**: scrim layer (centred / top / right), menu, popover, dialog, sheet, ink palette, switcher, toast, tooltip, empty state.
8. **Material mode** (`classic|liquid`) as an independent axis.

### 7.3 Component variants

1. Buttons: primary (with glow), danger, agent, ghost, sm.
2. Icon button: count and dot variants, `quiet`.
3. Chip: agent, ok, danger, accent, line; an icon-only collapse mode.
4. Field: bar variant (strip fill) vs. standard (wash + ring); focus ring `1.5px accent + 4px sel`.
5. Row `.item`: current, hot, rail, palette sizes.
6. Menu rows: hot, danger, check, hint; heading; separator.
7. Switch, segmented control, tint swatch picker.
8. Ink variants of palette list, toast action and tooltip.
9. Badge, kbd, pulse, spinner.
10. Agent-colour surfaces (bubble, card, send button, focus ring in the agent colour).

## 8. Unverified or open

- Per-workspace tint: not implemented (only a CSS comment).
- `sideLayout`: no effect found in any of the four files (grep).
- Dark-mode `accent-lite`/`on-lite` behaviour is inferred from the CSS cascade, not tested in a browser.
- `.item.hot` use in the sidebar (as opposed to palette lists) not verified.
- `.br-*` / `.ag-*` page-level components, and JS inline `style:` values, are not exhaustively catalogued.
- Other themes' `theme.json`, `TOKEN-MAP.md`, `GAPS.md`, `THEME-FORMAT.md` and `themes/themes.js` were not read, so cross-theme comparisons are not made here.
- `themePack.ts` `surfaces()` and `radii()` details were read only in part.
- Some line citations are block ranges, not single lines.
