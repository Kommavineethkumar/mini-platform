# Mini theme system and the MAIN theme: token map

Source: `/Users/vineeth-14679-t/Documents/Vinny/projects/mini-platform-channels` (git branch `main`, HEAD `ff7927285`, read-only).
Paths below are relative to that root. "tokens.css" = `ui/kit/src/tokens.css` (1068 lines, read in full). Nothing was rendered or run; every value is read from source, contrasts are computed by me from the hex values (WCAG 2 formula).
marked.dev was not consulted (outside this task).

---------------------------------------------------------------------------
## 1. What the "main Mini theme" is

**It is "Mini" in the UI picker: no theme pack, frame `classic`, no chrome material, Classic look (not Liquid Glass), theme = System (light or dark).** There is no pack called "Classic" or "Default" in the file tree; it is the absence of a pack, and the kit's `:root` / `.dark` blocks are the theme.

Evidence:
- Pack picker: `ui/shell/src/pages/settings/ThemePacks.tsx:15` `NO_PACK = ""`, option `{ value: NO_PACK, label: "Mini" }` (line ~55), then the 9 built-in packs.
- Stored choice: `ui/shell/src/state/themePack.ts:513,526-531` `PACK_LS = "mini.themePack"`; `readChoice()` returns `null` unless a valid pack id is stored; `themePackPref = signal(readChoice())`. Comment l.515-516: "The chosen pack's id, or null for Mini's own colours."
- Frame: `themePack.ts:583-587` `packFrame` returns `"classic"` when no pack is chosen ("Mini's own drawing"). `PACK_FRAMES` = classic, lamp, ruler, leaf, wall, poster, island, dial, sheet, tint (`state/frameOptions.ts:6`). `FRAME_OPTIONS.classic = {}` (no options).
- Nothing picks a pack automatically: `switchPack` (state/themeWipeShell.ts:56) is only called from Settings > Theme pack, the theme gallery (pages/themes/index.tsx:54) and BackdropEditor. No first-run code writes `mini.themePack` (grep of `themePackPref.value =` and `switchPack(` found only those callers).
- First paint without a pack: `ui/shell/index.html:24-34` only injects pack CSS when `localStorage["mini.themePack"]` is a string; otherwise `:root`/`.dark` of tokens.css paint. `ui/shell/src/firstPaint.browser.mjs:23` names the Classic first-frame pixels: `{ light: [242,242,243], dark: [17,17,18] }` = `--side` (#f2f2f3 / #111112).
- Theme (light/dark): `state/store.ts:212` `themePref = ls.get("mini.theme", "system")`; `resolvedTheme` follows `prefers-color-scheme` when "system" (l.218). `<html class="mini">` + `class="dark"` toggled (store.ts:2071; index.html:12-16). tokens.css line 4: "Light is the default; add class dark on html for dark."
- Materials (two different axes, both off by default):
  - Chrome material (Paper / Slate / Linen / photo): `data-chrome-material`, gated by lab `labs.materials` (`state/labs.ts:660-664`, off by default; `state/materialsStore.ts:21-25`: `wornMaterial` is "none" when the lab is off; default choice `EMPTY_STATE`). Tokens at tokens.css:132-156, rules at `ui/shell/src/frame/materials.css`.
  - Look: Classic vs Liquid Glass. `state/glass.ts:37-39` `GLASS_DEFAULTS.look = "classic"`; Liquid Glass writes `data-material="liquid"` on the root only when picked AND the host can draw glass AND no reduce-transparency/battery saver (`glass.ts effectiveLook`).
  - Note the naming trap: `data-material="liquid"` is the Look; `data-chrome-material` is Paper/Slate/Linen; and a pack's JSON field `material: "solid"|"any"` is a third thing (does the pack keep its surfaces under Liquid Glass).
- Other defaults (`state/appearanceSettings.ts:68-111`): accent "system", density "comfortable", transparency "system", contrast "system", targets "default", colorFilter "none". Motion pref "system" (`ui/kit/src/motion.ts:18-20`). Sidebar tint "clear" (`state/store.ts:238`). Built-in Look "Default" = theme system, accent system, comfortable, text size default, motion system, tint clear (`state/appearance.ts:236`).
- Native desktop: the host adds classes `mini-desktop`, `mini-<platform>` and (when the window is glass) `mini-vibrant` to `<html>` before first paint (`crates/mini-desktop/src/scripts.rs:165-171`). `data-platform="mac|ios|windows|linux|android|other"` and `data-pointer` come from `ui/kit/src/platform.ts:2-6,109-116`.

---------------------------------------------------------------------------
## 2. Concrete token values of the main theme (tokens.css)

### 2.1 Surfaces / planes (light `:root, .mini` l.23-85; dark `.dark, .mini.dark` l.88-131)

| Token | Light | Dark | Role |
|---|---|---|---|
| `--desk` | #e9e9ea | #050505 | deepest backdrop |
| `--side` | #f2f2f3 | #111112 | the continuous plane: sidebar, top band, gutter around panes (`.shell{background:var(--side)}` styles.css:15) |
| `--ground` | #fafafb | #0c0c0e | pane/page ground (`body`, `.pane`) |
| `--field` | #ffffff | #18181b | inputs |
| `--raised` | #ffffff | #18181b | cards, switcher thumb |
| `--raised2` | #fbfbfc | #1d1d21 | hover raise |
| `--wash` | #f4f4f6 | #121215 | subtle fills |
| `--pill` | #ffffff | #1a1a1e | button / island fill |
| `--pop` | #ffffff | #1c1c20 | popovers, menus (opaque form) |
| `--sheet` | #ffffff | #141417 | dialogs, sheets |
| `--term-bg` | #fbfbfb | #0a0a0b | terminal |
| `--ground-solid`, `--cover` | = `--ground` (tokens.css:160) | | stay solid under Liquid Glass |

Layering in Classic: window plane `--side` -> panes `--ground` with a hairline-ring shadow. Dark is "layered near-blacks" (comment l.87, "Nightshift obsidian").

### 2.2 Ink levels

| Token | Light | Dark | Contrast I computed |
|---|---|---|---|
| `--ink` | #111216 | #f5f5f7 | 17.9:1 on ground (L); 17.3:1 on side (D) |
| `--ink2` | #24262d | #e4e4ea | near-ink (note: the mock's `--m-ink2` maps to `--muted`, not this; TOKEN-MAP.md l.15) |
| `--muted` | #545663 | #b0b0bc | 6.5:1 on side (L); 8.8:1 on side (D) |
| `--faint` | #636572 | #868693 | 5.16:1 on side (L); 4.93:1 on raised (D) |
| `--link` | #1f5fd1 | #7aa7ff | |
| `--ink-fill` / `--on-ink` | #111216 / #fff | #f5f5f7 / #111216 | inverted chip |

### 2.3 Hairlines, fills, selection
- Hairlines (alpha black/white, so they follow any ground): `--hair` rgba(0,0,0,.10) / rgba(255,255,255,.095); `--hair2` .16 / .145; `--hair3` .24 / .21. `--line`/`--line-2` = same as hair/hair2.
- `--sel` .06 / .085; `--hover` .035 / .045; `--press` .065 / .075; `--fill` .035 / .045; `--fill2` .055 / .075.
- Strong selection pill (sidebar): `--sel-strong` .08 / .115, `--sel-strong-line` .11 / .135; `--focus-line` .14 / .20.
- `--highlight` (inset top rim) rgba(255,255,255,.75) / (255,255,255,.065).
- Scrims: `--scrim` rgba(255,255,255,.55) / rgba(0,0,0,.45); `--scrim-dark` rgba(20,20,22,.24) / rgba(0,0,0,.5).

### 2.4 Accent handling
- `--accent: var(--sys-accent)`; `--sys-accent` default `#007aff` (light) / `#0a84ff` (dark) (tokens.css:429,436), replaced by the OS accent where the engine has it: `AccentColor` or `-apple-system-control-accent` (l.437-438), then re-derived through `oklch(from ... min(l, var(--accent-mark-max,1)) ...)` so a pack can bound it (l.444-455).
- Focus ring `--focus-ring = --sys-accent`, solid 2 px, offset 1 px (`:focus-visible` l.337); capped at OKLab L .59 light / floored .6 dark when the accent would fall under 3:1 (l.456-463). Controls use `outline: 2px solid var(--focus-ring); outline-offset: 2px` (l.777).
- Text on accent: `--on-accent` white by default, computed to black when accent luminance > .5 (l.481-493). `--accent-fill` = accent deepened to luminance .175 when white needs it (white on #007aff is 4.02:1 by my calc, so it becomes ~#0071ec per the comment l.471). `--accent-text` = accent at OKLab L <= .43 (light) / >= .73 (dark), l.478-495. Pure accent (3:1) is for marks/rings; `--accent-fill` for fills carrying text.
- The user can pick an accent in Settings: blue #0a63d6/#2a6fe3, violet #7c3fd6/#8750e3, pink #c4246e/#cc3579, red #d0281f/#d63a30, orange #b04a00/#c2570a, green #1a7a35/#23833c, graphite #5c5f66/#6e7179 (`state/appearance.ts:30-39`); set as `data-accent` on `<html>`.
- Menu/palette hover and selected rows use `--accent-fill` + `--on-accent` (tokens.css:568, native.css pal-item) i.e. an NSMenu-style solid accent highlight. Primary button: `--accent-fill` bg, inset 1px white .18 highlight + .5px ring + `0 1px 2px` shadow (l.363).
- Semantic hues (not the accent): agent orange `#db660f` (ink `#9a4508`) / `#ff7a45`; progress blue `#2f6fe4` / `#6c98f8`; ok `#178542` / `#4ade80`; warn ink `#7f5300` / `#f2c14e`; danger `#cc292e` / `#ff706b`; private `#7047d6` / `#a98bff`; mark pink `#e0306b` / `#ff5c93`; badge red `#d92d20` / `#ff453a`.

### 2.5 Radii (tokens.css:238-241)
`--r-2xs` 2, `--r-xs` 4, `--r-sm` 6, `--r-md` 8, `--r-lg` 10, `--r-xl` 12, `--r-2xl` 14, `--r-3xl` 16, `--r-round` 50%, `--r-pill` 999px.
Used: menu 8 (`.mini-menu` r-md, l.543), menu row 4 (r-xs, l.558), dialog 14 (r-2xl), sheet 12, toast 12, card 12, input 8, segmented 8 / thumb 6, `.btn` **7px literal** (l.362), `.btn.sm` 6, `.btn.lg` 8, chip 6, palette 16 (`--r-3xl`, styles.css:223), **pane 11px literal** (tokens.css:360 and styles.css:145), sidebar row **7px literal** (sidebar.css:117), search pill 9px literal (sidebar.css:91). The literals do not scale with a pack's `radius`.

### 2.6 Shadows / elevation (light | dark)
- `--canvas-shadow` (panes): `0 0 0 .5px rgba(0,0,0,.16), 0 1px 3px rgba(0,0,0,.06)` | `0 0 0 1px rgba(255,255,255,.09), inset 0 1px 0 rgba(255,255,255,.04)`.
- `--card-shadow`: `0 0 0 .5px rgba(0,0,0,.16), 0 1px 2px rgba(0,0,0,.06)` | `0 0 0 1px rgba(255,255,255,.09), inset 0 1px 0 .045`.
- `--pill-shadow`: `0 0 0 .5px rgba(0,0,0,.18), 0 1px 1.5px rgba(0,0,0,.07), inset 0 1px 0 var(--highlight)` | `0 0 0 1px rgba(255,255,255,.10), 0 1px 2px rgba(0,0,0,.5), inset ...`.
- `--hover-shadow`: `0 0 0 .5px .16, 0 2px 6px .07, inset highlight` | `0 0 0 1px .145, 0 2px 8px .5, inset .08`.
- `--pop-shadow` (menus, dialogs, toasts): `0 0 0 .5px rgba(0,0,0,.15), 0 2px 6px rgba(0,0,0,.05), 0 22px 56px -16px rgba(0,0,0,.26)` | `0 0 0 1px rgba(255,255,255,.11), 0 0 0 1.5px rgba(0,0,0,.55), inset highlight, 0 22px 56px -16px rgba(0,0,0,.8)`.
- `--win-shadow` (lifted pane / onboarding card): `... 0 4px 12px .05, 0 30px 70px -20px .28` | `... 0 30px 70px -18px .85`.
- Pattern: 0.5px (light) / 1px (dark) ring instead of border, plus a long soft shadow only on floating things; resting panes have almost no shadow. `docs/research/AURORA_UI_REFERENCE.md` is cited as the recipe source (tokens.css:1-4); not read.
- Focused pane: `0 0 0 1px var(--hair3), 0 1px 3px color-mix(ink 6%)` (styles.css:146).

### 2.7 Materials and blur
- `--mat-thin` rgba(250,250,252,.94) | rgba(20,20,23,.94); `--mat-regular` .96; `--mat-chrome` .97 (light 250,250,252 / dark 20,20,23). Filters: thin `blur(14px) saturate(1.5)`, regular `blur(16px) saturate(1.6)`, chrome `blur(12px) saturate(1.3)`. `--mat-rim` = `inset 0 1px 0 var(--highlight), inset 0 0 0 .5px rgba(255,255,255,.4)` (light) / `.05` (dark). `--blur: blur(26px) saturate(1.7)`.
- Tints are deliberately near-opaque (94-97%) so text is legible even if no blur is painted (comment l.41-47).
- Nightshift glass: `--ns-glass` rgba(250,250,252,.82) | rgba(14,15,13,.78), filter `blur(16px) saturate(1.4)`; `--ns-composer-bg` .88 | rgba(20,21,24,.82).
- macOS vibrancy: `html.mini-vibrant .shell` paints `color-mix(var(--side) var(--vibrant-floor))` over the native NSVisualEffectView; `--vibrant-floor` = 88% light, 90% dark (tokens.css:28,92; native.css:23-34). Panes on a glass window are transparent with a pane head at `color-mix(--raised 38%, transparent)` (native.css:36-40).
- Overlays lifted over native pages get `color-mix(--pop 94/96/97%)` (native.css:11-17).
- Liquid Glass (opt-in): `data-material="liquid"` sets `--desk/--side/--ground` transparent, `--raised` rgba(255,255,255,.5), `--raised2` .6, `--wash` .3, `--field` .62, `--pill` .66 (light); .06/.085/.035/.07/.1 white (dark); `--muted` #36373f / #d1d1d8 etc. (tokens.css:182-201). Tint floors in `state/glassBridge.ts:59-66`: TINT_FLOOR chrome .76 dark / .72 light, content .78/.74; DENSE .9/.88 and .92/.9; CONTRAST .82/.8.

### 2.8 Type scale and fonts
- `--sans: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif` (tokens.css:211), `--font` and `--font-display` alias it. **The default face is the OS system font**, not Google Sans: `ui/kit/src/textFont.ts:15-19` `SYSTEM_STACK` is the default; `"google"` (stack `"Google Sans","Product Sans",<system>`) is an explicit opt-in, and `readFont` maps old stored values accordingly (l.41-45). The self-hosted Google Sans / Google Sans Code files (tokens.css:11-20) therefore only apply to `--mono` (`"Google Sans Code", ui-monospace, "SF Mono", "Cascadia Mono", Menlo, Consolas, monospace`, l.214) and to the opt-in choice. The file's header comment (l.6) does not say this; do not assume Google Sans is on screen.
- Sizes (x `--text-scale`, which Settings sets to .9 / 1 / 1.15 / 1.3, l.219-222): micro 10.5, meta 11, sm 12, body 13, title 14, lead 15, lg 16, head 20 (l.223-228). In-component literals also exist: 11.5, 12.5, 13.5 px are used with calc (e.g. `.phead` 12.5, `.chip` 11.5, `.btn.lg` 13.5, dialog `.st` 12.5).
- Weights 400 / 500 / 600 / 700 tokens (l.230), but `.t-head` and dialog titles use literal 650, sidebar selected row 550 (sidebar.css:129).
- Tracking: `--tracking-tight -0.022em`, `--tracking-ui -0.011em`, `--track-body -.004em`; h1 uses tight, h2/h3 ui; `.cap` +.06em uppercase meta (l.289). Line heights: flat 1, tight 1.25, normal 1.45 (body), loose 1.65; sidebar uses 1.32 literal.
- Features: `"kern","liga","calt"`; mono turns liga/calt off + tabular-nums. `-webkit-font-smoothing: antialiased`.

### 2.9 Spacing, density, hit sizes
- Spacing `--sp-1..12` = 4, 8, 12, 16, 20, 24, 32, 40, 48 (l.324) plus half steps `--sp-05` 2, `--sp-15` 6, `--sp-25` 10, `--sp-35` 14 (l.327).
- Mouse (fine) density: `--hit` 28, `--hit-sm` 24, `--hit-lg` 34, `--icon-hit` 26, `--field-h` 30, `--row` 28, `--menu-row` 24, `--seg-h` 24 (l.242-246). Sidebar rows are `max(32px, var(--row))`, search pill the same (sidebar.css:117,91).
- Coarse pointer or `data-pointer="coarse"`: 44 / 40 / 48 / 40, row 40, field 44, menu-row 40, field font >= 16 px (l.264-267).
- Compact (`data-density="compact"` + fine pointer): hit 24, hit-lg 28, icon 24, row 24, field 26 (l.271). `data-targets="large"` is applied by the appearance settings (attr only; I did not find its CSS in tokens.css).
- Shell geometry (styles.css:15-17, 119): `--sbw` 252px full / 68px rail / 0 hidden; `--band-h` 48px top band; panes live in `.main` at `top: var(--band-h); left: var(--sbw)`; seam between panes `PANE_GAP = 1` px (`state/layout.ts:34`), `MIN_PANE = 280`; traffic-light room `--traffic-w` 80, `--traffic-h` 40 (styles.css:9).
- Border widths 1 / 1.5 / 2 / 3 px; opacity steps .4 / .55 / .7 / .9 (l.301-303).

### 2.10 Motion tokens (the part that matters for "how it moves")
- Durations (tokens.css:312-316): `--dur-fast` **70ms**, `--dur-base` **100ms**, `--dur-layout` **140ms**, `--dur-enter` **170ms**, `--dur-exit` 100ms, `--dur-slow` 240ms, loops 1200 / 1600 / 2400ms. **The comment above them (l.308-310) still says 120/150/280/400 ms: stale; the values are what ships.** SPEC.md l.95 confirms the shipped 70/100/100/140/170 versus the slower vision values (120/150/160/280/400).
- Easings: `--ease cubic-bezier(.2,.8,.2,1)`, `--ease-pop (.3,1.2,.5,1)`, `--ease-exit (.4,0,1,1)`, `--ease-in-out (.45,0,.2,1)`, glide `(.45,0,.15,1)`; `--t-glide` 950ms (l.316-319).
- Press: `.btn:active { transform: scale(.97) }`, press 90ms, release `--dur-base` (l.405, 514-515). Menus enter `mini-menu-in` scale .97 + translateY(-2px) over `--dur-fast`; dialogs `mini-pop` .97 over `--dur-layout`; sheets slide `translateX(100%+16px)` over `--dur-layout`; toasts `mini-rise` translateY(12px) scale(.98). `ui/kit/src/motion.css:8` `--motion-pop: .97; --motion-shift: 6px`.
- Three levels + System (docs/design/design-system/motion.md:26-39): Full (everything), Reduced (fades only; `data-motion="reduced"`; durations `--dur-layout` 1ms, `--dur-enter/base` 90ms, tokens.css:333), Off (`data-motion="reduced" data-motion-off`; motion.css:`--dur-*` all 1ms). `prefers-reduced-motion` honored unless the person picked Full.
- Frames may retune motion by tokens (motion.md:189-200; only Poster does: `--motion-pop:1; --motion-shift:0px`).

---------------------------------------------------------------------------
## 3. How packs override the main theme (what is main-only vs all-packs)

Mechanism: `ui/shell/src/state/themePack.ts` `themePackCss()` (l.371-410) writes one `<style id="mini-theme-pack">` where every rule is keyed `:root[data-theme-pack="<id>"]` (so it outranks `:root`/`.dark` without `!important`), and `paintPack()` sets `data-theme-pack` and `data-frame` on `<html>` (l.442-462). Boot copies are pre-rendered into `index.html` via `BOOT_PACKS` (index.html:10, 23-33) and cached under `mini.packBoot`.

**What a pack can set** (per mode, hex only; `readPalette` l.111-141): required `ground, raised, ink, muted, faint`; optional `raised2, desk, side, wash, field, accent+on-accent, hair, find+on-find`, up to 24 `x-*` own tokens. Derived when absent: `raised2` = raised mixed 3% to ink; `desk` ground 8% to ink; `side` and `wash` 4%; `field` = raised; `ink2` = ink mixed 8% toward ground (l.131-136). Plus: `radius` 0-1.5 scalar over six radii `xs 4, sm 6, md 8, lg 10, xl 12, 2xl 14` only (l.103, 243-244); `material` solid|any; `layout` (`sidebar` full|rail|hidden, `density`, `working`, `narrow`; sidebar/density applied once when chosen, `state/packLayout.ts`); `frame` + `frameOptions`; `style` (closed CSS dialect, 8 KB, parts sidebar/app/item/topbar/pane/pane-head/palette/..., no position/url/animation, THEME-FORMAT.md:130-139); `backdrop`, `wipe`, `welcome`.
Contrast gate: ink/ink2/muted need 4.5:1 and faint 3:1 on all seven surfaces; accent 3:1 on ground and raised; on-accent 4.5:1 (`checkContrast` l.144-165).

**What a pack does NOT touch** (so it stays Mini's even under a pack): `hair2/hair3`, `--fill*`, `--hover`, `--press`, `--sel*`, `--pill`, `--pop`, `--sheet`, `--scrim*`, all shadows (`--pop-shadow`, `--card-shadow`, `--canvas-shadow`...), `--mat-*`, `--link`, status colors (ok/warn/danger/agent/progress), `--ink-fill`, `--on-ink`, type scale/fonts/tracking, spacing, hit sizes, motion tokens, `--r-2xs`, `--r-3xl`, `--r-pill`, and every literal px (pane 11, .btn 7, sidebar row 7, search pill 9). Confirmed from the rule list in `themePackCss` and SPEC.md:102 ("Roles never settable today"). (SPEC.md:102 predates `find`; `hair` is now settable.)

**Built-in packs** (`ui/shell/src/themes/*/theme.json`, 9 files, all with empty `style`; list order `themePack.ts:469-479`): night (frame lamp, r 1, sidebar rail), shapes (wall, 1.5), spine (ruler, .5), pearl (island, 1.35), dial (dial, .85), pencil (leaf, .35), poster (poster, 0), matte (sheet, 1.5), tint (tint, 1). All `material: "solid"`. Surfaces for light / dark ground: night #eaeff5 / #07080c; matte #f2f2ef / #1e1f21 (side/desk #dcdcd8 / #131415); pearl #eceef2 / #0b0c0e; dial #f4f4f2 / #131314; pencil #f8f3e8 / #252624; poster #fff / #0a0a0a; shapes #fbfaf5 / #0c0d1f; spine #fff / #0b0b0c; tint #fff (side #ece8f8) / #1b1a21 (side #121117). Accents: night #1d4ed8 / #7cc8ff; pearl #16171a / #f1f2f4; tint #5b4bdb / #a99dff; etc. (full list from the JSON read).
Note SPEC.md:124 ("Main ships 7 packs; tint and matte have none") is stale: main ships 9.

**Which edits hit what**
- Edit `ui/kit/src/tokens.css` `:root, .mini` / `.dark, .mini.dark` blocks: changes **Mini (no pack)** for the colors a pack replaces (ground, raised, raised2, desk, side, wash, field, ink, ink2, muted, faint, hair-if-given, accent-if-given) but changes **every pack** for everything a pack does not set (hair2/3, fills, hover/press/sel, pill, pop, sheet, all shadows, materials, status colors, radii 2xs/3xl/pill, type, spacing, hit sizes, motion). This is where "make the shadows / blur / type / motion right" lands for all packs.
- Edit only the seven surface tokens, ink, muted, faint, hair in tokens.css: affects Mini only (every built-in pack and any user pack overrides them; user packs must give ground, raised, ink, muted, faint at least).
- Edit radius scale `--r-xs..--r-2xl` in tokens.css: Mini gets the new px, packs get `new px x pack.radius` (the pack radius multiplies whatever the kit value is, since `radii()` hardcodes the six base px in themePack.ts:103: **that table is a second copy; changing tokens.css radii will NOT change a pack's radii** unless `RADII` in `themePack.ts:103` is changed too). `firstPaint` test compares `--r-md`.
- Edit Classic chrome CSS (`ui/shell/src/styles.css`, `sidebar.css`, `frame/native.css`, `frame/palette.css` etc.): applies to Classic frame only; frames other than classic draw their own chrome (`frame/frames/frames.css:1-3`: every shared frame rule is under `:root[data-frame]:not([data-frame="classic"])`, per-frame CSS under `:root[data-frame="<name>"]`, e.g. `frames/lamp`, `ruler`, `leaf`, `wall`, `poster`, `island`, `dial`, `sheet`, `tint`). But kit-level components (menus, dialogs, toasts, buttons, inputs, toasts, palette tokens) are shared by all frames. Poster additionally overrides motion (motion.md:189-200).
- Edit chrome materials (`--material-*`, `frame/materials.css`): only when lab `labs.materials` is on and a material is chosen; independent of packs (they colour `--chrome-*`).
- Mod packs: `"extends": "night"` only for a person's own packs (THEME-FORMAT.md:185-201).
- Apps (iframes) get a subset through bridge messages `accent`, `contrast`, `pack` (`packTokens`: 6 radii, 7 surfaces, ink, ink2, muted, faint, x-*; themePack.ts:280-289), so a kit change reaches apps only as far as apps load the kit tokens (the host serves its own copy of tokens.css; motion.css comment l.4-6).

---------------------------------------------------------------------------
## 4. Platform and accessibility branches

- **macOS**: system font (SF via `-apple-system`); AccentColor / `-apple-system-control-accent` for the accent; overlay scrollbars kept native (tokens.css:504-507: thin custom scrollbars only where `data-platform != "mac"`); `html.mini-macos` + `.shell.traffic`: the top band / sidebar header reserve 80px for the traffic lights (styles.css:9, 34; titlebar.rs); vibrancy via `html.mini-vibrant` (native.css:23-40; `--vibrant-floor` 88/90%); window-not-key fade `html.mini-inactive` (icons opacity `--inactive-chrome` .55, text .7; native.css:80-89, tokens.css:305); overlays above native pages via `data-overlays-lifted` (native.css:11-17); `.mini-menu` is an NSMenu imitation (24px rows, 8px corners, 5px padding, accent highlight; tokens.css:535-575); `cursor: default` on controls and `user-select: none` on chrome (native.css:20-24; tokens.css:511-513); Settings >Appearance only differs by platform in `appearance.backdrop` (platforms: ["windows"]).
- **Windows**: `"Segoe UI"` in the stack; `html.mini-windows`; the host can also set `mini-vibrant` (`scripts.rs` test at l.982); Mica / Acrylic backdrop is a setting applied at next start (`state/windowBackdrop.ts`, `appearanceSettings.ts:80-84`, env `MINI_WINDOWS_BACKDROP`); pop bar padding differences (`frame/pop.css:17,26`); native title bar kept (no traffic-light room); forced-colors (high contrast themes) block at tokens.css:825-845 maps controls to `ButtonText`/`Highlight`/`Canvas`. I did not read `crates/mini-desktop` Windows code beyond grep.
- **Linux**: `html.mini-linux`; scrollbars thin custom; `themePref "system"` is sent to the host as "system" so WebKitGTK follows GTK (store.ts:221-225); no OS-specific token branch found; font is `system-ui` fallback (`systemFontName` returns null on Linux, textFont.ts:~25). I found no Linux-specific CSS beyond those; not verified at runtime.
- **Touch / phone shell**: `(pointer: coarse)` or `data-pointer="coarse"` sets 44/40/48 targets and 16px field text (tokens.css:264-267); safe-area vars `--safe-*`, `--kb`, `--vvh`; at max-width 560px dialogs become inset cards and sheets become bottom sheets with 16px top radius (l.802-810); toasts honour `--bottom-inset`. Pane reflow: below 2x280px a single pane + `.pane-switch` strip (styles.css:176-182). The separate "phone shell" is lab-gated (`labs.phoneshell`); not read here.
- **Reduce transparency**: three places set every `--mat-*` to the opaque surface (`--mat-thin: var(--pop)`, `--mat-regular: var(--sheet)`, `--mat-chrome: var(--raised)`, rim none, filters none, `--blur: none`, and the `--ns-glass*` set): Mini's `data-transparency="reduced"` or `data-contrast="more"` (tokens.css:748-752); the OS `prefers-reduced-transparency: reduce`, which Mini's `"full"` setting can cancel (l.756-763); and `prefers-contrast: more` / `forced-colors` (l.764-768); plus `@supports not backdrop-filter` (l.769-772). Glass (`mini-vibrant`) also falls back to solid `--side` / `--ground` (native.css:44-67). Liquid Glass also stands down under battery saver (`glass.ts liquidBlocked`).
- **Increase contrast** (`prefers-contrast: more` and `data-contrast="more"`, kept equal by tokens.test.ts): light hair .22 / .32 / .48, `--muted` #3d3f48, `--faint` #5a5c67; dark hair .20 / .30 / .45, `--muted` #c4c6ce, `--faint` #a3a5ae; pill/card/canvas shadows become 1px rings; `.inp` ring `--hair3`; focus outline 3px (tokens.css:849-865). Packs keep their own muted/faint only where stronger (`packContrastMore`, themePack.ts:262-273).
- **Forced colors** (Windows contrast themes): focus ring = `Highlight`, buttons/inputs/pane get 1px `ButtonText` borders, `.btn.primary` uses `Highlight`, switch/check/radio redrawn, scrims transparent (tokens.css:497-503, 825-845).
- **Reduced motion**: see 2.10; three levels at html level (`data-motion`, `data-motion-off`); `prefers-reduced-motion` respected unless "Full" is chosen. Every animated rule needs both forms (motion.md:41-47; `kitMotion.test.ts` fails otherwise).
- **Text scale** .9 / 1 / 1.15 / 1.3 and text font (`mini.textFont`) multiply or replace the sizes/stack; layouts must use min-height not height (comment l.219-222).
- Colour filter greyscale `data-filter="greyscale"`, large targets `data-targets="large"` are set as attributes by `appearanceSettings.ts` (their CSS was not located in the files I read).

---------------------------------------------------------------------------
## 5. Facts that matter for the polish pass

1. Anything tonal that must differ only in the main theme goes in tokens.css `:root` / `.dark` surfaces and inks (pack-overridden everywhere else). Anything about elevation, hover/press states, blur, status colors, type, radii outside the scalar, durations, or hit sizes is shared by every pack.
2. The shadow system is already "hairline ring + long soft shadow + top highlight" in light (0.5px ring) and dark (1px ring, 1px inset highlight); depth is shallow on resting panes.
3. Motion durations ship at 70/100/140/170ms with `cubic-bezier(.2,.8,.2,1)`; comment in tokens.css is stale (120/150/280/400); SPEC.md and motion.md describe slower vision values as a not-adopted option (SPEC.md:95, open question Q1).
4. Literal px bypass tokens in the Classic chrome (pane 11px, `.btn` 7px, sidebar row 7px, search pill 9px, `.phead` min-height `max(36px, var(--hit))`), and pack radius scaling does not reach them; `RADII` in themePack.ts duplicates the kit's six radii.
5. Default font is the OS system font, so on macOS the face is SF, on Windows Segoe UI; Google Sans is opt-in.
6. Contrast margins in the main theme: `--faint` is 5.16:1 on light `--side` and 4.93:1 on dark `--raised`; the default blue is 3.85:1 on light ground (OK as a 3:1 mark, not text); white on the system blue is 4.02:1 so primary button fills use `--accent-fill` (deepened). Lightening `--faint`/`--muted` or the accent will break `tokens.test.ts` / `contrastMatrix.test.ts`.

### Could not verify / not done
- No rendering or screenshot of the app; sizes were taken from CSS only. Computed contrasts are mine, not the repo's test output (tests were not run).
- `docs/research/AURORA_UI_REFERENCE.md`, SPEC.md sections 4-8, `crates/mini-desktop` window code, `frame/palette.css`, per-frame CSS and `state/packLayout.ts` were not read in full.
- Where `data-targets="large"` and `data-filter="greyscale"` get their CSS was not located.
- Windows Mica/Acrylic and Linux behaviours were not tested.
