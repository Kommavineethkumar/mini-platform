# Mini design system: SPEC

Status: draft for owner review. Every number is cited to a report under `docs/design/design-system/research/` (called "research/") or `docs/design/design-system/visual-bugs.md`, or to `docs/design/mini-vision-gap/`. Where reports disagree, both values are shown. "Could not determine" means no report in hand answers it. Nothing here was checked against code by this document's author.

---

## 1. Purpose, goals, non-goals

### Purpose
Mini looks inconsistent: the shell (`ui/shell/src`), the kit (`ui/kit/src`), 26 apps (`apps/*`) and the native wrapper (`crates/mini-desktop`) each pick their own sizes, radii, colours and layers. This spec defines one system that fixes that and also makes two targets reachable.

### Goals
1. **Replica target.** The 99 screens in `docs/design/mini-vision` render faithfully, and visual bugs found on the way get fixed. The screens are drawn on a copy of the shipped tokens (`screens/mini-ui.css`, commit 24589caa, 2026-12-04); only 9 values differ: four blur filters, five durations (research/vision-design-language.md).
2. **Nine themes.** Tint, Shapes, Spine, Pearl, Pencil, Night, Poster, Dial and Matte (`ui/mock`) are supported, including those that restructure the sidebar and top bar.
3. **One vocabulary.** Fixed scales, semantic roles, component tokens, theme overrides (§2). Hand-written literals become the exception (§6).
4. **Fewer bypasses.** The kit absorbs the repeated hand-built patterns (§5).

### Non-goals
- No redesign. Base colours and the 13px body stay (working assumption, Q5).
- No per-app themes (`AL:10-12` in research/theme-format-today.md explicitly does not offer them).
- No new theme features beyond what the nine mocks need (§3).
- Liquid Glass is not extended; solid vs glass for packs is an owner decision (Q6).
- This spec orders nothing in time; it has no plan or backlog.

### Settled facts this spec builds on
- Branch `design-system/foundation` (separate worktree) already committed: `aacc604a` fixed scales added to `ui/kit/src/tokens.css` (type, line height, weight, radius, spacing, border width, opacity, duration; no existing value changed); `bec57a97` undeclared `--fs-xs`/`--fs-md` fixed; `37e10bac` `tools/lint-style.mjs` per-file ratchet. In progress: exact-match codemod `tools/tokenize-style.mjs` and a deterministic screenshot compare harness with a kit gallery.
- Ratchet baseline at `37e10bac`: colour 644, font-size 1110, radius 929, spacing 4597, shadow 21…, z-index 165, 288 files. An earlier survey counted 306 files: colour 1054, font-size 1256, radius 1029, spacing 8088, shadow 536 (research/guardrails-survey.md). The two baselines differ; see Q15.
- Branch `design-system/theme-frames` is unmerged (75 ahead, 72 behind main, 8 conflicting files).

---

## 2. Token architecture

Four layers, each referencing only the layer above it.

```
fixed scales  →  semantic roles  →  component tokens  →  theme overrides
(raw values)     (ground, ink…)     (--btn-h, --row…)    (pack / frame)
```

### 2.1 Layer 1: fixed scales
Source: research/scales-from-usage.md §3 (proposed). `aacc604a` has added scales to `tokens.css`; whether its names and values equal these is **could not determine** (the commit's diff was not read).

**Type** (8 steps, each as `calc(Npx * var(--text-scale))`):

| Token | px |
|---|---|
| `--fs-micro` | 10.5 |
| `--fs-meta` | 11 |
| `--fs-sm` | 12 |
| `--fs-body` | 13 |
| `--fs-title` | 14 |
| `--fs-lead` | 15 |
| `--fs-lg` (new) | 16 |
| `--fs-head` | 20 |

Alternative: 10 steps adding 11.5 and 12.5. Usage: 12.5 has 251 uses, 11.5 has 156, 13.5 has 29 (same report). Collapsing them touches 407+ sites (Q5).

**Line height:** `--lh-flat` 1; `--lh-tight` 1.25; `--lh` 1.45; `--lh-loose` 1.65.

**Weight:** `--fw-regular` 400; `--fw-medium` 500; `--fw-semibold` 600; `--fw-bold` 700. 650 (58 uses) moves to 600.

**Radius:**

| Token | px | Token | px |
|---|---|---|---|
| (none) | 0 | `--r-xl` | 12 |
| `--r-2xs` | 2 | `--r-2xl` | 14 |
| `--r-xs` | 4 | `--r-3xl` | 16 |
| `--r-sm` | 6 | `--r-round` | 50% (99 uses) |
| `--r-md` | 8 | `--r-pill` | 999px (94 uses) |
| `--r-lg` | 10 | | |

**Spacing** (2px base, 11 steps): `--sp-05` 2; `--sp-1` 4; `--sp-15` 6; `--sp-2` 8; `--sp-25` 10; `--sp-3` 12; `--sp-35` 14; `--sp-4` 16; `--sp-5` 20; `--sp-6` 24; `--sp-8` 32. `--sp-10` and `--sp-12` optional. 1px (134 uses) needs an exception or `--sp-px`.

**Border width:** `--bw` 1px; `--bw-md` 1.5px; `--bw-strong` 2px; `--bw-heavy` 3px.

**Opacity:** `--op-disabled` 0.4; `--op-dim` 0.55; `--op-soft` 0.7; `--op-strong` 0.9.

**Shadow:** keep the six elevation tokens (`--hover-shadow`, `--card-shadow`, `--pill-shadow`, `--pop-shadow`/`--menu-shadow`, `--canvas-shadow`, `--win-shadow`) plus `--ring-1..3` recipes. 86.7% of 663 declarations are already exact.

**Duration:**

| Token | ms | Note |
|---|---|---|
| `--dur-fast` | 70 | |
| `--dur-base` / `--dur-exit` | 100 | |
| `--dur-layout` | 140 | |
| `--dur-enter` | 170 | |
| `--dur-slow` (new) | 240 | |
| `--dur-loop-fast` | 1200 | loops |
| `--dur-loop` | 1600 | loops |
| `--dur-loop-slow` | 2400 | loops |

Easings collapse onto `--ease`, `--ease-in-out`, `--ease-linear`, `--ease-pop`. 120ms (26 uses, one app) is the outlier. The vision screens use slower motion: 120/150/160/280/400ms vs the shipped 70/100/100/140/170 (research/agent-trust §9 summary); the language page says 150/200/350/600ms and the canvas says 360ms (Q1).

**z-index ladder** (research/scales-from-usage.md): −1, 0, 1, 2, 5 chrome, 20 sticky/drawer, 30 scrim, 40 popover/menu, 50 modal/sheet, 60 palette/overlay, 100 drag, `--z-system` 1000. Leave 2147483647 alone. In-component ordering: `calc(var(--z-popover) + 1)`. Conflict: the kit's own layers put menus at 70 and toasts at 80; `layer/geometry.ts:72-76` says menus 35 (visual-bugs.md #10). See §7.

### 2.2 Layer 2: semantic roles (surfaces)
About six roles cover the surface palette (research/scales-from-usage.md §5): **ground**, **side**, **raised**, **pop/sheet**, **wash/fill**, **transparent + material**. 28 distinct hard-coded surface values (about 40 declarations) are one-off effects; a local `--sb-*` family in `sidebar.css` re-derives side surfaces and should be replaced by the roles.

Roles a pack can already set (22 kit tokens, research/theme-format-today.md §1.2): `ground`, `raised`, `ink`, `muted`, `faint` (required); `raised2`, `desk`, `side`, `wash`, `field`, `accent`+`on-accent` (optional). `ink2` is derived. Roles never settable today: `hair*`, `fill*`, `hover`, `press`, `sel`, `pill`, `pop`, shadows, `--mat-*`, `--link`, status colours (`ok/warn/danger/info/agent/progress`), `--ink-fill`, `--on-ink`, `--sheet`, scrims (same report §2). New roles needed by the themes are in §3.

Radii roles: the pack scalar multiplies six kit radii (`--r-xs` 4 … `--r-2xl` 14). Roles beyond the scalar (pane, palette, card) are literals today (visual-bugs.md #2, #3: pane 14px and palette 16px at `styles.css:179,456`; pane radius defined twice, `styles.css:104,466`).

### 2.3 Layer 3: component tokens
Geometry that is repeated as literals must become named tokens: `--bar-h` (top bar 48px appears in four places, visual-bugs.md #6; Tint's strip is 44px), `--rail-w` (68px in `Frame.tsx` and `styles.css`, #7), sidebar width (256px full, Tint), `--row`, `--field-h`, `--hit`, `--hit-lg`, `--icon-hit`. Values in the vision copy that the shipped tokens lack: `--band-h` 48, `--dock-h`, `--field-h` 28, `--hit` 26, `--hit-lg` 30, `--icon-hit` 24, `--isl-h`, `--lc-top`, `--canvas-recess`, `--detent-tick`, per-hue `--focus-ring` (research/agent-trust §9). Tint sizes: row 32, icon-hit 30, field-h 34, gap 8 (research/theme-tint.md). Shipped-only tokens to keep: `--sp-1..12`, `--conn-*`, `--info*`, `--mat-*-filter`, `--ns-glass-filter`, `--code-cell-*`, `--ease-in-out`, `--warn`.

### 2.4 Layer 4: theme overrides
Packs and frames override layers 2 and 3 only, never layer 1 (see §3, §4).

### 2.5 When a literal is allowed
Allowed: 0; 1px hairlines (`--bw`); `50%`/`100%`; layout math with a stated reason; one-off illustration geometry; values inside a theme frame's own stylesheet (each frame has 90–264 literal px values today and some hex: tint 40, wall 14, sheet 7; research/theme-frames-branch.md). Everything else must resolve to a token. Enforcement is §6.

### 2.6 Control rules (Project 1: controls respond)

Three rules for how a control looks and answers. Unlike the rest of this spec they were checked against code: each names the test that fails when a stylesheet breaks it. They cover `ui/kit/src` and `ui/shell/src` (CSS and kit inline styles); `apps/*` and `packages/*` get them through the kit classes, and their own literals are counted in the P1 notes ("Follow-up"), not changed. Frame packs under `ui/shell/src/frame/frames/` keep their own feel and are outside the tests.

**Edges.** Corners by level, lines, shared edges, gaps and the focus ring: [`edges.md`](edges.md).

**Radius grammar.** One kind of control has one corner radius, and it is a token. Only literal radii moved; a rule already on a token stayed where it was (chips, icon buttons and `.mk-swap-ib` are `--r-sm`; segmented controls, tabs and pills keep theirs).

| Kind | Radius | Rules the test pins (a few of them) |
|---|---|---|
| Button, input, search field | `--r-md` (8) | `.btn`, `.btn.lg`, `.inp`, `.search-pill`, `.ed-btn`, `.ed-ib`, `.ed-scopebar button`, the editor, layout picker, auto look, share and quick style buttons and inputs |
| Selectable row in a list | `--r-md` (8) | `.sb-item`, `.sb-r`, `.sb-lay`, `.sb-pilerow`, `.sb-inbox-row`, settings nav `.row`, `.pal-item`, `.wv-row`, `.sl-opt` |
| Tile | `--r-lg` (10) | `.sb-pin`, `.app-btn.sb-pin`, and the rail's `.sidebar.rail .app-btn` (a tile, not a button) |
| Menu row | `--r-xs` (4) | `.mi` |
| Cards, popovers, dialogs | on the scale | not pinned |

Left on `--r-md` although it is an app button: the plain `.app-btn` (the 28 px icon button of the strip), which was already on a token. A pack's radius scale now applies to every rule in the table (Poster's buttons are square). Test: `ui/shell/src/radiusGrammar.test.ts` (one row per rule in `GRAMMAR`, reads kit and shell CSS; there is no separate kit file).

**One disabled opacity.** A disabled control is dimmed by `--op-disabled` (`tokens.css`, `0.4`) and by nothing else: the `:disabled`, `[aria-disabled]`, `[data-disabled]`, `.disabled`, `.is-disabled` and `.is-unavailable` rules, and inline `opacity` in kit and shell components. A disabled kit control (`.btn`, `.ib`, chips, switches, checkboxes, tabs, segments) has no hover, no press and no kit tooltip (it keeps the OS `title`). For `.btn`, "disabled" here is `:disabled` only: a `.btn` with `aria-disabled="true"` has no plain or ghost press colour, and still takes the hover shadow (`.btn:hover:not(:disabled)`), the press scale and, on a primary or danger button, the press brightness. Some shell controls still have a hover or press rule without a disabled exclusion, listed in the P1 notes' follow-up list (section 2), and the tests do not cover them. Where a container is disabled, only one level is dimmed. `1` and `initial` are allowed in a disabled rule because they take a dimming away. Not a disabled control, so not dimmed by the token: a placeholder or preview, a drag ghost, an unavailable engine tile's icon, a stale-title dim, a pending or working mark; the test's `KEEPS` list for such rules is empty today (nothing it scans was found to be one). Test: `ui/shell/src/disabledOpacity.test.ts`.

**Press.** Controls that scale (buttons, icon buttons, tiles and pills) shrink to `--press-scale` (`.97`) over `--t-press`; rows, segments, tabs, checkboxes, radios, switches and chips answer a press with a colour change and do not scale. Under reduced motion and off `--press-scale` is `1`, and every button still answers a press with a colour (a ghost to `--press`, a plain one a step past its fill). Full wording in `motion.md` § 4 "Press". Test: `ui/shell/src/pressScale.test.ts` (every `:active` scale reads the token; the token is `.97`, and `1` under both reduced forms); the colour rules are pinned by `ui/kit/src/rowStates.test.ts` (rows, segments, tabs, plain and ghost buttons), `ui/kit/src/switch.test.tsx`, `ui/kit/src/checkRadio.test.tsx` and `ui/kit/src/parts/chip.test.tsx`.

---

## 3. Theme system

### 3.1 What exists today (shipped on main)
- Pack = `{kind:"pack", theme:{id,name,material,radius,layout,style,tokens}}` (research/theme-format-today.md §1).
- Tier 1 palette: hex only, contrast minimums text 4.5 and marks 3 (`PACK_TEXT_MIN`, `PACK_MARK_MIN`); own tokens `x-*` hex only, max 24 per mode, name `^x-[a-z][a-z0-9-]{0,30}$`.
- Tier 2 layout enums: `sidebar` full|rail|hidden (one-shot write), `density` comfortable|compact (one-shot), `switcher` side|dock|island|strip|fan, `working` pill|dot|banner|mark, `narrow` drawer|sheet|strip, `lists` drawer|card|shelf, `field` top|bottom|island (sent to apps only). `radius` 0–1.5 (`PACK_RADIUS_MAX`). `material` solid|any.
- Tier 3 stylesheet: closed dialect. Parts `sidebar, app, item, topbar, pane, pane-head, palette, palette-item, note, note-badge, note-button` (`note*`: First look's card, its badge and its button; arrow, badge tint and focus ring derive from the card's background and colour); state `current`; pseudo `:hover :active :focus-visible`. Rejected: over 8 KB, backslash, any `@`, more than 60 rules, more than 24 declarations per rule, nesting, `url()`, `position`/`inset`, `outline`, `animation`, variable definitions. One fault drops the whole stylesheet.
- Only 7 of 9 mocks have a pack (`shapes spine pearl dial pencil night poster`); `tint` and `matte` have none (same report §0.2). Main ships 7 packs (visual-bugs.md #9).

### 3.2 Requirements across the nine mocks
Legend: **E** expressible today; **F** needs a new pack field or token; **B** needs new behaviour (code in the shell); **S** security limit in the stylesheet dialect blocks it today.

| # | Requirement | Themes | Class | Source |
|---|---|---|---|---|
| 1 | Seven kit colours per mode plus radius scalar | Shapes, Spine, Pearl, Dial | E | research/themes-shapes-spine-pearl-dial.md |
| 2 | Radius multiplier: Shapes 1.5 (→18px), Spine 0.5 (→6), Pearl 1.35 (→16.2), Dial 0.85 (→10.2) on `--r-xl` 12px | same four | E | same |
| 3 | Radius roles beyond one scalar (pane, card, pill) | Pencil (4px), Matte (up to 32px), Shapes | F | research/themes-pencil-night-poster-matte.md |
| 4 | Settable `fill`, `hair`, pop-shadow | Shapes…Dial | F | shapes-spine-pearl-dial |
| 5 | Settable `--sheet`, `--pop`, `--mat-*`, `--sel`, `--scrim` (pack today leaves them kit-coloured) | all | F | visual-bugs.md #1; theme-format-today §2 |
| 6 | New tokens `fill`, `line`, `find`, `on-find` | frames branch | F | theme-frames-branch.md |
| 7 | Find highlight colour | Shapes…Dial | F | shapes-spine-pearl-dial |
| 8 | "Current" vs "working" colours | same | F | same |
| 9 | Typed own tokens: length, duration, shadow, angle, image (today hex only) | Shapes…Dial, Poster | F | shapes-spine-pearl-dial; theme-format-today §3.2 |
| 10 | Display type scale (h1 34–96px), font family per pack (Poster Helvetica), cqi type | Shapes…Dial, Poster | F | both theme reports |
| 11 | Per-theme row/hit sizes (Tint row 32, icon 30, field 34, gap 8) | Tint | F | theme-tint.md |
| 12 | Per-tint axis (lilac/peach/mint/sky/graphite) orthogonal to light/dark: tint-a/b/c, desk, accent, accent-lite, on-lite, link | Tint | F | theme-tint.md |
| 13 | Three scoped surfaces (tint, card, ink) with token remap for `.palette`, `.toast`, `.tip` | Tint | B | theme-tint.md |
| 14 | Elevation levels card, view, pop, ink, glow | Tint, Night | F | theme-tint.md |
| 15 | Glass material tokens; classic/liquid axis; backdrop gradient | Pearl, Tint | F | shapes-spine-pearl-dial; theme-tint |
| 16 | Spring and slow motion tokens; stepped motion (Poster) | Pearl, Dial, Poster | F | both |
| 17 | Per-item colour `--c`/`--k` (each app owns a colour) | Poster, Dial | F + B | theme-format-today §3.2 (no channel today) |
| 18 | Switcher variants: shape row, overlay rail with pointer lens, island, polar fan with hub and tick ring | Shapes, Spine, Pearl, Dial | B | shapes-spine-pearl-dial |
| 19 | Sidebar as wall; paper frame slot; pane-head variants | Shapes, Pencil | B | same |
| 20 | Shared field outside the pane | Shapes…Dial, Pencil | B | same |
| 21 | Narrow rules (drawer/sheet/strip) | all | E | theme-format-today §1.3 |
| 22 | Sidebar modes full 256 / rail 68 / hidden floating card with peek (8px edge zone, 300ms unpeek) | Tint | E for modes; B for peek | theme-tint.md |
| 23 | Strip `--bar-h` 44 with quiet/zen and container-query collapse (720/520px) | Tint | B | theme-tint.md |
| 24 | Ruled-line field, drawn red marks as masks | Pencil | B + S (masks) | themes-pencil-night-poster-matte.md |
| 25 | Sliding lamp with JS measurement, glow, opaque fill/line | Night | B | same |
| 26 | Heavy rules, per-app pairs, stepped motion | Poster | F + S | same |
| 27 | Floating dockable bar; under-layer + sheet; peek/pin/rest-on-scroll/dock-drag; grain overlay; dashed seams | Matte | B + S | same |
| 28 | Pack parts missing: `field`, `dock`, `seam`, `bar`, `tray`, `sheet`, `well`, per-app selectors | Pencil, Night, Matte, Poster | S | same (R1–R36 map each need to direct/partial/none) |
| 29 | Matte tokens `under/sheet/raised/well/tray/lit`; Matte sets no `--m-*` and is not on the core | Matte | F | same |
| 30 | Accessible name on the field; focus order independent of drawn order; hit size under touch growth | all | guard | shapes-spine-pearl-dial (GAPS.md:49) |

Details of requirements R1–R36 are in research/themes-pencil-night-poster-matte.md; this table is a roll-up, not a substitute. Not determined: whether `cqi` and `mix-blend-mode` pass the tier-3 check; contrast of Pencil/Night/Poster/Matte pairs; Shapes' per-mode coral/butter/navy; reduced-motion rules for Shapes and Pearl; Matte's JS ranges; exact `pearl.js`/`dial.js` lines; whether Pearl's solid material is intentional.

### 3.3 Pack stylesheet security limits (must keep)
Hex-only colours ("cannot carry a `url()`, a `var()` or a closing brace", TP:92), no `@`, no `url()`, no backslash, 8 KB, 60 rules, 24 declarations per rule, rebuilt selectors from a fixed part table, scope prefix `:root[data-theme-pack="<id>"]`. The `data-part` names are an indirection to real classes ("the names are the contract, the classes are not"). Extending the dialect (new parts, `mask`, `mix-blend-mode`, cqi) must pass the same review; each addition is an owner decision (Q9). Not checked today: contrast of `x-*`, accent on `side/desk/wash/field`, anything in the stylesheet.

### 3.4 Frames: relation to the packs
Branch `design-system/theme-frames` (research/theme-frames-branch.md):
- `PACK_FRAMES` = classic, lamp, ruler, leaf, wall, poster, island, dial, sheet, tint. Mock → frame: tint=Tint, wall=Shapes, ruler=Spine, island=Pearl, leaf=Pencil, lamp=Night, poster=Poster, dial=Dial, sheet=Matte.
- Registry `ui/shell/src/frame/frames/registry.ts`; each frame scoped by `:root[data-frame="<name>"]`; shared model and actions, forked presentation.
- Retires keys `layout.switcher`, `layout.lists`, `layout.field` (tolerated on load, dropped on save).
- Conflicts in 8 files: `assets.rs`, `lint-baseline.json`, `api/client.ts`, `Frame.tsx`, `Sidebar.tsx`, `popups.audit.test.ts`, `main.tsx`, `themePack.ts`.
- Not determined: whether its checks pass; native drag outside lamp; `frameOptions` in built-in packs; why the branch was stopped.
- Recommendation (research): rebase and port, not merge as-is and not rebuild; then a token pass over the 90–264 literals per frame.

### 3.5 Migration of saved packs
- A pack file without `frame` loads as `classic` and behaves as today.
- `layout.switcher|lists|field` are accepted on load and ignored on save (as the branch does). Where a saved pack set `switcher: island` etc., it maps to the frame that draws that switcher: could not determine the mapping table for user-authored packs; propose none and keep the key tolerated.
- `extends` keeps working for a person's own packs only (`TP:412-424`); installed packages with `extends` stay an unknown-key error.
- Pack choice stays in `localStorage["mini.themePack"]` (`TP:323-324`), device-local; whether it should move to core settings is Q10.
- Exported packs (`packFile`) write every derived surface explicitly and drop `ink2`; new fields need defaults that reproduce current rendering.
- First paint does not apply the pack (`index.html:15-25`, inferred first-frame flash, not verified): include the pack id and frame in the pre-paint script.

### 3.6 How app iframes and native chrome get values
- Apps: bridge messages `accent`, `contrast`, `pack` (`AL:165-185`) plus the `init` bundle. `pack` carries `{tokens, layout}`; tokens are the 6 radii, 7 surfaces, `ink`, `ink2`, `muted`+`faint`, and `x-*`: max 41 under the SDK cap of 48. Each message replaces the previous. Apps cannot receive: pack id/name, radius as a number, any layout but `field`, density, non-colour tokens, the stylesheet, per-app identity (theme-format-today §3.2).
- To carry the new roles (§3.2 rows 3–10), raise the SDK cap above 48 or move to a typed token list: could not determine the safe limit; decision Q9.
- Native chrome: only a light/dark signal today (research/theme-format-today.md §7, partially read; image-only text could not be fully extracted). On macOS the traffic lights, vibrancy and title bar follow the system theme, so a pack with a dark ground in "light" mode gets a native frame that disagrees. Not fully determined: Windows Mica behaviour, `MINI_WINDOWS_BACKDROP=mica` (theme-format-today).
- Not reached at all: non-SDK apps, native pages, websites in the Browser.

---

## 4. Shell chrome slot model

### 4.1 Slots
Sidebar and top bar each become a slot with a fixed contract: **content** (shared model and actions), **geometry** (tokens), **presentation** (frame). A frame may restyle and reorder inside a slot; it may not change what the slot does or its keyboard order.

| Slot | Contents | Variants needed by the nine themes |
|---|---|---|
| Sidebar | switcher, lists, working indicator, footer | full 256 / rail 68 / hidden with peek (Tint); wall (Shapes); overlay rail with lens (Spine); island (Pearl); polar fan (Dial); lamp rail (Night); dock (Matte) |
| Top bar | strip, title, field, window controls | strip 44 with quiet/zen (Tint); paper slot (Pencil); shared field outside pane (several); floating dockable bar (Matte) |
| Pane head | title, actions | variants in Shapes, Pencil, Poster (heavy rule) |

### 4.2 Relation to theme frames
Frames are the implementation of the slot model: one registry entry per frame (§3.4). Tier-2 enums (`switcher`, `lists`, `field`) are retired in favour of `frame`; `sidebar`, `density`, `narrow`, `working` stay as user-adjustable axes. Whether `working` and `narrow` should be frame-owned too is Q11.

### 4.3 Geometry that must become tokens
Top bar 48px (four places), rail 68px (two), sidebar 256px, strip 44px, pane radius 14px, palette radius 16px, notch island `#000`, Tint's row/hit/field/gap, `--band-h` 48, `--dock-h`, `--isl-h`, `--lc-top`, edge zone 8px, unpeek 300ms, container breakpoints 720/520px. Each must be defined once and referenced from `Frame.tsx` and `styles.css` (visual-bugs.md #6, #7). Pane caps follow width (3 at 1280, 2 at 1100, else 1; `layout.ts:264`, from the shell-sidebar gap report).

---

## 5. Kit additions and shared parts

### 5.1 Current state (research/kit-inventory-and-bypasses.md)
269 exports, 80 components, 22 tests; 44 of 80 untested. Raw vs kit counts: raw `button` 771 vs `Button` 1860 and `IconButton` 241; raw `input` 282; `select` 75; `textarea` 75; hand-written dialog 30; listbox 29. Worst raw/kit ratios: remote 72/15, reader 51/13, builder 44/0, vault 20/0, capital 15/0, focus 7/0. Adoption-only: 212 reason-A buttons, 21 raw checkboxes, 2 raw radios.

### 5.2 Prioritised additions (call-site counts from the same report)

| # | Addition | Sites |
|---|---|---|
| 1 | Toolbar button + container | about 140 |
| 2 | Button/IconButton attribute passthrough | 93 |
| 3 | EmptyState consolidation | 74 sites, 26 implementations |
| 4 | ListRow | 72 raw buttons / 267 `*-row` uses |
| 5 | Link button | 49 |
| 6 | Chip/TagButton | 47 |
| 7 | Listbox panel + Option | 47 |
| 8 | Banner/Notice | 31 |
| 9 | Dialog variants | 30 |
| 10 | SearchField | about 27 |
| 11 | Segmented extensions | 26 + 39 |
| 12 | Context-menu helper | 23 |
| 13 | Form gaps: Slider 8, NumberField 7, FilePicker 11, date/time 8, colour 1 | 35 |
| 14 | Breadcrumb 12, Tree 11, ResizeHandle 14, Table adoption (22 raw vs 34 kit), Toast adoption 6 | 65+ |

Disagreement: gap reports list kit-absent items that overlap these (Chip, Code block with copy, KV list, Details/accordion, timeline, heat grid, Stat/Tile exist already). Not every gap-report item is in the 14; they go in as "kit candidates" after the first call-site count is done (could not determine counts).

### 5.3 Vision shared parts
Six parts recur across the screens (research/vision-design-language.md); the kit mapping was **not done** by that report.

| Part | Spec from report | State today |
|---|---|---|
| Four-cell approval card (What/Where/Cost/Undo) | min-height 44, radius 10, card radius 14, padding 16 | Not a kit export. `RiskPill` and `RequestCard` live in `apps/agent/src/ui/AskCard.tsx:34-70` with inline styles (7px dot). Approval card is fragmented (CRITIQUE §6) |
| Because line | text line stating why | not in kit |
| Failure card | `role=alert`; three-part error card (settings-looks) | not in kit; `ErrorNote` exists |
| Pane mark | glyph on pane | not in kit |
| Permission mark | leash glyph | not in kit |
| Status island | pill 28px | not in kit |

Also unexported but needed: autonomy/leash picker and leash slider with expiry, ledger row, named cursor + trail, run scrubber (`RewindScrubber` in `apps/notes`, promote to kit), receipt block, task node graph, trace axis, context meter, diff view, branch compare, checkpoint picker and pager, ConfirmDialog (lives in shell `common/ui`), risk pill, access bar; shell-sidebar: room diagram, scrubber/time axis, entry card (Keep/Not this/Reopen/Redo/Into a note), proposal review sheet (reuse kit `flip.ts`), needs-you ring and progress hairline, lane splitter; browse: shield popover, region-capture overlay, three-way permission card, engine-rule banner, look-again diff, extension guest card; apps: drag-to-reschedule, sortable lanes, chart primitive, multi-format export menu, undo-toast; portal: capability map, shopfront layout, replay panel, usage-sized tile, floor plan, drop zone, wizard sheet; settings: live-preview a11y panel, pointing overlay, chord recorder, material swatch picker, contrast readout, 3-card connection chooser, drill-down nav (vision 14 groups vs shipped 8), JSON field type.

Caveat: many gap flows are **name-matched only** (a screen and a shipped file share a name); do not read any of this as verified parity.

### 5.4 Rule for kit entries
A kit addition needs: tokens only (§2), a gallery entry in the screenshot harness, a test (44 of 80 have none), and a named replacement list of call sites.

---

## 6. Guardrails

1. **Style ratchet** (`tools/lint-style.mjs`, `37e10bac`): per-file counts of colour, font-size, radius, spacing, shadow, z-index literals may only fall. Baseline at that commit: colour 644, font-size 1110, radius 929, spacing 4597, shadow 21…, z-index 165, 288 files (the shadow figure is truncated in the source report). Survey options A–D with C plus optional Biome `noHexColors` recommended (research/guardrails-survey.md).
2. **Codemod** `tools/tokenize-style.mjs`: exact matches only (in progress). Non-exact values go to review, not auto-rounding.
3. **Screenshot compare**: deterministic harness (lab pages, playwright-core) with a kit gallery. The earlier survey found 51 of 52 PNGs differed run to run; determinism is a precondition, so gate merges on it only once stable.
4. **Pack validation**: keep contrast checks; extend to `x-*`, and to accent on `side/desk/wash/field` (the kit promises 3:1 on `--side`); add a test for OS Increase Contrast with `contrast` set to System (inferred possible bug, not verified: theme-format-today §2).
5. **Accessibility**: accessible name on the field, focus order independent of drawn order, hit size under touch growth (GAPS.md:49).
6. **z-index**: only the ladder (§2.1); the ratchet already counts z-index.
7. **Kit-first**: new raw `button`/`input`/`select` in apps flagged once a kit counterpart exists (§5.2).
8. **Drift**: `tools/relay-web` carries a 647-line drifted copy of tokens (`public/vendor/mini-tokens.css`, visual-bugs.md #8); replace with a generated copy and check in CI.
9. **Bypass of tokens by inline style** (e.g. 7px dot in `AskCard.tsx`) counts as a literal.

---

## 7. Layering as an open problem

There is no z-index scale on main (visual-bugs.md #4): `.sl-modal` 10050 (`shareLayout.css:2`), `.lightbox` 3000 (`styles.css:306`), `.upd-tip` 2000 (`sidebar.css:292`) sit above toasts at 80. `layer/geometry.ts:72-76` says menus z35; the kit says 70 (#10). The proposed ladder in §2.1 puts popovers/menus at 40, modals at 50, palette/overlay at 60, drag at 100, system at 1000; it contradicts the kit's own 70 and 80, so toasts and menus must move. Open parts:
- Where toasts sit relative to modals (toast at 80 today vs modal 50 in the ladder).
- Whether app iframes participate in the ladder: they are separate documents, so shell overlays above a pane cannot be overlaid by app content, and app popovers cannot escape their frame (could not determine how the shell handles this today).
- Native overlays (traffic lights, notch island `#000`) sit outside the ladder.
- `2147483647` is left alone: it is not described in the report; it needs an owner.
- Each theme frame sets its own layers (Matte under-layer + sheet; Night lamp): could not determine whether they conflict with the ladder.
- The ratchet counts z-index (165 at baseline), so any fix will first be a numeric migration without a visual change.

---

## 8. Open questions for the owner (most important first)

1. **Motion durations.** The language page says 150/200/350/600ms; the canvas says 360ms; the screens copy has 120/150/160/280/400; shipped is 70/100/100/140/170. Which is the target? (Vision D1/D2.)
2. **Theme frames: rebase and port, or something else?** Research recommends rebase and port of `design-system/theme-frames` (75 ahead, 72 behind, 8 conflicting files). Approve?
3. **Replica target vs canvas.** Screens (copy of shipped tokens, 9 values differ) or `Tokens.dc.html` (ink #141418, accent #2f6fe4, 14px body, appears in no screen)? Working assumption: screens.
4. **Accent colour and OS accent** (D3), agent colour violet in `command.html`, guest violet, danger, Dusk amber vs signal colours (vision CRITIQUE §6).
5. **Body size and half-steps.** Keep 13px body and collapse 12.5 (251 uses) and 11.5 (156 uses) and 13.5 (29): 8 steps vs 10 steps. D5.
6. **Solid packs vs Liquid Glass**, and Pearl's solid material: intentional? Glass is "parked" but offered (CRITIQUE §6).
7. **z-index ladder** with menus 40 vs kit 70 vs `geometry.ts` 35; toasts 80 vs modal 50.
8. **Notch island colour** `#000`: allowed as a literal or tokenised?
9. **Pack dialect growth.** Allow `mask`, `mix-blend-mode`, `cqi`, typed own tokens, and a bigger SDK token cap for Pencil/Night/Poster/Matte? Each is a security review.
10. **Pack choice storage.** Keep device-local (`mini.themePack`) or save to core settings so it follows the person?
11. **Which axes stay user-adjustable** (`sidebar`, `density`, `narrow`, `working`) vs frame-owned.
12. **Tint and Matte have no pack.** Build both as frame + pack, or Tint only first?
13. **Poster per-app colours** need a channel naming each app to the pack; allowed?
14. **Seven shipped packs on main** (visual-bugs.md #9): keep, retire, or reduce?
15. **Which lint baseline is canonical**: 288 files (colour 644) in the ratchet, or 306 files (colour 1054) in the survey? Likely different scopes; not reconciled.

### Contradictions between reports (not resolved here)
- Menu z-index: kit 70, `layer/geometry.ts` 35, proposed ladder 40.
- Ratchet baseline: 288 files / colour 644 vs 306 files / colour 1054.
- Mock-to-frame naming: mock ids (`shapes`, `spine`, `pearl`, `pencil`, `night`, `matte`) vs frame ids (`wall`, `ruler`, `island`, `leaf`, `lamp`, `sheet`).
- Tint: report says "not on the core"; Tint also uses `data-motion` reduce while the kit says reduced.
- Durations: shipped 70–170 vs vision 120–400 vs language 150/200/350/600 vs canvas 360.
- Radius scalar: kit radii in px (4…14) vs Tint/vision `--r-*` differ; `--m-r` = scalar × `--r-xl` 12px (themes report).
- Spacing: vision screens' set vs shipped `--sp-1..12`.
- THEME-FORMAT.md header says nothing is built while its own "What is built" section says tier 2 and 3 exist (theme-format-today §0.1).
- Pack/`sideLayout`: Tint's `sideLayout` pref has no effect; per-workspace tint is not implemented (theme-tint.md).
- Vision `--ink-2` #3a3b44 vs shipped `--ink2` #24262d.

### Reports not fully read
PRODUCT.md; CRITIQUE §2–5 and §7–8; canvas concepts; `language.html` part specs; GAPS.md sections A/C/D/E; TOKEN-MAP lines 40–136; THEME-FORMAT lines 1–143 and 200–245; gap-report sections outside kit/patterns; the diff of `aacc604a`; and the native-chrome part of research/theme-format-today.md §7 (text unreadable as extracted).
