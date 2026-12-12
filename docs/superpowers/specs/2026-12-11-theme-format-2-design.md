# Theme format 2: a theme describes how the controls look

Status: design, ready to build. Base: `origin/main` at `a0354c4bd` (branch `feat/theme-mist`). Every file path, line number and number below was read from or computed against that tree. Line numbers drift; the rule text quoted next to each one is what to match.

## Summary

A theme file today sets colours, six radii, a layout, a frame and a backdrop. It cannot say that a segmented control is a grey pill with a white raised thumb, or that a selected row is a grey rounded card. Format 2 adds two optional objects to `theme.json`:

- `scales`: named radii and named shadows, defined once.
- `components`: for each of 16 components, for each state (`rest`, `hover`, `selected`), the values of its slots (fill, radius, elevation, ink and a few shapes).

One pure function, `compileLook`, in `@mini/sdk/theme-look`, turns that into CSS custom properties named `--c-*` and a short list of marks. The kit reads each property as `var(--c-x, <what it draws today>)`. The shell paints the same compiled map into its own page and sends it to every app frame over the existing look channel. A theme that carries no `components` compiles to nothing, so every existing theme and the default look draw exactly as they do now. The first theme to use it is **Mist** (section 8).

Counts, so a reader can check the rest of the document against them:

| What | Count |
|---|---|
| Components | 16 |
| Slots (one row each in the table in section 2) | 46 |
| Slots that emit a CSS variable | 41 |
| Slots that set a mark only (no variable) | 5 |
| Marks (tokens of the one root attribute `data-look`) | 10 |
| Variables Mist emits | 39 (it leaves `card.rest.fill` and `chip.rest.glyph` alone) |
| Marks Mist sets | 9 (all but `chip-glyph`) |

## Decisions this document makes where the code or the earlier proposal left a choice

These are the places the real code forced a different answer from the proposal in `theme-format-proposal.md`. Each is argued where it is used.

1. **One root attribute, `data-look`, holding a space-separated list of marks**, matched with `[data-look~="token"]`. The proposal had one `data-look-*` attribute per mark. One attribute is one thing for the shell to write, remember for first paint, and remove.
2. **Hook rule.** A property the kit already declares in its winning rule is hooked in place: `var(--c-x, <the literal that was there>)`, no gate. A property the kit does not declare today (chip shadow, chip glyph colour, selected-row ink, tile and badge, check shape and edge, placeholder colour, plain labels, pill tabs, and the textarea radius clamp) gets an additive rule gated by a mark, or, for the clamp, by `:root[data-look]`. Section 2 says which is which for every slot.
3. **Every additive rule sits inside `@media not ((forced-colors: active) or (prefers-contrast: more))` and carries `:root[data-look~="…"]:not([data-contrast="more"])`.** A browser that does not understand `not (…)` media conditions drops the block, and the person sees the unthemed kit, which is a safe failure.
4. **Two compile targets.** The shell stylesheet must follow the person's accent live without a message, so `target: "css"` writes `$accent` as `var(--sys-accent)` and `color-mix(…)`. An app frame cannot resolve `var(--sys-accent)` from the shell's page and receives hex only, so `target: "app"` writes `$accent` as the effective accent hex. The two differ only in values that contain `$accent`, and a unit test proves it.
5. **`@N` is refused only on a token that already carries its own transparency** (an 8-digit `hair`), not on every `x-*` token. Mist's `x-*` tokens are opaque and `@N` on them is meaningful.
6. **A format 2 theme must have `material: "solid"`.** The proposal returned an empty look under Liquid Glass for a pack with `material: "any"`. That leaves marks and variables out of step. Refusing the combination at parse time is simpler and has no runtime path to test. (Liquid Glass still applies to a solid theme's surfaces as it does today; the look draws over them.)
7. **No `link` component and no `divider` slot.** The kit never resets the user-agent underline, so links are already underlined, and the `hair` token already is the divider colour.
8. **New kit pieces are introduced as classes, not inline styles:** `.mini-badge`, `.mini-tile` (with an `accent` tone), `.mini-group` (a new `Group` component), and CSS for the checkbox box (its geometry, ring and checked colours move from inline styles into classes, driven by a `data-checked` attribute) and for the segmented control's pre-measure fallback. They are the only kit changes that are not hooks, and each has a test that its default drawing is identical (section 9, rule Z3), proven in a browser against the merge-base kit (plan P0b).
9. **The compiled map is `{ c, m }`:** `c` maps a variable name without its `--c-` prefix to a value, `m` is the list of marks. The `pack` message carries it under the key `look`, only when it is not empty.
10. **`frame` is already sent** in the `pack` message today, so nothing changes there. Mist uses `frame: "classic"`.

---

## 1. File format

### 1.1 Keys

A theme file is `{ "kind": "pack", "theme": { … } }`. The closed key list of `theme` (`themePack.ts:172`) gains three keys:

| Key | Type | Meaning |
|---|---|---|
| `format` | `1` or `2` | Absent means 1. Format 2 is required to use `scales` or `components`. |
| `scales` | object | Optional. Keys: `radii`, `shadows`. Format 2 only. |
| `components` | object | Optional. Component name → state → slot → value. Format 2 only. |

All other keys (`id`, `name`, `material`, `radius`, `layout`, `frame`, `frameOptions`, `style`, `backdrop`, `tokens`, `wipe`, `welcome`) are unchanged.

### 1.2 Behaviour that must be exact

| Input | Result | Error text (exact) |
|---|---|---|
| `format` absent or `1`, no `scales`, no `components` | Parses as today. `pack.look` is `undefined`. | none |
| `format` is anything else (`3`, `"2"`, `null`) | Refused | `theme.format must be 1 or 2` |
| `format` absent or 1 and `scales` present | Refused | `theme.scales needs "format": 2` |
| `format` absent or 1 and `components` present | Refused | `theme.components needs "format": 2` |
| `format: 2` and `material` is not `"solid"` | Refused | `theme.material must be "solid" in a format 2 theme` |
| `format: 2`, neither `scales` nor `components` | Parses; `pack.look` is `undefined`; the theme draws as a format 1 theme | none |
| `format: 2`, `scales` but no `components` | The whole `scales` section is validated (every rule in 1.3) before anything else; then it parses with an empty compiled look | the errors of 1.3 |
| Any other key at the top of `theme` | Refused, as today | `theme.<key> is not part of a theme file` |
| A format 2 file read by a shell built before this feature | Refused by that shell, by its existing closed list | `theme.format is not part of a theme file` |

The last row is intended. An older shell refuses the file whole; it never draws half of it.

The person's own format 2 packs are stored under `mini.themePacks.v2`, not in `mini.themePacks`. An older shell reads and rewrites only `mini.themePacks` (an add or a drop saves it without any file it refused), so a format 2 pack kept there would be erased by one run of that shell. Under a key it never reads, the pack survives a rollback and is there when the person returns, and the older shell is never handed a file it would mis-read. Format 1 packs stay in `mini.themePacks`. A format 2 pack found in `mini.themePacks` is still read and is moved to the new key at the next save. `mini.themePacks.installed` is a cache rebuilt from the installed apps and needs no care. `backdropSave.packsKept()` reads both keys, so a pack kept under either shows in the list and a save writes it to the right one.

`pack.format` is stored on the parsed pack (`1 | 2`). `pack.look` is `{ scales, components } | undefined`.

### 1.3 `scales`

```
"scales": {
  "radii":   { "<name>": <int 0..40> | "round", … },
  "shadows": { "<name>": [ <layer>, … ], … }
}
```

| Rule | Limit | Error text |
|---|---|---|
| Keys of `scales` | only `radii`, `shadows` | `scales.<key> is not a scale` |
| Scale entry name | `^[a-z][a-z0-9-]{0,20}$` | `scales.<kind>.<name> is not a valid name` |
| Entries per scale | at most 16 radii, at most 12 shadows | `scales.<kind> has more than <n> entries` |
| A radius | whole number 0 to 40, or the string `"round"` | `scales.radii.<name> must be a whole number 0 to 40 or "round"` |
| A shadow | an array of 1 to 3 layers | `scales.shadows.<name> must be 1 to 3 layers` |
| A layer's keys | `x`, `y`, `blur`, `spread`, `color`, `inset` | `scales.shadows.<name>[<i>].<key> is not part of a layer` |
| `x`, `y`, `spread` | whole number, -40 to 40, default 0 | `scales.shadows.<name>[<i>].<key> must be a whole number -40 to 40` |
| `blur` | whole number, 0 to 80, default 0 | `scales.shadows.<name>[<i>].blur must be a whole number 0 to 80` |
| `inset` | boolean, default `false` | `scales.shadows.<name>[<i>].inset must be true or false` |
| `color` | required; `$token` or `$token@N` (see 1.5) | `scales.shadows.<name>[<i>].color must be $token or $token@N` |
| Length of one compiled shadow value | at most 79 characters | `scales.shadows.<name> compiles to more than 79 characters` |

`"round"` compiles to `999px`. Everything else compiles to `<n>px`. A radius is never a percentage; `50%` appears only as a kit literal. The 79-character cap on one compiled shadow is enforced in `checkScales` (it compiles the shadow for the app target and compares its length with `LOOK_LIMITS.valueLength`, which is 79).

Every lookup of a scale name, a component name, a state, a slot or a token is an own-property lookup (`Object.hasOwn`, on tables built without a prototype). Of the names an object inherits, only `constructor` is a legal scale name (it matches the pattern `^[a-z][a-z0-9-]{0,20}$`), and it is found only if the theme defines it; `toString`, `hasOwnProperty` and `__proto__` fail the pattern (capitals, underscores) and are refused as "not a valid name". As a component, state, slot or token name, any of the five (`constructor`, `toString`, `hasOwnProperty`, `__proto__`, `valueOf`) simply is not in the table or the theme, so it gets the "is not a component / state / slot / token" error. A name that the theme does not define is always the "is not a scale" or "is not a token of this theme" error, never a value inherited from `Object.prototype`.

### 1.4 `components`

```
"components": { "<component>": { "<state>": { "<slot>": <value>, … }, … }, … }
```

The component, state and slot names are the closed set in the table in section 2. Errors:

| Case | Error text |
|---|---|
| Unknown component | `components.<c> is not a component a theme can style` |
| Unknown state for that component | `components.<c>.<state> is not a state of <c>` |
| Unknown slot for that state | `components.<c>.<state>.<slot> is not a slot of <c>` |
| A value of the wrong kind | `components.<c>.<state>.<slot> must be <what the kind accepts>` (the kinds are in 1.5) |
| More than 64 variables would be emitted | `components compile to more than 64 variables` (a defensive bound: the fixed list of 41 names already guarantees it, so it cannot occur today; the check guards a future table) |

### 1.5 Value kinds

Each slot has one kind. The tokens named in a value (`$ground`, `$ink`, `$x-fill`, …) are the theme's own tokens for the mode being compiled: the seven surfaces, `ink`, `ink2`, `muted`, `faint`, `accent`, `on-accent`, `hair`, `find`, `on-find`, and every `x-*`. `$name` for a name the theme does not define is `components.<c>.<state>.<slot> $<name> is not a token of this theme`. `compileLook` accepts colours only as lowercase `#rrggbb` or `#rrggbbaa`; any other spelling (`#abc`, `#ABCDEF`, `rgb(…)`) is `components.<c>.<state>.<slot> $<name> is not #rrggbb or #rrggbbaa`. The shell, not `compileLook`, expands a three-digit `#rgb` token to `#rrggbb` when it builds the token map and the accent (plan H1); `readPalette` is not changed. A theme that uses `$accent` or `$on-accent` must define `accent` and `on-accent` in both modes (the parser already requires them as a pair); otherwise `components.<c>.<state>.<slot> uses $accent, so tokens.<mode> must give accent and on-accent`.

| Kind | Accepts | Compiles to | Wrong-kind message tail |
|---|---|---|---|
| `fill` | `$token` or `$token@N` (N is 1 to 99) | opaque `#rrggbb`. A token with its own transparency, and any `$token@N`, is composited over `ground` of that mode. | `a $token or $token@N (a fill)` |
| `ink` | `$token` only, and never `$accent` or `$on-accent` (an ink is checked against a fixed fill, and the person's accent is not known to the check) | opaque `#rrggbb` | `a $token with no @N (an ink)`; for `$accent` or `$on-accent`: `components.<c>.<state>.<slot> an ink cannot use $accent or $on-accent` |
| `radius` | `$name` of an entry in `scales.radii`, or a whole number 0 to 40 | `<n>px`, `999px` for `"round"` | `a $radius-name or a whole number 0 to 40` |
| `elevation` | `$name` of an entry in `scales.shadows`, or `none` | one CSS `box-shadow` value, or `none` | `a $shadow-name or none` |
| `weight` | 400, 450, 500, 550, 600, 650 or 700 | the number as a string | `400 to 700 in steps of 50` |
| `enum:<word>` | exactly the one word shown in the table | nothing; it sets a mark | `"<word>"` |

`$token@N` where the token carries its own transparency (the 9-character `hair`, or an `x-*` given as 8 digits) is refused: `components.<c>.<state>.<slot> $<name> already carries its own transparency, so @N is not allowed`. An ink with `@N` is refused (`components.<c>.<state>.<slot> an ink takes no @N`). A shadow layer's `color` is the one place a colour keeps its transparency: `$token@N` compiles to `#rrggbb` plus the two hex digits of `round(N / 100 * 255)`, and `$hair` compiles to its own 8 digits.

**Compositing (the one rule).** A fill with transparency is flattened over `ground` of the mode like this: `a = round(N / 100 * 255) / 255` (for a token with its own transparency, `a` is its own alpha byte divided by 255), then each channel is `round(fg * a + bg * (1 - a))`, and the result is written as lowercase `#rrggbb`. The alpha is quantised to a byte first, exactly as the 8-digit hex written for a shadow layer is. The SDK exports this as `compositeOver(fg, bg)` in `theme-look`; the shell's contrast checks (C1 to C5) run on the strings `compileLook` returns, never on a separately computed blend, so the parser and the page cannot disagree. Test vectors: `#2f6bd0@8` over `#ffffff` is `#eff3fb`; `#7ba5ee@8` over `#141414` is `#1c1f25`; `#ffffff@8` over `#141414` is `#262626`; `#000000@8` over `#ffffff` is `#ebebeb`; `#eef3fb` is **not** a correct answer for the first (it is what an unquantised blend with 8% gives), and a test asserts that. The `target: "css"` output uses `color-mix(in srgb, var(--sys-accent) N%, <ground>)`, which the browser computes without byte quantisation, so it can differ from the app value by one step in a channel; that difference is allowed (Z6) and is not checked. The SDK's `compositeOver(fg, bg)` is the one function that does this flattening. Its `bg` must be exactly an opaque `#rrggbb`; its `fg` may be `#rrggbb`, `#rrggbbaa` or `#rrggbb@N`, and it refuses a percent outside 1 to 99 and any other `bg`.

### 1.6 Contrast rules at parse time

These are errors, in the existing style (`${mode}: …`). They run for light and dark, after the existing `checkContrast`, over the compiled `target: "app"` map using the theme's own accent.

- **C1. A slot fill is an eighth surface.** For every `fill` slot that is present (`popover.rest.fill` among them, held to the same bar as `card.rest.fill`), `ink`, `ink2`, `muted` and `faint` must all reach 4.5:1 (`PACK_TEXT_MIN`), the same bar `packTextContrast` holds them to on the seven surfaces. One carve-out: a fill that uses `$accent` or `$accent@N` is checked with the two extreme accents (`#000000` and `#ffffff`, composited by the rule in 1.5, over ground), and for those `faint` needs only 3:1 (`PACK_MARK_MIN`), because faint text on an accent-tinted fill is an ornament, and `ink`, `ink2` and `muted` still need 4.5:1. A bare `$accent` fill is checked the same way (it passes only if the theme's text colours work on both a black and a white fill, which in practice refuses it). Message: `<mode>: <token> <hex> on <component>.<state>.<slot> <fill> is <r>:1, and it needs <min>:1`.
- **C2. An ink slot against the fill it sits on.** `row.selected.ink` against `row.selected.fill` (or against `$ground` if that fill is absent), 4.5:1. `chip.rest.glyph`, when a theme sets it, against `chip.rest.fill` (or `$raised` if absent), 3:1. Mist does not set the glyph slot (it keeps the chip's own ink), so this half of the rule is exercised by the SDK and shell tests and not by Mist. The glyph rule reaches only chips that are not toned and not pressed (rows 23 and 24 are written for `:not([data-tone]):not(:is([aria-pressed="true"], [data-pressed]))`); what a pressed or hovered chip does to the text on it is C5.
- **C3. The field has an edge.** When `field.rest.elevation` is present it must contain one layer that is not inset, has `blur` 0, `spread` 1 or more, and a colour that is not `$accent` or `$on-accent` (the person's accent is not known to the check: `components.field.<state>.elevation the edge layer cannot use $accent or $on-accent`). The colour may be see-through, like the hairline on a card; drawn on each of the seven surfaces it must stand apart from that surface by a hairline's weight, `PACK_EDGE_MIN` (1.1:1; the kit's own card hairline draws at about 1.14:1). The same rule applies to `field.hover.elevation` and to `popover.rest.elevation` when present: a popover floats over whatever is behind it, so a fill and a soft shadow alone would let a menu dissolve into the page, and its edge is held to the same weight on the same seven surfaces (`components.popover.rest.elevation needs an edge layer: not inset, blur 0, spread 1 or more`). `card.rest.elevation` and the other elevations are not held to an edge. The floor was 3:1 until Mist's field was matched to its reference; a themed field may now be as quiet as a card. The kit's own 3:1 ring returns under Increase contrast, where every look variable is reset (section 9), and the focus ring and the invalid state are not part of the look.
- **C4. Accent-derived fills stay quiet.** The accent is the person's choice and the parser cannot know it, so a fill that uses `$accent@N` must pass C1 with the two extreme accents. That limits N in practice: with Mist's tokens, `tile-accent` at 16% fails (a black accent gives muted 4.33:1 on the light ground) and at 12% and at 8% passes (muted 4.76:1 and 5.27:1 worst case); Mist uses 8%. All numbers in this document that depend on Mist's colours are in 8.1 and were computed by script.
- **C5. The text on a chip and on the selected tab survives the kit's own washes.** The kit paints a chip's hover as `--sel` laid over the chip fill and its press as `--press` laid over that. The check composites them in that order over `chip.rest.fill` (or `$raised`), and composites `--hover` over `tab.selected.fill`. The washes are the kit's black (light) or white (dark) at a fixed alpha: light `.035` hover, `.06` sel, `.065` press; dark `.045`, `.085`, `.075`. `ink`, `ink2` and `muted` must reach 4.5:1 on each result and, when the chip has a glyph, the glyph 3:1; `faint` is not checked (it is shown in 8.1 for information). A refusal reads `<mode>: <ink> <hex> on <component>.<state>.fill while hovered|pressed <hex> is <r>:1, and it needs <min>:1`, for example `dark: muted #a8a8a8 on chip.rest.fill while hovered #404040 is 4.36:1, and it needs 4.5:1`. A chip-only token (Mist's `x-chip`) tunes a chip fill without moving the other fills that share `x-lift`; that is why Mist's chip fill is `$x-chip` and not `$x-lift`. The washes are copied from `ui/kit/src/tokens.css` and a test (`mist.look.test.ts`) reads them back from the CSS so they cannot drift.

What the parser does **not** enforce, and so what the spec states as a limit (section 10): that a selected row is distinguishable from an unselected one by more than its text and fill.

---

## 2. The slot table (the contract)

This table is the contract between the SDK, the kit, the shell and the apps. A slot not in the table does not exist.

How to read it:

- **Var** is the CSS variable emitted, with the suffix that types it on the receiving side: `-c` colour, `-r` radius, `-sh` shadow, `-wt` weight. `—` means the slot emits no variable and sets only a mark.
- **Kit reads it** is the selector and property that reads the variable, in `ui/kit/src`. **Hooked** means the kit's existing declaration becomes `var(--c-x, <today>)` in the same rule, so cascade order and specificity are unchanged. **Additive** means the kit has no declaration of that property today, so a new rule is added, gated by the mark in the last column.
- **Today** is the literal that is the `var()` fallback, for light and for dark where they differ. Where the rule is additive there is nothing to preserve and the column says so.

All kit lines are in `ui/kit/src/tokens.css` unless a file is named.

### 2.1 Slots

| # | Component | State | Slot | Kinds | Var | Kit reads it | Today (light / dark) | Mark |
|---|---|---|---|---|---|---|---|---|
| 1 | `tab` | rest | `shape` | enum `pill` | — | Additive, in the gated block: `.mini-tabs > button { border-radius: var(--r-pill); padding: 8px 12px }`, `.mini-tabs .bar { display: none }`, `.mini-tabs { box-shadow: none }` | strip with 2px ink bar under the selected tab | `tab-pill` |
| 2 | `tab` | selected | `fill` | fill | `tab-sel-c` | Additive, gated by `tab-pill`: `.mini-tabs > button[aria-selected="true"] { background: var(--c-tab-sel-c); font-weight: 600 }` (the weight carries the selected state in the one place a pale fill may not be seen, see section 10, item 1) | none | (`tab-pill`) |
| 3 | `seg` | rest | `fill` | fill | `seg-c` | Hooked: `.mini-seg { background: var(--c-seg-c, var(--fill2)) }` (:610) | `var(--fill2)` | — |
| 4 | `seg` | rest | `radius` | radius | `seg-r` | Hooked: `.mini-seg { border-radius: var(--c-seg-r, var(--r-md)) }` (:610) | `var(--r-md)` | — |
| 5 | `seg-thumb` | rest | `fill` | fill | `thumb-c` | Hooked in two rules: `.mini-seg .thumb { background: var(--c-thumb-c, var(--raised)) }` (:616) and `.dark .mini-seg .thumb { background: var(--c-thumb-c, #26262b) }` (:618) | `var(--raised)` / `#26262b` | — |
| 6 | `seg-thumb` | rest | `radius` | radius | `thumb-r` | Hooked: `.mini-seg .thumb { border-radius: var(--c-thumb-r, var(--r-sm)) }` (:616) and `.mini-seg > button { border-radius: var(--c-thumb-r, var(--r-sm)) }` (:611, so the focus ring matches the thumb) | `var(--r-sm)` | — |
| 7 | `seg-thumb` | rest | `elevation` | elevation | `thumb-sh` | Hooked: `.mini-seg .thumb { box-shadow: var(--c-thumb-sh, var(--pill-shadow)) }` (:616) | `var(--pill-shadow)` | — |
| 8 | `row` | rest | `radius` | radius | `row-r` | Hooked in two rules, each with the same fallback: `.mini-lr { border-radius: var(--c-row-r, var(--r-sm)) }` (`parts/listRow.css:13`) and `.mini-lr-main { border-radius: var(--c-row-r, var(--r-sm)) }` (`:34`, the inner button of a row with actions, so its focus ring and press wash match the row) | `var(--r-sm)` | — |
| 9 | `row` | hover | `fill` | fill | `row-hov-c` | Hooked: `.mini-lr[data-interactive]:hover { background: var(--c-row-hov-c, var(--hover)) }` (`listRow.css:55`) | `var(--hover)` | — |
| 10 | `row` | selected | `fill` | fill | `row-sel-c` | Hooked in four rules: `.mini-lr[data-selected]` (:57) `var(--c-row-sel-c, var(--sel))`; `.mini-lr[data-selected][data-interactive]:hover` (:58) `var(--c-row-sel-c, var(--sel-strong))`; `[data-material="liquid"] .mini-lr[data-selected]` (:59) `var(--c-row-sel-c, var(--sel-strong))`; its `:hover` (:61) `var(--c-row-sel-c, var(--sel-strong-line))` | `var(--sel)` / `var(--sel-strong)` / `var(--sel-strong-line)` | — |
| 11 | `row` | selected | `ink` | ink | `row-sel-ink-c` | Additive, gated: `.mini-lr[data-selected]:not([data-danger]) :is(.mini-lr-lead, .mini-lr-sub, .mini-lr-meta, .mini-lr-trail) { color: var(--c-row-sel-ink-c) }`. The title already inherits `--ink`. A second gated rule in the same block, `.mini-lr[data-selected] .mini-lr-title { font-weight: 550 }`, carries the selected state without colour (a two-line row's title already has `--fw-medium`; 550 is one step up, and the extra width can re-wrap or truncate a title, see section 10, item 1). | those four use `var(--muted)`; the title keeps its weight | `row-sel-ink` |
| 12 | `row` | selected | `tile-fill` | fill | `row-sel-tile-c` | Additive, gated: `.mini-lr[data-selected] .mini-tile { background: var(--c-row-sel-tile-c) }`. Kit list rows only; the sidebar and app-drawn rows do not read it (section 10, item 15). | tile keeps its own fill | `row-sel-tile` |
| 13 | `row` | selected | `badge-fill` | fill | `row-sel-badge-c` | Additive, gated: `.mini-lr[data-selected] .mini-badge:not([data-kind]) { background: var(--c-row-sel-badge-c) }` (the neutral badge only). Kit list rows only (section 10, item 15). | badge keeps its own fill | `row-sel-badge` |
| 14 | `tile` | rest | `fill` | fill | `tile-c` | Hooked: `.mini-tile { background: var(--c-tile-c, var(--raised)) }` (new class, see 2.3; the class itself carries the background, so a `Tile` with no `bg` prop is drawn by the class alone) | `var(--raised)` | — |
| 15 | `tile` | rest | `radius` | radius | `tile-r` | Hooked: `.mini-tile { border-radius: var(--c-tile-r, 8px) }` | `8px` | — |
| 16 | `tile` | rest | `elevation` | elevation | `tile-sh` | Hooked: `.mini-tile { box-shadow: var(--c-tile-sh, var(--pill-shadow)) }` | `var(--pill-shadow)` | — |
| 17 | `tile-accent` | rest | `fill` | fill | `tilea-c` | Hooked: `.mini-tile[data-tone="accent"] { background: var(--c-tilea-c, var(--fill2)) }`, an added rule (K1 writes it with its hooks already in place, so the zero-change reduction sees the final form; one rule `.mini-tile[data-tone="accent"]` carries the glyph colour, this fill hook and row 18's elevation hook). The glyph is `color: var(--accent-text)`. Inert on any element that is not a kit `Tile` (section 10, item 16). | `var(--fill2)` (a tone that has no use today) | — |
| 18 | `tile-accent` | rest | `elevation` | elevation | `tilea-sh` | Hooked: `.mini-tile[data-tone="accent"] { box-shadow: var(--c-tilea-sh, none) }`, in the same K1 rule as row 17 | `none` | — |
| 19 | `badge` | rest | `fill` | fill | `badge-c` | Hooked: `.mini-badge:not([data-kind]) { background: var(--c-badge-c, var(--fill2)) }` (new class; `data-kind` is rendered only for a kind other than `neutral`, so an explicit `kind="neutral"` draws exactly like no kind) | `var(--fill2)` | — |
| 20 | `badge` | rest | `radius` | radius | `badge-r` | Hooked: `.mini-badge { border-radius: var(--c-badge-r, var(--r-sm)) }` | `var(--r-sm)` | — |
| 21 | `chip` | rest | `fill` | fill | `chip-c` | Hooked in two rules: `.chip { background: var(--c-chip-c, var(--fill2)) }` (:369) and `.chip.mini-chip { background: var(--c-chip-c, var(--fill2)) }` (`parts/chip.css:6`). The tone rules (`chip.css:24-29`) and the pressed rule (`chip.css:40`) are more specific and keep winning. | `var(--fill2)` | — |
| 22 | `chip` | rest | `radius` | radius | `chip-r` | Hooked in the same two rules: `border-radius: var(--c-chip-r, var(--r-sm))` | `var(--r-sm)` | — |
| 23 | `chip` | rest | `elevation` | elevation | `chip-sh` | Additive, gated: `.chip.mini-chip:not([data-tone]):not(:is([aria-pressed="true"], [data-pressed])) { box-shadow: var(--c-chip-sh) }` (the same "on" test as `chip.css:40`) | none declared | `chip-sh` |
| 24 | `chip` | rest | `glyph` | ink | `chip-glyph-c` | Additive, gated: `.chip.mini-chip:not([data-tone]):not(:is([aria-pressed="true"], [data-pressed])) > svg, .chip.mini-chip:not([data-tone]):not(:is([aria-pressed="true"], [data-pressed])) .mini-chip-body > svg { color: var(--c-chip-glyph-c) }` | the glyph inherits the chip's ink. Mist does not set this slot; it stays in the format and is optional | `chip-glyph` |
| 25 | `button` | rest | `fill` | fill | `btn-c` | Hooked: `.btn { background: var(--c-btn-c, var(--pill)) }` (:362). `.btn.primary`, `.ghost` and `.danger` (:363-365) are more specific and keep their own fills. | `var(--pill)` | — |
| 26 | `button` | rest | `radius` | radius | `btn-r` | Hooked in three rules, each with its own fallback: `.btn` (:362) `var(--c-btn-r, 7px)`; `.btn.sm` (:366) `var(--c-btn-r, var(--r-sm))`; `.btn.lg` (:367) `var(--c-btn-r, var(--r-md))` | `7px` / `var(--r-sm)` / `var(--r-md)` | — |
| 27 | `button` | rest | `elevation` | elevation | `btn-sh` | Hooked: `.btn { box-shadow: var(--c-btn-sh, var(--pill-shadow)) }` (:362) | `var(--pill-shadow)` | — |
| 28 | `button` | hover | `elevation` | elevation | `btn-hov-sh` | Hooked: `.btn:hover:not(:disabled) { box-shadow: var(--c-btn-hov-sh, var(--hover-shadow)) }` (:401) | `var(--hover-shadow)` | — |
| 29 | `check` | rest | `shape` | enum `circle` | — | Additive, gated, written after the base rule so it wins by order and without `!important`: `:root[data-look~="check-circle"]:not([data-contrast="more"]) .mini-check > .box { border-radius: 50% }`. The base rule `.mini-check > .box { border-radius: var(--r-xs) }` is the old inline `borderRadius`, moved into CSS (2.3). | `var(--r-xs)` | `check-circle` |
| 30 | `check` | rest | `edge` | enum `dashed` | — | Additive, gated: `.mini-check > .box:not([data-checked]) { box-shadow: none; border: 1.5px dashed var(--x-check-ring, var(--hair3)); box-sizing: border-box }` and `.mini-check > .box[data-checked] { border: 1.5px dashed transparent; box-sizing: border-box }` (the state is the `data-checked` attribute the component renders from its `checked` prop, 2.3, so a checkbox whose change is refused still matches what it draws; the ring colour is the theme token `x-check-ring` when the theme has one, else the hairline it always had, so a theme without that token draws as before, and the kit has no per-mode override of the ring) | `inset 0 0 0 1.5px var(--hair3)` when unchecked | `check-dashed` |
| 31 | `field` | rest | `radius` | radius | `field-r` | Hooked: `.inp { border-radius: var(--c-field-r, var(--r-md)) }` (:372), and only that rule. A tall box must not become a stadium, so one more rule is added **inside the gated block**, selector `:root[data-look]:not([data-contrast="more"]) textarea.inp { border-radius: min(var(--c-field-r, var(--r-md)), 16px) }` (specificity (0,4,1): `:root` 0,1,0 + `[data-look]` 0,1,0 + the `:not([data-contrast="more"])` argument 0,1,0 + `.inp` 0,1,0, plus `textarea` 0,0,1; above `.inp` at (0,1,0) and above a one-class rule of an app, so the clamp holds against them; the `16px` carries a `/* style-ok: clamp for a tall box */` comment). It is an additive rule, so it is deleted with the other gated blocks by the zero-change reduction and has no `ADDED_RULES` entry, and `textarea.inp` is not touched by the hook phase. | `var(--r-md)` | — |
| 32 | `field` | rest | `elevation` | elevation | `field-sh` | Hooked in two rules: `.inp` (:372) `var(--c-field-sh, 0 0 0 .5px var(--hair3), inset 0 1px 1px rgba(0,0,0,.03))` and `.dark .inp` (:373) `var(--c-field-sh, 0 0 0 1px var(--hair2), inset 0 1px 0 rgba(0,0,0,.25))`. The focus rule (:419) stays more specific. | the two literals shown | — |
| 33 | `field` | hover | `elevation` | elevation | `field-hov-sh` | Hooked: `.inp:hover:not(:disabled):not(:focus):not([aria-invalid="true"]) { box-shadow: var(--c-field-hov-sh, 0 0 0 1px var(--hair3)) }` (`controls.css:31`) | `0 0 0 1px var(--hair3)` | — |
| 34 | `field` | rest | `placeholder` | enum `accent` | — | Additive, gated: `.inp::placeholder, textarea.inp::placeholder { color: var(--accent-text); opacity: 1 }` | `var(--muted)` (`controls.css:28`) | `ph-accent` |
| 35 | `card` | rest | `fill` | fill | `card-c` | Hooked: `.card { background: var(--c-card-c, var(--raised)) }` (:377) | `var(--raised)` | — |
| 36 | `card` | rest | `radius` | radius | `card-r` | Hooked: `.card { border-radius: var(--c-card-r, var(--r-xl)) }` (:377) | `var(--r-xl)` | — |
| 37 | `card` | rest | `elevation` | elevation | `card-sh` | Hooked: `.card { box-shadow: var(--c-card-sh, var(--card-shadow)) }` (:377) | `var(--card-shadow)` | — |
| 38 | `group` | rest | `fill` | fill | `group-c` | Hooked: `.mini-group { background: var(--c-group-c, var(--fill)) }` (new class) | `var(--fill)` | — |
| 39 | `group` | rest | `radius` | radius | `group-r` | Hooked: `.mini-group { border-radius: var(--c-group-r, var(--r-xl)) }` | `var(--r-xl)` | — |
| 40 | `group` | rest | `elevation` | elevation | `group-sh` | Hooked: `.mini-group { box-shadow: var(--c-group-sh, none) }` | `none` | — |
| 41 | `label` | rest | `weight` | weight | `label-wt` | Hooked in three rules: `.cap` (:289), `.sec` (:359) and `.tbl th` (:386), each `font-weight: var(--c-label-wt, 600)` | `600` | — |
| 42 | `label` | rest | `case` | enum `plain` | — | Additive, gated: `.cap, .tbl th { text-transform: none; letter-spacing: 0 }` | `uppercase`, `.06em` (`.cap`), `.05em` (`.tbl th`) | `label-plain` |
| 43 | `popover` | rest | `fill` | fill | `pop-c` | Hooked in three rules: `.mini-menu` (:563) and `.collab-pop` (:947) `background: var(--c-pop-c, var(--menu-bg))`, and `.mk-metric-pop` (`tactile.css:65`) `background: var(--c-pop-c, var(--pop))`. A popover is a floating panel anchored to a control: a menu, a popover, a dropdown or picker panel, a context menu, a hover card. `.mini-menu` draws the thin material today, translucent with a backdrop blur under glass; a solid look fill covers it, so the blur has nothing to show and the panel reads as a plain surface. The material's rim (`--mat-rim`) is drawn after the fill and stays. Not hooked: the toolbar surface `.mini-toolbar[data-surface]` (the regular material, 2px of padding), the toast and the tooltip | `var(--menu-bg)` (the thin material; `var(--pop)` on `.mk-metric-pop`) | — |
| 44 | `popover` | rest | `radius` | radius | `pop-r` | Hooked: `.mini-menu` (:563) and `.collab-pop` (:947) `border-radius: var(--c-pop-r, var(--r-md))`, `.mk-metric-pop` `var(--c-pop-r, var(--r-xl))`. A one-row menu is 34px tall, so a radius of 16px leaves its rows clear of the corners; an app popover under about 32px on its smaller side writes the clamp `min(var(--c-pop-r, X), 12px)` (section 7) | `var(--r-md)`; `var(--r-xl)` on `.mk-metric-pop` | — |
| 45 | `popover` | rest | `elevation` | elevation | `pop-sh` | Hooked: `.mini-menu` and `.collab-pop` `box-shadow: var(--mat-rim), var(--c-pop-sh, var(--menu-shadow))` (the material rim stays before the hook, and `--menu-shadow` is `var(--pop-shadow)`); `.mini-dialog` (:610), `.mini-sheet` (:621) and `.mk-metric-pop` `box-shadow: var(--c-pop-sh, var(--pop-shadow))`. A modal or side panel draws the popover elevation. The look's elevation replaces the kit's ring and drop shadow whole, never one layer of it | `var(--pop-shadow)` | — |
| 46 | `dialog` | rest | `radius` | radius | `dlg-r` | Hooked: `.mini-dialog` (:610) `border-radius: var(--c-dlg-r, var(--r-2xl))` and `.mini-sheet` (:621) `border-radius: var(--c-dlg-r, var(--r-xl))`. A dialog is a modal or a side panel. The bottom sheet of a narrow window (`max-width: 560px`) keeps its literal `var(--r-2xl) var(--r-2xl) 0 0`. The dialog's fill stays the kit's `var(--sheet)`, and its shadow is row 45 | `var(--r-2xl)` on `.mini-dialog`, `var(--r-xl)` on `.mini-sheet` | — |

Totals: 16 components, 46 slots; 41 emit a variable (all but rows 1, 29, 30, 34 and 42, which are enum slots that set only a mark); 10 marks (`tab-pill`, `check-circle`, `check-dashed`, `ph-accent`, `label-plain`, `row-sel-ink`, `row-sel-tile`, `row-sel-badge`, `chip-sh`, `chip-glyph`). Rows 11, 12, 13, 23 and 24 emit both a variable and a mark (Mist sets all of them but row 24). A mark is set when, and only when, its slot is present in the theme. Row 2 (`tab-sel-c`) has no mark of its own: the kit reads it only under `tab-pill`, and the shell's top bar reads it directly (section 6).

**Shell readers of the tile and group rows.** The launcher's app tile `.lc-ico` (including its pinned 48px size) reads row 14 (`tile`: fill, radius, elevation) and the settings group card `.set-group` reads row 38 (`group`: fill, radius, elevation). Their fallbacks are the element's own value, not the kit's: the fill falls back to `var(--raised)` (not `var(--fill)`) and the elevation to `var(--card-shadow)`. Rows 17 and 18 (`tile-accent`) have no built-in consumer: they reach only a kit `Tile tone="accent"`. Hooking one in the shell needs a new accent-toned surface, which would change the default look, so it is left (section 10).

The states are fixed per component: `tab` has `rest`, `selected`; `seg`, `seg-thumb`, `tile`, `tile-accent`, `badge`, `chip`, `check`, `card`, `group`, `label`, `popover`, `dialog` have `rest` only; `row` has `rest`, `hover`, `selected`; `button` has `rest`, `hover`; `field` has `rest`, `hover`.

### 2.2 Marks and the CSS each one gates

All marks are tokens of `data-look` on `:root`. Every rule is inside `@media not ((forced-colors: active) or (prefers-contrast: more))` and has the selector prefix `:root[data-look~="<mark>"]:not([data-contrast="more"])`. The rules are written in one block at the end of `tokens.css` (and `parts/listRow.css`, `parts/chip.css` for their own parts), after the kit's forced-colours block, so that nothing here can outrank it; and because they are inside `not (forced-colors: active)`, they are not evaluated when it applies.

| Mark | Set by | CSS it gates |
|---|---|---|
| `tab-pill` | `tab.rest.shape` | rows 1 and 2 |
| `check-circle` | `check.rest.shape` | row 29 |
| `check-dashed` | `check.rest.edge` | row 30 |
| `ph-accent` | `field.rest.placeholder` | row 34 |
| `label-plain` | `label.rest.case` | row 42 |
| `row-sel-ink` | `row.selected.ink` | row 11 |
| `row-sel-tile` | `row.selected.tile-fill` | row 12 |
| `row-sel-badge` | `row.selected.badge-fill` | row 13 |
| `chip-sh` | `chip.rest.elevation` | row 23 |
| `chip-glyph` | `chip.rest.glyph` | row 24 |

Nothing else reads `data-look`, with one exception: the textarea clamp of row 31 is gated by `:root[data-look]` alone, not by a mark, because it only restricts a hooked radius. That gate means "the theme has a look" only because **`data-look` is present whenever the compiled look is not empty**, that is, whenever it has any variable or any mark; its value is the marks joined by a space and is the empty string when the look has variables and no marks (4.3 step 4, 4.5, 5.3). So a format 2 theme that sets `field.radius` and no mark still gets the clamp, and a tall box never becomes a stadium. `[data-look~="mark"]` does not match an empty value, so the mark rules are unaffected. A mark the kit has no rule for is harmless.

**The author-facing copy of this table.** `ui/mock/THEME-FORMAT.md` carries the table theme authors read, a trimmed copy of 2.1 (component, state, slot, kind, one-line meaning). M1 writes it, and `ui/shell/src/themes/themeFormatDoc.test.ts` parses its rows and asserts they equal `LOOK_SLOTS` on component, state, slot and kind, so the two cannot drift. It documents the kit-rows-only and inert-on-plain-element notes of section 10 (items 15 and 16).

### 2.3 Kit pieces that become classes first

Five rows follow. Four pieces of `components.tsx` carry inline styles that cannot be hooked in place (the badge, the tile, the segmented pre-measure fallback, and the checkbox, whose inline ring and colours are also the reason a checkbox border cannot simply be set inline), and the fifth, the new `Group`, has no inline style but needs a class of its own. They move to classes in their own phase, with identical values, before any hook is added (rule Z3).

| Where | Today | Becomes |
|---|---|---|
| `Checkbox`, `components.tsx:90-104` | inline `borderRadius: var(--r-xs)`, unchecked inline `boxShadow: inset 0 0 0 1.5px var(--hair3)`; checked inline `background: var(--accent); color: var(--on-accent)`; inline transition | the component renders `data-checked` on `<span class="box">` from its `checked` prop (not from the input's `:checked`, so a refused change cannot disagree with it). `.mini-check > .box` carries the geometry, `border-radius: var(--r-xs)`, the transition and the unchecked ring; `.mini-check > .box[data-checked]` sets `background: var(--accent); color: var(--on-accent); box-shadow: none`. Same values. No new kit rule keys on `:checked`; the forced-colours rule at `tokens.css:838` is left alone |
| `Badge`, `components.tsx:77-80` | inline neutral `background: var(--fill2)`, `color: var(--muted)`, `borderRadius: var(--r-sm)` | `class="num mini-badge"` (the existing `num` class stays); `data-kind` is set only when `kind` is given and is not `"neutral"`; the neutral `borderRadius`, `background` and `color` live in CSS; the non-neutral kinds keep their inline colours; `fontSize`, `lineHeight`, `padding` and `flex` stay inline. An explicit `kind="neutral"` therefore draws exactly like no kind (tested) |
| `Tile`, `components.tsx:350-355` | inline `background: var(--raised)`, `borderRadius: 8`, `boxShadow: var(--pill-shadow)` | `Tile`'s `color`, `bg` and `radius` have no defaults in the component and are emitted inline only when passed. Class `mini-tile` carries `color: var(--ink)`, `background: var(--c-tile-c, var(--raised))`, `border-radius: var(--c-tile-r, 8px)`, `box-shadow: var(--c-tile-sh, var(--pill-shadow))` and the same `inline-flex` centring the component sets inline today; `.mini-tile[data-tone="accent"] { color: var(--accent-text); background: var(--c-tilea-c, var(--fill2)); box-shadow: var(--c-tilea-sh, none) }` (K1 writes all three declarations, rows 17 and 18 of section 2.1). New optional `tone="accent"` sets `data-tone`. The tile rules are listed in `ADDED_RULES` (they are new rules, not edits of rules in the golden) |
| `Segmented` pre-measure fallback, `components.tsx:155` | inline `background: var(--raised); boxShadow: var(--pill-shadow)` | attribute `data-fallback`; a rule `.mini-seg [data-fallback] { background: var(--c-thumb-c, var(--raised)); box-shadow: var(--c-thumb-sh, var(--pill-shadow)) }`, with no dark override, so it draws as today. It is written with its hooks already in place (K1), and the selector is listed in rows 5 and 7 |
| `Group` (new) | none | `Group` component and `.mini-group { background: var(--c-group-c, var(--fill)); border-radius: var(--c-group-r, var(--r-xl)); box-shadow: var(--c-group-sh, none) }` (explicit `box-shadow`, so the hook of row 40 has a declaration to replace). The existing forced-colours list at `tokens.css:829` is **not edited** (it is in the golden); a new block `@media (forced-colors: active) { .mini-group { border: 1px solid ButtonText; } }` is added after it |

Two are left alone on purpose. The selected `Card` (`components.tsx:430`) keeps its inline `0 0 0 1.5px var(--sys-accent), var(--card-shadow)` ring, so a themed card elevation does not compose with it (section 10). `Radio` (`:108-115`) is not in this feature.

An inline style beats any rule. A `Tile` given an explicit `bg`, `radius` or `color` prop is therefore not themed in that respect, deliberately: the caller chose it. `bg` and `radius` take the tile out of the look's fill and radius; `color` takes the glyph out of the look's ink, and that includes the accent tone's `--accent-text` glyph, because the inline `color` beats `.mini-tile[data-tone="accent"]`. `tone` is new in this feature, so no existing caller passes it, and therefore no caller combines `tone` with `color`; a caller that does gets its own colour, and a test documents that.

---

## 3. `compileLook`

Module: `sdk/js/src/themeLook.ts`, exported as `@mini/sdk/theme-look` (a new `exports` entry in `sdk/js/package.json`, `"./theme-look": { "types": "./src/themeLook.ts", "default": "./src/themeLook.ts" }`, the pattern of `./island` and `./link`). It imports nothing: the SDK does not depend on the kit, so the module carries its own hex parsing and compositing (about 20 lines).

### 3.1 Signature

```ts
export type LookTarget = "app" | "css";

export interface ShadowLayer { x?: number; y?: number; blur?: number; spread?: number; color: string; inset?: boolean }

export interface LookSource {
  scales?: { radii?: Record<string, number | "round">; shadows?: Record<string, ShadowLayer[]> };
  components?: Record<string, Record<string, Record<string, string | number>>>;
}

/** What a theme's tokens are for one mode: `#rrggbb` or `#rrggbbaa`, keyed by token name without the `$`. */
export type LookTokens = Readonly<Record<string, string>>;

export interface Look { c: Record<string, string>; m: string[] }

export const LOOK_SLOTS: readonly LookSlot[];   // the 46 rows of 2.1, in table order

/** `"--c-" + variable` for every row whose `variable` is not null, in table order: 41 names, frozen. */
export const LOOK_PROPS: readonly string[];

export function compileLook(
  source: LookSource | undefined,
  tokens: LookTokens,
  options?: { target?: LookTarget; accent?: string },
): Look;
```

`LookSlot` is `{ component, state, slot, kind, variable: string | null, mark: string | null }`. `LOOK_SLOTS` is the single source for the names in section 2; the shell parser imports it, and the adoption checker reads it (`tools/look-adoption-fills.mjs` and `check-look-adoption.mjs`, by regular expression, so each row keeps `variable: "name"` or `variable: null` on one line). The kit never imports `@mini/sdk` (it has no dependency on it), so the kit's tests hold their own list of the 37 variable names in `ui/kit/src/testing/lookHooks.ts`, and A0 asserts that list equals the `variable` column of `LOOK_SLOTS`. `LOOK_PROPS` is the one list of names the app side uses: `parseLook` (`protocol.ts`), `applyLook` (`mini.ts`, for the clear) and the boot script (`vite.ts`) all import it, which is why 4.3 step 1 can clear everything that can have been set.

### 3.2 Behaviour

- `source` is `undefined`, or has no `components`: returns `{ c: {}, m: [] }`. This is the format 1 behaviour, and the reason a format 1 theme draws as before.
- `tokens` must include every token the source names, plus `ground` (the base for compositing); every value is lowercase `#rrggbb` or `#rrggbbaa` (1.5). `options.target` defaults to `"app"`. `options.accent` (`"app"` only) is the effective accent as `#rrggbb`; when absent, `$accent` resolves to `tokens.accent`.
- It is **pure and total on validated input**. It throws an `Error` whose message is one of the texts in 1.3 to 1.5 for input the parser would have refused, so a caller that did not validate fails loudly. The parser validates by calling it. The `scales` section is validated in full **before** the early return for a source with no `components`, so a theme with bad scales and no components is refused, not ignored. All lookups are own-property lookups (1.3).
- Slots are visited in `LOOK_SLOTS` order, so object key order in the file never changes the output, and two equal sources compile to equal output (`JSON.stringify` equal).
- `c` holds variables by name without `--c-`. `m` holds marks in table order, each once.
- **Fill.** `$token` takes the token's hex. A token with its own transparency, or `$token@N`, is composited over `tokens.ground` by the rule in 1.5 (`compositeOver`: byte-quantised alpha, each channel rounded) and written as `#rrggbb`. In `target: "css"`, a `$accent` fill is `var(--sys-accent)` (no `@N`) or `color-mix(in srgb, var(--sys-accent) N%, <ground hex>)`.
- **Ink.** The token's hex, opaque. `$accent` and `$on-accent` are refused (1.5), so an ink never depends on the accent.
- **Radius.** `$name` looks up `scales.radii`; `"round"` is `999px`; a number is `<n>px`.
- **Elevation.** `none` is `none`. `$name` looks up `scales.shadows`; each layer is written `[inset ]<x>px <y>px <blur>px <spread>px <colour>`, layers joined by `, `. The colour is `#rrggbb` when the token is opaque and there is no `@N`, else `#rrggbbaa` (alpha is `round(N/100 × 255)` as two hex digits; a token's own alpha is kept). In `target: "css"`, `$accent` becomes `var(--sys-accent)`, and `$accent@N` becomes `color-mix(in srgb, var(--sys-accent) N%, transparent)`.
- **Weight.** The number as a string.
- **Enum.** Adds the mark; no variable.
- Every value in `target: "app"` output is built only from `#`, hex digits, integers, `px`, `%`, the words `none` and `inset`, spaces and commas, at most 79 characters. This is what lets the receivers validate by name and suffix (section 4) and the boot script whitelist it.

### 3.3 Worked examples

The tokens are Mist's light tokens (`ground #ffffff`, `ink #111111`, `hair #0000000f`, `x-fill #f4f4f4`, `x-shade #111111`, `accent #2f6bd0`).

| Input | `target` | Output |
|---|---|---|
| `components.seg.rest.fill = "$x-fill"` | app | `c["seg-c"] = "#f4f4f4"` |
| `components.seg.rest.radius = "$pill"` with `scales.radii.pill = "round"` | app | `c["seg-r"] = "999px"` |
| `components.seg-thumb.rest.elevation = "$lift"` with `lift = [{y:1, blur:3, color:"$x-shade@12"}]` | app | `c["thumb-sh"] = "0px 1px 3px 0px #1111111f"` |
| `chip` elevation `$chip = [{spread:1, color:"$hair"}, {y:1, blur:2, color:"$x-shade@8"}]` | app | `c["chip-sh"] = "0px 0px 0px 1px #0000000f, 0px 1px 2px 0px #11111114"` |
| `components.tile-accent.rest.fill = "$accent@8"` | app | `c["tilea-c"] = "#eff3fb"` (8% of `#2f6bd0` over white) |
| the same | css | `c["tilea-c"] = "color-mix(in srgb, var(--sys-accent) 8%, #ffffff)"` |
| `components.tile-accent.rest.elevation = "$foot"` with `foot = [{spread:1, inset:true, color:"$accent@14"}, {y:-2, inset:true, color:"$accent@22"}]` | app | `c["tilea-sh"] = "inset 0px 0px 0px 1px #2f6bd024, inset 0px -2px 0px 0px #2f6bd038"` |
| the same | css | `c["tilea-sh"] = "inset 0px -2px 0px 0px color-mix(in srgb, var(--sys-accent) 28%, transparent)"` |
| `components.check.rest.shape = "circle"` | app | `m` gains `"check-circle"`, `c` unchanged |
| `components.label.rest.weight = 500` | app | `c["label-wt"] = "500"` |
| `components.popover.rest.elevation = "$pop"` with `pop = [{spread:1, color:"$hair"}, {y:12, blur:32, color:"$x-shade@16"}]` | app | `c["pop-sh"] = "0px 0px 0px 1px #0000000f, 0px 12px 32px 0px #11111129"` |
| `components.popover.rest.fill = "$raised"` and `components.dialog.rest.radius = "$dialog"` with `dialog = 26` | app | `c["pop-c"] = "#ffffff"`, `c["dlg-r"] = "26px"` |
| `components.seg.rest.fill = "$x-fill@10"` where `x-fill` is the opaque `#f4f4f4` | any | `c["seg-c"] = "#fefefe"` (10% of `#f4f4f4` over the white ground) |
| `components.seg.rest.fill = "$hair@10"` (`hair` is 8 digits) | any | throws `components.seg.rest.fill $hair already carries its own transparency, so @N is not allowed` |
| `components: {}` or `source` undefined | any | `{ c: {}, m: [] }` |
| the option `accent: "#c0392b"` and `tile-accent.rest.fill = "$accent@8"` | app | `c["tilea-c"] = "#faefee"` |

The complete compiled output of Mist follows, from `compileLook(mist, tokens[mode], { target: "app" })` run on the file in section 8. These are computed, not typed.

**light**, `target: "app"`, 39 variables and 9 marks:

```json
{
  "c": { "tab-sel-c": "#eeeeee", "seg-c": "#f4f4f4", "seg-r": "999px", "thumb-c": "#ffffff", "thumb-r": "999px", "thumb-sh": "0px 1px 3px 0px #1111111f", "row-r": "14px", "row-hov-c": "#f2f2f2", "row-sel-c": "#eeeeee", "row-sel-ink-c": "#111111", "row-sel-tile-c": "#ffffff", "row-sel-badge-c": "#ffffff", "tile-c": "#f4f4f4", "tile-r": "10px", "tile-sh": "none", "tilea-c": "#eff3fb", "tilea-sh": "inset 0px 0px 0px 1px #2f6bd024, inset 0px -2px 0px 0px #2f6bd038", "badge-c": "#f4f4f4", "badge-r": "999px", "chip-c": "#ffffff", "chip-r": "999px", "chip-sh": "0px 0px 0px 1px #0000000f, 0px 1px 2px 0px #11111114", "btn-c": "#f4f4f4", "btn-r": "12px", "btn-sh": "none", "btn-hov-sh": "0px 1px 3px 0px #1111111f", "field-r": "34px", "field-sh": "0px 0px 0px 1px #6c6c6c, 0px 8px 40px 0px #2f6bd029", "field-hov-sh": "0px 0px 0px 1px #606060, 0px 8px 40px 0px #2f6bd038", "card-r": "16px", "card-sh": "0px 0px 0px 1px #0000000f, 0px 1px 1px 0px #1111110f", "group-c": "#f4f4f4", "group-r": "26px", "group-sh": "none", "label-wt": "500", "pop-c": "#ffffff", "pop-r": "16px", "pop-sh": "0px 0px 0px 1px #0000000f, 0px 12px 32px 0px #11111129", "dlg-r": "26px" },
  "m": [ "tab-pill", "row-sel-ink", "row-sel-tile", "row-sel-badge", "chip-sh", "check-circle", "check-dashed", "ph-accent", "label-plain" ]
}
```

**dark**, `target: "app"`, 39 variables and 9 marks:

```json
{
  "c": { "tab-sel-c": "#282828", "seg-c": "#1f1f1f", "seg-r": "999px", "thumb-c": "#2e2e2e", "thumb-r": "999px", "thumb-sh": "0px 1px 3px 0px #0000001f", "row-r": "14px", "row-hov-c": "#222222", "row-sel-c": "#282828", "row-sel-ink-c": "#f2f2f2", "row-sel-tile-c": "#2e2e2e", "row-sel-badge-c": "#2e2e2e", "tile-c": "#1f1f1f", "tile-r": "10px", "tile-sh": "none", "tilea-c": "#1c1f25", "tilea-sh": "inset 0px 0px 0px 1px #7ba5ee24, inset 0px -2px 0px 0px #7ba5ee38", "badge-c": "#1f1f1f", "badge-r": "999px", "chip-c": "#1a1a1a", "chip-r": "999px", "chip-sh": "0px 0px 0px 1px #ffffff1a, 0px 1px 2px 0px #00000014", "btn-c": "#1f1f1f", "btn-r": "12px", "btn-sh": "none", "btn-hov-sh": "0px 1px 3px 0px #0000001f", "field-r": "34px", "field-sh": "0px 0px 0px 1px #999999, 0px 8px 40px 0px #7ba5ee29", "field-hov-sh": "0px 0px 0px 1px #a8a8a8, 0px 8px 40px 0px #7ba5ee38", "card-r": "16px", "card-sh": "0px 0px 0px 1px #ffffff1a, 0px 1px 1px 0px #0000000f", "group-c": "#1f1f1f", "group-r": "26px", "group-sh": "none", "label-wt": "500", "pop-c": "#141414", "pop-r": "16px", "pop-sh": "0px 0px 0px 1px #ffffff1a, 0px 12px 32px 0px #00000029", "dlg-r": "26px" },
  "m": [ "tab-pill", "row-sel-ink", "row-sel-tile", "row-sel-badge", "chip-sh", "check-circle", "check-dashed", "ph-accent", "label-plain" ]
}
```

The two targets for Mist differ in exactly four variables (`tilea-c`, `tilea-sh`, `field-sh`, `field-hov-sh`), the four that contain `$accent`. A unit test asserts this (rule Z6).

---

## 4. App side (the SDK in every app frame)

An app frame never sees the theme file. It receives the compiled map and paints it. The kit's hooks (section 2) do the rest.

### 4.1 Wire shape

```ts
interface WireLook { c: Record<string, string>; m: string[] }
```

`c` maps a variable name **without** the `--c-` prefix to a value. `m` is the mark list. It travels in three places, all carrying the same object:

| Where | Key | Sent by |
|---|---|---|
| `pack` message (`sdk/js/src/protocol.ts`, next to `parsePackTokens`) | `look` | `lookMessages` in `ui/shell/src/state/appLooks.ts` |
| init bundle | `packLook` | `ui/shell/src/frame/initBundle.ts` |
| boot parameter `mb` | `c` and `m`, beside the existing `d` and `t` | `withBoot` in `ui/shell/src/frame/AppFrame.tsx` |

`look` is added to the `pack` message only when `c` or `m` is non-empty, so the JSON the nine existing themes produce is byte-identical to today's (rule Z4). The shell exports no `BASELINE`; the test that proves a format 1 pack's message has no `look` key goes through `lookMessages` itself (plan P0). Neither `look` nor `c` and `m` is sent when the app's effective contrast is "more".

**Which accent the look is compiled with.** `lookMessages` already computes the effective accent for the `accent` message: the person's chosen accent, and only where that is the system's (`own.accent === null`) the pack's accent from `packAccent(pack, theme)`. That same value (`eff.accent`, a hex) is passed to `compileLook` as `options.accent`; when it is `null` the option is omitted and `$accent` resolves to the pack's own `tokens.accent`. The shell never reads `--sys-accent` for this, because that is a CSS value on the shell's page and would be the wrong accent for an app that keeps its own.

### 4.2 `parseLook(raw: unknown): WireLook | null` (in `protocol.ts`)

The SDK does not know the slot table (components, states, kinds), but it does know the names the table can emit: `LOOK_PROPS` (3.1, 41 names), which `protocol.ts` imports from `./themeLook` (that file imports nothing, so the import pulls in no further module). A name that is not in that list is dropped however well formed it is, so nothing `parseLook` lets through can be a property the clear in 4.3 step 1 misses. Entries are validated one by one and bad ones dropped; one bad entry never discards the rest.

| Part | Rule |
|---|---|
| `raw` | an object with `c` an object and `m` an array; anything else returns `null` |
| Count | at most 64 entries in `c` (a defensive bound: only the fixed list of 37 names is accepted and an object cannot repeat a key, so it is never reached), at most 12 in `m`; entries past a cap are dropped |
| Key of `c` | a name in `LOOK_PROPS` once its `--c-` prefix is removed (an own-property test against that list, no pattern); the suffix of the name (`-c`, `-r`, `-sh` or `-wt`) is the type that picks the value rule below. The longest name, `row-sel-badge-c`, is 15 characters |
| Value of a `-c` key | `^#[0-9a-f]{6}$` |
| Value of a `-r` key | `^(?:(?:[0-9]\|[1-3][0-9]\|40)px\|999px\|50%)$` |
| Value of a `-sh` key | `none`, or 1 to 3 layers joined by `, `, each `^(inset )?-?\d{1,2}px -?\d{1,2}px \d{1,3}px -?\d{1,2}px #[0-9a-f]{6}(?:[0-9a-f]{2})?$`; the whole string at most 79 characters |
| Value of a `-wt` key | `^(?:400\|450\|500\|550\|600\|650\|700)$` |
| Mark in `m` | `^[a-z][a-z0-9-]{0,20}$`, each at most once |
| Result | `{ c, m }` of what survived, or `null` when both are empty |

The values are tight on purpose: nothing accepted into `c` can contain `url(`, `var(`, `(`, `;`, `}` or a quote, so a hostile or buggy shell cannot inject CSS through this channel. (The boot script, 4.5, applies its own, narrower check to `c` values and is not a copy of this parser.)

### 4.3 Applying and removing (`sdk/js/src/mini.ts`)

`applyLook(raw)`:

0. **Remember.** Only when called from `applyPack` or `applyInitBundle` (a new `pack` message or bundle): `lastLook = parseLook(raw)`, stored unconditionally, including `null`. A re-run caused by a `contrast` message or a media-query change does not parse again and does not touch `lastLook`.
1. **Clear.** Remove the custom properties named in `LOOK_PROPS` and remove `data-look`. `LOOK_PROPS` is a frozen list exported from the SDK and derived from the slot table: every `--c-<variable>` a slot can emit (41 names). The style object is not scanned, so an app's own `--c-foo` on the root survives. A stale value from an earlier message or from the boot script is removed because the clear can name everything that can have been set: `parseLook` and the boot script each accept only names in `LOOK_PROPS` (4.2, 4.5), so no well-formed name outside the list is ever written (a test asserts that `LOOK_PROPS` equals the set of names `compileLook` can emit, and that both validators reject a well-formed name outside it, such as `foo-c`).
2. **Stop under high contrast.** If `root.dataset.contrast === "more"` or `matchMedia("(prefers-contrast: more)").matches`, stop here. Nothing is set.
3. **Use** `lastLook`. If it is `null`, stop.
4. **Set** each entry as `--c-<name>` with `style.setProperty`, then set `data-look` to the marks joined by a space. The attribute is set whenever `lastLook` has any entry in `c` or in `m`, so a look with variables and no marks gets `data-look=""` (the clamp of 2.1 row 31 needs `[data-look]` to match). It is left off only when both are empty, which `parseLook` turns into `null` and step 3 already stopped.

`applyPack(message)` calls `applyLook(message.look)` after it applies the tokens. **`look` absent means clear**: the `pack` message is a complete replacement, so a message without `look` removes the previous look. An old shell never sends `look`, so an app inside one never gets a look.

`lastLook` (a module variable) is stored even while high contrast is on. Steps 1 to 4 run again on the stored look when a `contrast` message arrives (after `dataset.contrast` is updated) and when the `(prefers-contrast: more)` media query changes, so leaving high contrast restores the look without a new `pack` message. `applyInitBundle` passes `look: m.packLook` into `applyPack`, so first content already has its look.

Why remove rather than rely on the kit's own contrast-more overrides: the kit tightens its tokens under `[data-contrast="more"]` and `@media (prefers-contrast: more)` with ordinary rules, and an inline value on the root would beat every one of them. So under high contrast the SDK takes its values off.

### 4.4 Forced colours, contrast-more, reduced transparency

| Mode | Behaviour | How it is proven |
|---|---|---|
| `forced-colors: active` | The UA forces colours and removes shadows, and it keeps the alpha of a background it forces, so a look's opaque fill would not be the kit's translucent one. So one ungated rule in `tokens.css` sets every non-radius look variable (fills, inks, elevations, the label weight) to `initial !important` on `:root`: it beats the inline value the SDK or shell writes, and each hook takes its kit fallback. Every additive rule (the ones that need a mark) is inside `@media not ((forced-colors: active) or (prefers-contrast: more))` and carries `:not([data-contrast="more"])`, so none applies. Hooked radius slots (segment, thumb, button, field, card, row) still apply, which keeps those shapes while colours are the system's. Shapes that come from a mark (pill tabs, round or dashed checks) do not. | `lookGated.test.ts` (A4) and the browser gate |
| `contrast: more` (setting or OS) | The SDK removes every `--c-*` and `data-look`; the kit draws its own high-contrast values. | `applyLook.test.ts` (A2) |
| `prefers-reduced-transparency` | Every fill the look can emit is an opaque `#rrggbb` (a test asserts it). Shadows may carry transparency, but they are decoration, not information. | `themeLook.test.ts` (A6) |
| `prefers-reduced-motion` | The look adds no `transition`, `animation` or keyframe. | `lookGated.test.ts` (A12) |

One kit rule needs a second rule beside it. `.dark .mini-seg .thumb` (`tokens.css:618`, specificity 0,3,0) already beats the forced-colours rule `.mini-seg .thumb` (0,2,0) today, so in the dark theme under forced colours the thumb is `#26262b`. Hooking it as `var(--c-thumb-c, #26262b)` would let a look's colour beat the system's. So K2 adds `@media (forced-colors: active) { .dark .mini-seg .thumb { background: #26262b; } }` directly after the hooked rule. It has no `var(--c-`, restores the literal, and is one of the two forced-colours rules the look's tests accept (the other is the `Group` border block of 2.3, K1). It is a new rule and is listed in `ADDED_RULES`; a test asserts the dark forced-colours thumb is `#26262b`.

### 4.5 First paint

An iframe would otherwise paint unthemed for a moment, until the `pack` message arrives. The boot parameter `mb` is already read by the boot script before first paint (`sdk/js/src/vite.ts:128-139`, emitted as `mini-boot.js`). It becomes `{ d, t, c, m }`; `c` and `m` are new.

The boot script reads `b.c` and `b.m` and applies them only if all of these hold, each entry independently:

- `typeof matchMedia === "function"` and `matchMedia("(prefers-contrast: more)")` does not match, and `(root.dataset || {}).contrast` is not `"more"` (the shell also omits `c` and `m` when the effective contrast is "more"); the script touches `matchMedia`, `dataset` and `setAttribute` only when `b.c` or `b.m` is present, and guards each (`root.setAttribute &&`), so a boot parameter without a look runs exactly the code it ran before;
- the key is a name from `LOOK_PROPS` without its `--c-` prefix: `vite.ts` imports `LOOK_PROPS` from `./themeLook` and writes the 41 names into the script text when it builds `BOOT_SCRIPT` (as an array tested with `indexOf`), so there is no key pattern and no length limit that could disagree with `parseLook` (4.2); the per-suffix value grammar is not checked here;
- the value of a `c` entry is shorter than 80 characters and matches the narrower whitelist `^[#a-zA-Z0-9%\s,-]+$` (no parentheses, no dot, no slash: nothing the app grammar of 3.2 needs, and nothing that can spell `url(x)`, `var(--a)` or `1.5px`). `compileLook` writes lowercase hex and integers only, so an uppercase letter is never needed and a test pins the output to lowercase. The whitelist the boot script already applies to `t` is **not** changed;
- at most 12 marks, each matching the mark regex;
- when it applies anything from `b.c` or `b.m` it also sets `data-look` to the accepted marks joined by a space (the empty string when there are none), under the same rule as 4.3 step 4.

Version mismatch cannot paint Mist in a frame (5.4): the old boot script ignores `c` and `m`, and an older shell sends neither. Boot memory in `localStorage` is not read by the SDK at all, so no `mini.packBoot` or `mini.packBoot.v2` entry reaches a frame.

The boot script is a first-paint approximation: it is cheaper than `parseLook` and so looser in one way only (it does not check the per-suffix grammar, though its character whitelist is stricter than the one for `t`). `applyPack` removes and rewrites everything from `parseLook` when the first message arrives, so the boot values never outlive first contact.

**Budget.** The encoded `mb` (the `encodeURIComponent` length of the JSON) must stay at or under **4,096 bytes for every built-in pack**. Measured on this tree with the real `packTokens` and `compileLook`:

| Pack | Encoded `mb` |
|---|---|
| The nine existing themes (dark, the larger mode) | 621 to 1,048 bytes (pearl is the largest at 1,048) |
| Mist before this feature (format 1 part only, with its six `x-` tokens) | 778 bytes light, 777 bytes dark |
| **Mist with its look** | **3,211 bytes light and 3,211 bytes dark (measured by `mist.look.test.ts`'s `bootParam` after the popover and dialog slots were added; it was 3,040 before them and 2,481 at the earliest measurement)** |

Mist uses about 78% of the budget (3,211 of 4,096 in both modes, as `mist.look.test.ts` builds it; it was about 74% before the four popover and dialog variables `pop-c`, `pop-r`, `pop-sh` and `dlg-r` were added, and about 61% at the earliest measurement; the split between the look and the rest below was not re-measured). (Its seven own `x-` tokens are part of `t`; the look's 1,703 was the encoded length of the compiled `c` and `m` alone, the 2,481 less the 778 of its format 1 part. It was 1,766 before the chip glyph slot was removed from Mist, which took one variable and one mark out.) For scale, the host's request-head limit is about 417,792 bytes (hyper 1.12.0, `DEFAULT_MAX_BUFFER_SIZE = 8192 + 4096 * 100`), and the worst case the value grammar allows is about 26 KB, so even a hostile file cannot approach it. The test that enforces the 4,096 is in `appLooks.test.ts` (it builds `mb` for every built-in pack and both modes).

---

## 5. Shell side

### 5.1 Parse (`ui/shell/src/state/themePack.ts`)

- `parseThemePack` (the closed key list at `:172`) gains `format`, `scales`, `components`, with the errors in section 1.
- After the existing `checkContrast`, for each mode: build the token map (the seven resolved surfaces from `readPalette` at `:111`, plus `ink`, `ink2`, `muted`, `faint`, `accent`, `on-accent`, `hair`, `find`, `on-find` and every `x-*` the file defines; a three-digit `#rgb` value is expanded to `#rrggbb` here, in the map and in the accent passed on, because `compileLook` accepts only the long forms and `readPalette` is not changed); call `compileLook(source, tokens, { target: "app", accent: pack accent })` once. A thrown `Error` becomes a parse error with its message. Then run the checks in section 1.6 with `parseColor`, `blendOver` and `contrastRatio` from `@mini/kit`. The contrast code lives in the shell, because the SDK has no kit dependency.
- `ThemePack` gains `format: 1 | 2` and `look?: { scales; components }`. Format 1 packs have `look` undefined.
- `packTokens` (`:280`) is unchanged. A new `packLook(pack, mode, accent)` returns `compileLook(pack.look, tokensFor(mode), { target: "app", accent })`, or `{ c: {}, m: [] }`.
- **Persistence round trip.** `packFile` (`:500`) rebuilds a file from named fields, so it must be taught the new ones: it writes `format: 2`, `scales` and `components` when `pack.format === 2`, and writes nothing new for a format 1 pack, so a format 1 export is byte-identical to today's. `readInstalledPacks` (`:539`) parses through `parseThemePack`, so installed packs round-trip through the same validation. `extendPack` (`:601`) deep-merges `scales.radii`, `scales.shadows` (by name) and `components.<name>.<state>` (by slot), the child winning, building new objects (never assigning by a theme-supplied key into an existing one), and the result is validated again. A test (`themePack.look.test.ts`) exports Mist with `packFile`, parses it, and compares deep-equal.

### 5.2 Per-mode checks on slot fills

Section 1.6 is the rule set. In plain words: each fill is treated as an eighth surface and must keep all four text greys readable on it; an ink must read on the fill it sits on; the field and the popover keep an edge that stands apart from every surface by a hairline's weight; an accent-derived fill must survive the worst accent. All numbers are computed per mode, and the Mist numbers are in section 8.

### 5.3 The generated stylesheet

`themePackCss` (`:371`) already writes, per pack, rules scoped by `const on = [data-theme-pack="id"]`, `:root:not(.dark)${on}` for light and `:root.dark${on}` for dark. A new `lookCss(pack)` appends the look, using `compileLook(…, { target: "css" })` per mode (so `$accent` follows the person's accent live with no message). The pattern, for a pack `mist`:

```css
:root:not(.dark)[data-theme-pack="mist"]{--c-seg-c:#f4f4f4;--c-seg-r:999px;/* …every variable, light values… */}
:root.dark[data-theme-pack="mist"]{--c-seg-c:#1f1f1f;--c-seg-r:999px;/* …dark values… */}
:root[data-theme-pack="mist"][data-contrast="more"]{--c-seg-c:initial;--c-seg-r:initial;/* …every name… */}
@media (prefers-contrast: more){:root[data-theme-pack="mist"]:not([data-contrast="more"]){--c-seg-c:initial;--c-seg-r:initial;/* …every name… */}}
```

Why this shape: the two mode rules have specificity 0,3,0 and carry no `:not(...)`. The two reset rules also have 0,3,0 and come **after** them, so they win. The reset sets each variable to `initial`, which makes `var(--c-x, <today's literal>)` fall to the literal, so the kit's own high-contrast drawing is untouched. (An earlier draft put `:not([data-contrast="more"])` on the base rule; that raises it to 0,4,0, beats the reset, and was wrong. A test asserts the order and the specificities.) The reset names are written once, shared by both modes, since the names are the same in both. Measured on Mist, the whole addition is about **3,973 bytes**.

The marks are not in the stylesheet. `paintPack` (`:442`) writes `data-look` (marks joined by a space; the empty string when the look has variables and no marks) onto the root whenever the compiled look has any variable or mark, and removes it when the look is empty. Marks do not depend on the mode, because components do not.

A pack whose accent-derived values use `color-mix` relies on browser support for it inside a custom property. If it is unsupported, such a property is invalid at computed-value time and reads as unset, **not** as the fallback, so the value is lost. The affected values in Mist are the accent tile fill and shadow and the field glow, and the baseline for `color-mix` is roughly Chrome 111, Safari 16.2 and Firefox 113. Whether the host webview meets that has not been checked (section 10).

### 5.4 Boot memory and first paint of the shell

- Boot memory is split by format. `applyThemePack` writes a **format 2** pack's boot entry under `mini.packBoot.v2` (`PACK_BOOT_V2_LS`) and a **format 1** pack's under `mini.packBoot` (`PACK_BOOT_LS`, as before). Each write clears the other key, and `applyThemePack(null)` clears both. The reason: a shell from before format 2 reads only `mini.packBoot` and paints that entry's `css` and `attrs` whenever its id matches `mini.themePack`, so a format 2 sheet in that key made an older shell flash a half-applied Mist on a rollback. An older shell now finds nothing under its key for a format 2 pack, paints nothing, and leaves `mini.themePack` alone, so rolling forward keeps the choice.
- `rememberBoot` keeps an explicit attribute list, `["data-theme-pack","data-pack-working","data-pack-narrow","data-frame",...frameMarks]`. It gains `"data-look"`. `applyThemePack(null)` removes a list of attributes. It gains `"data-look"`.
- The first-paint script in `ui/shell/index.html` reads `mini.packBoot.v2` first, then `mini.packBoot`. `ui/shell/bootPacks.ts` builds the boot table from `BUILTIN_PACKS` through a stand-in root, so Mist's first paint on a current shell comes from the built-in table and not from either key; the v2 key serves a person's own format 2 packs. `index.html` sets every `p.attrs`, so `data-look` reaches first paint. The look's CSS is part of `themePackCss`, so it is in the boot table for every pack that has one (about +4 KB for Mist). The comment in `bootPacks.ts` now names both keys.
- The old first-paint script is tested by `themePack.bootMemory.test.ts`, which runs `index.html` from commit `d6ffda013`, pinned as the fixture `themePack.bootMemory.oldIndex.html` (header: commit and `git show` command; one assertion compares it with git history and is skipped, not failed, when the commit is not in the checkout) and asserts that a format 2 pack leaves no `#mini-theme-pack` style and no `data-look` or `data-theme-pack` mark, and that `mini.themePack` survives. That test covers only a stored entry under `mini.packBoot`, because the old script has no Mist entry of its own. The warm start of the current script is `themePack.bootWarm.test.ts`: it builds the boot table through the real `bootPacks()` plugin on the real `index.html`, chooses Mist with no stored copy, and asserts that Mist's sheet and `data-look` are on the root after the script runs, in light and dark, and are the ones `applyThemePack` writes afterwards.
- A copy that a build from before this change wrote to `mini.packBoot` for a format 2 pack is painted once by the new shell and removed on the first apply. No such build was ever released: Mist (`f7ea929c8`, registered in `60b810fbb`) and format 2 date from 2026-12-11, the format 2 boot memory was split in `c48c6844e` the same day, and the only releases and source tags (`v0.1.1-beta.1`, 2026-11-18, `v0.1.1-beta.2`, 2026-11-25) predate them and contain neither `themePack.ts` nor Mist. The window exists only in a development checkout that ran a build between `60b810fbb` and `c48c6844e` (section 10).
- The SDK's first paint in `sdk/js` has no `packBoot` reference, so app frames have no stored boot entry to flash from, and no app-side change was made. An app frame cannot paint Mist across a version mismatch. Old SDK in a new shell: `withBoot` sends `{d,t,c,m}`, but the old `BOOT_SCRIPT` reads only `b.d` and `b.t`, and the old `applyPack` reads `tokens`, `layout` and `frame` and ignores `look`, so the frame gets the pack's token colours as for any pack and no look. New SDK in an older shell: that shell's `withBoot` sends `{d,t}` with no `c` or `m`, so the new script applies no look; its `pack` message has no `look`, so `parseLook` gives null and nothing is painted; and for a format 2 pack it cannot read the pack, finds no id, and sends no tokens at all.

---

## 6. Shell chrome

The sidebar and top bar are the shell's own controls, not the kit's, so they read the compiled values themselves. All reads are `var(--c-x, <today>)`, and the reset in 5.3 makes them fall to today under high contrast. Line numbers are as of `a0354c4bd`; match the rule text.

| Shell part | File and rule | Reads | Today |
|---|---|---|---|
| Sidebar row corner | `ui/shell/src/sidebar.css`, `.sb-item` `border-radius` (`:117`) | `var(--c-row-r, 7px)` | `7px` |
| Sidebar row hover fill | the rule `.sb-item:hover { background: … }` (`:118`), not the variable | `var(--c-row-hov-c, var(--sb-fill))` | `var(--sb-fill)` |
| Sidebar row selected fill | the rule `.sb-item.sel { background: … }` (`:119`), not the variable | `var(--c-row-sel-c, var(--sb-sel))` | `var(--sb-sel)` |
| Sidebar row selected fill, window not key | `.sb-item.sel` is taken out of the shared inactive rule (`:549`) and given its own rule of the same specificity (0,4,1) straight after it: `html.mini-inactive .sidebar .sb-item.sel { background: color-mix(in srgb, var(--c-row-sel-c, var(--sb-sel)) var(--inactive-sel, 55%), transparent) }`; the shared rule keeps every other selector and its declarations | as written | `color-mix(in srgb, var(--sb-sel) var(--inactive-sel, 55%), transparent)` |
| Sidebar search field corner | `.search-pill` `border-radius` (`:91`) | `var(--c-field-r, 9px)` | `9px` |
| Top bar selected layout button | `ui/shell/src/styles.css`, `.tb-layouts .ib[data-on="1"], .tb-layouts .lp-btn[aria-expanded="true"]` `background` (`:59`); the hover rule at `:61` keeps its own `background` too | `var(--c-tab-sel-c, var(--sel))` in both | `var(--sel)` |

Why the rules and not `--sb-fill` and `--sb-sel`: those two variables also colour the pinned apps, the app buttons, the piles and the rail (`:98-111`, `:190`, `:286-288`), which are not list rows and must not follow `row.hover.fill` or `row.selected.fill`. Hooking the three `.sb-item` rules changes exactly the sidebar's list rows; every other reader of the variables is untouched. The sidebar's hover is drawn over the sidebar plane (`side`), not over the page, so Mist's `row.hover.fill` must differ from `side`; it does (1.06:1 light, 1.06:1 dark, section 8.1), and `mist.look.test.ts` asserts it.

Not read by the sidebar: label weight and case (the sidebar's labels are not the kit's uppercase `.cap`); the selected-row ink (`row.selected.ink`: the sidebar's selected label is already `--sb-label`, which is `--ink`); `row.selected.tile-fill` and `row.selected.badge-fill` (the sidebar's rows hold no kit `.mini-tile` or `.mini-badge`; these two slots are for kit list rows only, rows 12 and 13, section 10 item 15); and `--sb-selshadow`, the sidebar's own selection shadow (`sidebar.css:20` and `:56`, read by `.sb-item.sel` and by the pinned apps, app buttons and rail). No slot replaces it (a `row` has no elevation slot), so `.sb-item.sel` keeps `box-shadow: var(--sb-selshadow)` under every look, and C1 does not touch it. `.tb-chip` has no radius of its own, so it is left alone. A test (`sidebarLook.test.ts`) reads both files and asserts each hook has the fallback shown, that no other `--c-` read exists, and that the removed-fallback CSS equals the CSS at HEAD. The one existing test that reads the old text of a rule changed here, `ui/shell/src/frame/continuity.ui.test.ts:62-63` (`.sb-item.sel` contains `background: var(--sb-sel)`), is updated in the same phase (plan C1) to the hooked text `var(--c-row-sel-c, var(--sb-sel))`.

Two more shell surfaces read the look: the launcher's app tile `.lc-ico` and the settings group card `.set-group` (section 2.1). The launcher reads `var(--c-tile-c, var(--raised))`, `var(--c-tile-r, 9px)` (13px for the pinned tiles) and `var(--c-tile-sh, var(--card-shadow))`; the settings card reads `var(--c-group-c, var(--raised))`, `var(--c-group-r, var(--r-xl))` and `var(--c-group-sh, var(--card-shadow))`. The leading glyph tile of entry-point rows reads the accent tile: `LeadTile` (`ui/shell/src/frame/LeadTile.tsx`, styled by `leadTile.css`) wraps a kit `Tile` in a `display: contents` span, so layout does not change. Inside it, `.lead-tile > .mini-tile` reads `var(--c-tilea-c, var(--c-tile-c, var(--raised)))` for the fill and `var(--c-tilea-sh, var(--c-tile-sh, var(--pill-shadow)))` for the shadow, which are the kit's `.mini-tile` values when no look is set. The glyph ink is `var(--lead-ink, var(--ink))`, where `--lead-ink` is a `color-mix` of `--accent-text` over the tile fill that is valid only while `--c-tilea-c` is set. It reaches the command palette's result tiles (every non-bot result kind and the preview, not only apps and actions), the Settings engine cards, and the onboarding engine step and provider choice tiles. A tile with an inline `bg`, `color` or `radius` keeps it (section 10, item 6). Under Mist the glyph measures 7.50:1 in light and 6.65:1 in dark on the tile (real Chrome, `ui/shell/src/frame/leadTile.browser.mjs`, using Mist's tile-accent values copied into the test, not the compiled pack). The tile has no hairline ring, because the `tile-accent` slot supplies a fill and a foot shadow only. Beyond the rows above, the classic shell's own stylesheets outside `ui/shell/src/frame/frames/` (36 files: the frame, the sidebar parts, the pages for settings, library, onboarding and menubar, the launcher, the approval card, the quick styles and the layout picker) read the radius, fill and shadow variables of the control each draws, under the same rule as apps (section 7.1): every read is `var(--c-x, <today>)`, and the declaration with its hooks reduced to their fallbacks is the declaration the merge-base had. The window frames of the other themes under `ui/shell/src/frame/frames/` do not read look variables (section 10, item 8). Mist uses the classic frame, whose sidebar is the one in the table. The shell's zero-change proof for these reads is `ui/shell/src/sidebarLook.test.ts` and `ui/shell/src/groupTileLook.test.ts`, which share `ui/shell/src/cssLookSupport.ts`. Each compares, declaration by declaration, the file with its hooks reduced to their fallbacks against the same file at the pinned base `a0354c4bd`, so it stays valid when main edits other lines of the file; `LOOK_ADOPTION_BASE` overrides the base.

---

## 7. App adoption

After the core is in, each app stylesheet may read the look, so a theme reaches app-drawn controls too. The change is mechanical and must change nothing for an existing theme (the `--c-*` variable is unset there and the fallback is the old literal).

### 7.1 Mapping rule

For a declaration in an app's stylesheet whose element is a control kind in the slot table, replace the value (or the whole value, never a part of a list) with `var(--c-<variable>, <the same value>)`. The first table is for literals; the second is for values that are already kit tokens. The decision procedure follows them.

| The literal is | Rewrite to |
|---|---|
| a `border-radius` on a button | `var(--c-btn-r, <literal>)` |
| a `border-radius` on a text field, search box or input | `var(--c-field-r, <literal>)` |
| a `border-radius` on a card or panel that is drawn as a card | `var(--c-card-r, <literal>)` |
| a `border-radius` on a list row | `var(--c-row-r, <literal>)` |
| a `border-radius` on a chip or tag | `var(--c-chip-r, <literal>)` |
| a `border-radius` on a tile or an icon tile | `var(--c-tile-r, <literal>)` |
| a `border-radius` on a badge or count | `var(--c-badge-r, <literal>)` |
| a `box-shadow` that is a card elevation | `var(--c-card-sh, <literal>)` |
| a `box-shadow` that is a button elevation | `var(--c-btn-sh, <literal>)` |
| a `border-radius` on a segmented track | `var(--c-seg-r, <literal>)` |
| a `border-radius` on a segmented thumb or the button over it | `var(--c-thumb-r, <literal>)` |
| a `border-radius` on a group card | `var(--c-group-r, <literal>)` |
| a `box-shadow` that is a field's rest or hover shadow | `var(--c-field-sh, …)` and `var(--c-field-hov-sh, …)` |
| a `box-shadow` that is a button's hover shadow | `var(--c-btn-hov-sh, <literal>)` |
| a `box-shadow` that is a tile, a segmented thumb or a group elevation | `var(--c-tile-sh, …)`, `var(--c-thumb-sh, …)`, `var(--c-group-sh, …)` |

| The value is already the kit token in the "Today" column of section 2 for this slot (`var(--fill2)` on a chip, `var(--hover)` on a row hover, `var(--sel)` on a selected row, `var(--card-shadow)` on a card, `var(--pill)` on a button, …) | `var(--c-<variable>, <that token>)` |
|---|---|

**Decision procedure**, for each `border-radius`, `box-shadow` and `background` in a stylesheet:

1. If section 7.2 excludes it, leave it.
2. Name the control the rule draws (button, field, card, row, chip, tile, badge, segmented, group). If it is none of them, leave it.
3. A radius: its whole value must be one literal length or one kit radius token (`--r-2xs` to `--r-3xl`) (a multi-value radius such as `0 14px 14px 0` is left whole). A token the stylesheet itself declares from kit tokens or literal lengths (`--tb-radius: var(--r-md)`) is accepted too, and a chip's `--c-chip-r` may fall back to `var(--r-pill)`; a local token that is not declared that way cannot be a fallback. A percentage, a list, `--r-round` and, outside chips, `--r-pill` stay unhooked. A field rule that is also drawn on a growable box (a `textarea`, or any rule with a `min-height` and no `height`) takes the clamp form `min(var(--c-field-r, X), 16px)`, where X is a px length of at most 16px or a kit token, so a 34px field radius cannot turn a tall box into a stadium; a rule shared by an input and a textarea is clamped whole, so a single-line field in that rule also caps at 16px (vault, portal and remote). A shadow: map it only when the whole value is exactly the slot's "Today" value or an elevation the control owns; a list of layers that mixes a ring with something else is left whole. A hairline ring (`inset 0 0 0 1px var(--hair)`) is an outline, not an elevation, and is left alone unless it is the control's own whole `box-shadow` and the control is a card, field or chip.
4. A fill: map it only when its current value is exactly the kit token in the "Today" column. One exception: a surface that really is the group card or the tile (the settings `.set-group`) may hook its fill with its own current kit-token value as the fallback, which is deliberate.
5. **All or none.** A rule's twins (its `:hover`, its `.dark` or `[data-theme]` variant, its `[aria-pressed]` or selected form) are converted together or not at all, so a look never half-themes one control. A hover rule that shares a stem with a hooked rule must hook the same variable: a card's `:hover` shadow reads `--c-card-sh`, so a hover change cannot show through under a look. A rest `background` of `transparent`, `none` or `inherit` is a reset, not a twin, and is exempt from the twin rule (not so for `.dark` or `[data-theme]` forms, and not for a `box-shadow`); authors need no workaround. (An earlier round rewrote about a dozen rules to `background-color: transparent`; they were reverted, because the longhand does not reset `background-image`.)
6. Keep the literal as the fallback; change nothing else.
7. **Chip edge.** A rule that hooks `--c-chip-c` must write `box-shadow: var(--c-chip-sh, none)`, its own shadow, or `box-shadow: none` on a toned or pressed variant, so a look's chip fill never loses or doubles its edge.
8. **Pairs.** A rule that hooks `--c-row-sel-c` or `--c-row-hov-c` must hook `--c-row-r` on the same element (strict: a failure). So is every other pair of the table in `tools/look-adoption-fills.mjs`: a rule that hooks the fill of a card, tile, group, button, segmented control, thumb, badge or chip must hook its radius (and, for card, tile, group, button, segmented and chip, its shadow) on the same element. The "half" column of `--report` counts only pairs a table entry marks `strict: false`; none is, so it reads 0. A missing radius or shadow counts only while the element still has one the hook could take (a pill or circle is a radius). Only a pill-radius slot (`chip`, `badge`, `button`, `seg`, `thumb`) may fall back to `var(--r-pill)`; a chip may also fall back to a stylesheet-declared alias of it.
9. **Zero change per declaration.** Every hooked declaration is proved against the merge-base: the fallback equals the value the same property had in the base rule, matched per selector part so a rule that was split still proves (a comma list is read one selector at a time, in the same at-rule). Not part of the no-history `--structure` mode.

Worked examples:

| Before | After | Why |
|---|---|---|
| `.btn-x { border-radius: 7px }` | `border-radius: var(--c-btn-r, 7px)` | a button radius, one literal |
| `.card-y { border-radius: 0 14px 14px 0 }` | unchanged | multi-value radius, left whole |
| `.chip-z { background: var(--fill2); border-radius: 5px }` | `background: var(--c-chip-c, var(--fill2)); border-radius: var(--c-chip-r, 5px)` | both match the Today column |
| `.row-a:hover { background: var(--hover) }` and `.row-a.on { background: var(--sel) }` | both converted (`--c-row-hov-c`, `--c-row-sel-c`) | twins, all or none |
| `.dot { border-radius: 50% }` | unchanged | a swatch, section 7.2 |
| `.field-b { box-shadow: inset 0 0 0 1px var(--hair), 0 0 0 3px var(--focus-ring) }` | unchanged | a ring and a focus ring in one list |

`node tools/check-look-adoption.mjs` has three modes: full (all rules, proof against the merge-base), `--structure` (every rule but the merge-base proof; no git history needed; run by the gate and by CI) and `--report` (per stylesheet, the radius, shadow and fill declarations an app could still hook, plus the "half" column (0 while every pair is strict); upper bounds, because the control a rule draws is not checked). `LOOK_ADOPTION_BASE` sets the base commit. The checker reads the tracked `apps/*` stylesheets with the app profile and the shell stylesheets (`ui/shell/src/**`, except the themes' packs and the frames under `frame/frames/`) with the shell profile. The shell profile differs in one rule: a hooked fill needs no fill fallback row of the slot table, because the shell's own palette supplies the fallback; the fallback must still be text-identical to the declaration it replaces. Both profiles accept a radius fallback that is one literal length, a kit radius token, an app- or shell-local token declared from those, or a list of two to four such values (`8px 8px 0 0`), and refuse any other shape.

### 7.2 When to leave a literal alone

- Focus rings and anything for `:focus-visible`.
- Shapes written for forced colours (`inset 0 0 0 1px currentcolor`, `canvastext`, `canvas`).
- `@keyframes` and anything that is animated.
- Layout and decoration: a radius that makes a swatch, a dot, an avatar or a scrollbar thumb; `50%` circles.
- Tiny inner swatches (3px and 5px radii) unless the element is a chip, a tile or a segmented thumb (a thumb is never exempt by size).
- A radius with more than one value, and a list of shadow layers that mixes a ring with anything else (left whole).
- Twins of a converted rule are all converted or none (7.1, step 5); if one twin must be left alone, leave all.
- One-off ornaments, hero blocks, charts and canvases.
- A literal whose element is not one of the 14 components.

### 7.3 What was counted

Counts, from the tree at `a0354c4bd` (before adoption) and from this branch (after). Definitions: a **strict** literal is a value with no `var()` at all; a **mixed** value has literal geometry and a `var()` colour (`0 0 0 1px var(--hair)`). At `a0354c4bd` there were 35 top-level stylesheets under `apps/*` (the proposal's 59 was wrong), of which 30 carried a literal radius or shadow. The checker's file list is longer, because it also reads the sectional and nested stylesheets (`apps/portal/src/sections/*.css`, `apps/agent/src/ui/*/*.css`, `apps/canvas/src/*.css` and so on): **39 stylesheets**, all of which pass `node tools/check-look-adoption.mjs`. `node tools/check-look-adoption.mjs --report` on this branch lists, as upper bounds, **288 radius, 290 shadow and 276 fill declarations** an app could still hook, spread over **34 of the 39** stylesheets (and, in its separate shell section, 391, 334 and 166 over 93 of the 116 shell stylesheets), and **0** controls that read a fill but not the radius or shadow that goes with it (the "half" column; it was 2 before every pair became strict, one each in `agent.css` and the dashboard stylesheet). The report is a guide to what is left, not a list of mistakes: it does not check which control a rule draws, so it counts a chart bar, a swatch and a popover with the buttons. The claim in earlier revisions that five stylesheets have nothing to convert is withdrawn: the three moldable and portal files in that list (`moldable/src/styles.css`, `moldable/src/ui/surfaces.css`, `portal/src/sections/messages.css`) now carry hooks (7, 11 and 6) and still list some declarations in `--report`; only the two `stage.css` files carry none. The `lint-style` baseline fell with the conversions (it now counts radius 190 and shadow 228 across the repository).

`tools/lint-style.mjs` removes `var(...)`, fallbacks included, before it counts literals, so `var(--c-btn-r, 7px)` removes one literal from the count: adoption lowers counts and never raises them. The plan says how to lock the gain in.

### 7.4 Notes from the adoption passes (departures and what was left)

These are what the engineers who converted each app found. They record decisions, not rules: the rules are 7.1 and 7.2, and the checker enforces them.

- **Strict pairs.** Pass 3 converted the controls the table pairs (cards, tiles, groups, buttons, segmented controls, thumbs, badges, chips) in the agent, dashboard, remote, builder, teamboard, terminal, reader, canvas, island, schedule, editor, creative, vault, recipes, notes, moldable, portal and browser stylesheets. A fill that exactly equals a kit token hooks with it; a fill that differs (Mist's own hover or selected value, a hairline ring, a tinted wash) stays literal and keeps its radius literal too, because the pair is all or none. A radius that is a pill on a slot outside the pill slots is left literal, and a control inside a clamped growable box keeps its px size. Declarations `--report` still lists are upper bounds (limit 23); Mist hover and selected rendering of the converted controls was reasoned from `theme.json` values, not rendered in every app (limit 22).
- **Pairs and rows.** A hover or selected fill is hooked only on a rule whose element also hooks `--c-row-r` (the strict pair of 7.1). A `:hover` rule that shares a stem with a hooked rule hooks the same variable. Where a rest rule has `background: transparent`, that is a reset and is exempt from the twin rule (no `background-color: transparent` workaround is needed, and this branch adds none).
- **A focus rule that restates a radius** makes a themed radius snap back when the control is focused (`.lk:focus-visible` in the dashboard). Such a rule is hooked with the same variable, or split; the dashboard's `.li-main` focus rule was split.
- **Splits.** A rule shared by controls of different kinds is split before it is hooked. Builder's `studio.css` has `.block-grid button` (button radius) apart from `.studio-layer, .layer-tree button` (row radius and fills), and `.bd .btn` apart from `.bd .inp, .bd select.inp` in `styles.css`. The zero-change proof matches per selector part, so a split rule still proves against the merge-base.
- **Fields.** A rule shared by an input and a textarea is clamped whole, so single-line fields in vault, portal and remote cap at 16px under a look. A local variable such as `var(--tb-radius)` can be a fallback only when it is declared from kit tokens or literal lengths in the same stylesheet. Builder's local `--r-in`, `--r-panel` and `--r-tile` qualify; its `.code`, `.skill-steps textarea`, `.sa-in` and `.studio-inspector textarea` are growable boxes whose clamp would need a px size the checker cannot read from a local token, so they stay unhooked.
- **Segmented.** `seg-c` falls back to `var(--fill2)`, while Focus's segmented track uses `var(--fill)`; only `--c-seg-r` is hookable there.
- **Cards and rings.** A card hook on a bordered panel adds Mist's ring on top of the 1px hairline, so the panel shows a double edge. If that is unwanted, the fix is Mist's card shadow in `theme.json`, not the app. A ring is hooked only with the element's own fill hooked, or on a card or panel whose edge the elevation replaces; a button whose only edge is its ring takes `--c-btn-r` only.
- **Dashboard.** It has components to convert (56 hooked declarations). `.mk-metric-pill` is a tile. `.inbox-selected` reads `--c-row-hov-c`.
- **Agent.** The kit's `.row` radius and hover are hooked (`var(--c-row-r, var(--r-sm))`, `var(--c-row-hov-c, var(--hover))`). The Agent list's hover depends on the cascade between `.ag-list .row { background: transparent }` and `.row:hover`, both (0,2,0), where the later stylesheet wins: `agent.css` loads after the kit, so the Agent list probably shows no hover today. That was reasoned, not browser-checked.
- **Portal.** `messages.css` rules `.msg-row` (and hover and `aria-current`), `.msg-people li` (and `aria-selected`) and `.msg-row-icon` are converted; the dead `.portal-page .card` rule was removed; `--pt-btn-radius` is accepted as a fallback (`.portal-page .btn` takes `var(--c-btn-r, var(--pt-btn-radius))`) and the portal chip falls back to `var(--r-pill)`.
- **Builder.** `.bd .btn` and `.bd .btn.sm` take `--c-btn-r`; `.bd .inp` takes `--c-field-r`; rows (`.srow`, `.cap-h`, `.bp`, `.sa-opt`, `.sa-part`, `.more > summary`) take `--c-row-r` with their hover and selected fills; cards (`.panel`, `.skill`, `.draftbar`, `.db-sheet`, `.st`, `.st-card`, `.sa`, `.sa-win`, `.rp-take`) take `--c-card-r`; tiles (`.bp-tile`, `.ico`, `.db-ico`) take `--c-tile-r`. `.ws-list > li` in `studio.css` stays unhooked, because `--r-in` is declared in `styles.css` and not in that stylesheet.
- **Left as literals by decision.** The teamboard and terminal tab, chart elements, callouts and popovers, `.vi-status`, `.pill-wrap` and the other rules named in each app's ledger. `--report` lists them as upper bounds.
- **Not converted, owner decision.** Remote's `--tb-pill` base needs a base change, and schedule's `.chip.on` too. Creative's `.session-open:hover` reads `var(--row, var(--sel))`, which is invalid today, so no hover paints; fixing it changes the default look. Teamboard's `.inp.notes` has a dead `line-height: 1.45`.

---

## 8. The Mist theme file

Mist is the first user of the format. Its id is `mist`; the gallery line is "A pale page where grey is the only grouping. Colour is kept for tiny marks and one gentle blue." It is a **classic-frame** pack (`frame: "classic"`, `layout.sidebar: "full"`, the classic labelled sidebar), so the Classic layout is kept; classic is an allowed frame for a built-in pack (`apps/theme-dusk` is one). `material` is `solid`, which format 2 requires.

The look, in words: two surfaces (white and one light grey grouping fill) with hairlines; quiet sentence-case grey labels; pill tabs; a grey pill segmented track with a white raised thumb; a selected row that is a grey rounded card whose tile and count badge turn white; white pill chips with a hairline and a faint shadow (in dark the chip is a step lighter than the ground, 1.06:1, and Mist sets no chip glyph colour); hairline cards at 16px; a borderless grey group card at 26px; floating panels (menus, popovers, hover cards) on the raised surface at 16px with a hairline ring and one soft drop shadow, a little deeper than a card's because they float, and dialogs and side panels at 26px, the group's radius; quiet grey buttons; a dashed circular checkbox whose ring is an opaque grey, not a hairline; a field at 34px radius with a soft glow that follows the person's accent and an edge held at the 3:1 floor. The selected row darkens its text from muted to ink, because the grey fill alone is about 1.16:1 on white. Hover and selected are drawn from their own tokens (`x-soft`, `x-pick`), not from the grouping grey `x-fill`, so a hovered row differs from the sidebar plane (`side`) and a selected row is darker than a hovered one. The glow, the checks and the accent tile follow the person's chosen accent. The dark values are invented here and adjusted only where the repository's contrast rules forced it.

The file, to be saved as `ui/shell/src/themes/mist/theme.json` exactly as printed:

```json
{
  "kind": "pack",
  "theme": {
    "format": 2,
    "id": "mist",
    "name": "Mist",
    "material": "solid",
    "radius": 1,
    "frame": "classic",
    "layout": { "sidebar": "full" },
    "backdrop": { "particles": "none", "light": "top-left", "glow": 0, "shade": 0, "grain": 0 },
    "tokens": {
      "light": {
        "ground": "#ffffff", "raised": "#ffffff", "ink": "#111111", "muted": "#606060", "faint": "#6c6c6c",
        "accent": "#2f6bd0", "on-accent": "#ffffff",
        "desk": "#f4f4f4", "side": "#f9f9f9", "wash": "#f4f4f4", "raised2": "#f4f4f4", "field": "#ffffff",
        "hair": "#0000000f",
        "x-fill": "#f4f4f4", "x-pick": "#eeeeee", "x-soft": "#f2f2f2", "x-lift": "#ffffff", "x-chip": "#ffffff", "x-shade": "#111111", "x-check-ring": "#888888"
      },
      "dark": {
        "ground": "#141414", "raised": "#141414", "ink": "#f2f2f2", "muted": "#a8a8a8", "faint": "#999999",
        "accent": "#7ba5ee", "on-accent": "#0b1220",
        "wash": "#1f1f1f", "field": "#141414",
        "hair": "#ffffff1a",
        "x-fill": "#1f1f1f", "x-pick": "#282828", "x-soft": "#222222", "x-lift": "#2e2e2e", "x-chip": "#1a1a1a", "x-shade": "#000000", "x-check-ring": "#8a8a8a"
      }
    },
    "scales": {
      "radii": { "pill": "round", "btn": 12, "tile": 10, "row": 14, "card": 16, "group": 26, "field": 34, "pop": 16, "dialog": 26 },
      "shadows": {
        "lift": [{ "y": 1, "blur": 3, "color": "$x-shade@12" }],
        "chip": [{ "spread": 1, "color": "$hair" }, { "y": 1, "blur": 2, "color": "$x-shade@8" }],
        "cardsh": [{ "spread": 1, "color": "$hair" }, { "y": 1, "blur": 1, "color": "$x-shade@6" }],
        "pop": [{ "spread": 1, "color": "$hair" }, { "y": 12, "blur": 32, "color": "$x-shade@16" }],
        "glow": [{ "spread": 1, "color": "$hair" }, { "y": 8, "blur": 40, "color": "$accent@16" }],
        "glow-hov": [{ "spread": 1, "color": "$ink@14" }, { "y": 8, "blur": 40, "color": "$accent@22" }],
        "foot": [{ "spread": 1, "inset": true, "color": "$accent@14" }, { "y": -2, "inset": true, "color": "$accent@22" }]
      }
    },
    "components": {
      "tab": { "rest": { "shape": "pill" }, "selected": { "fill": "$x-pick" } },
      "seg": { "rest": { "fill": "$x-fill", "radius": "$pill" } },
      "seg-thumb": { "rest": { "fill": "$x-lift", "radius": "$pill", "elevation": "$lift" } },
      "row": { "rest": { "radius": "$row" }, "hover": { "fill": "$x-soft" }, "selected": { "fill": "$x-pick", "ink": "$ink", "tile-fill": "$x-lift", "badge-fill": "$x-lift" } },
      "tile": { "rest": { "fill": "$x-fill", "radius": "$tile", "elevation": "none" } },
      "tile-accent": { "rest": { "fill": "$accent@8", "elevation": "$foot" } },
      "badge": { "rest": { "fill": "$x-fill", "radius": "$pill" } },
      "chip": { "rest": { "fill": "$x-chip", "radius": "$pill", "elevation": "$chip" } },
      "button": { "rest": { "fill": "$x-fill", "radius": "$btn", "elevation": "none" }, "hover": { "elevation": "$lift" } },
      "check": { "rest": { "shape": "circle", "edge": "dashed" } },
      "field": { "rest": { "radius": "$field", "elevation": "$glow", "placeholder": "accent" }, "hover": { "elevation": "$glow-hov" } },
      "card": { "rest": { "radius": "$card", "elevation": "$cardsh" } },
      "group": { "rest": { "fill": "$x-fill", "radius": "$group", "elevation": "none" } },
      "label": { "rest": { "weight": 500, "case": "plain" } },
      "popover": { "rest": { "fill": "$raised", "radius": "$pop", "elevation": "$pop" } },
      "dialog": { "rest": { "radius": "$dialog" } }
    }
  }
}
```

Light and dark values are in `tokens.light` and `tokens.dark`. Mist has seven own tokens (`x-fill`, `x-pick`, `x-soft`, `x-lift`, `x-chip`, `x-shade`, `x-check-ring`; the limit is 24). The field edge has no token of its own: at rest it is the theme's `hair` (light `#0000000f`, dark `#ffffff1a`), the line a card and a chip carry, and on hover it is `$ink@14`. The popover edge has none either: its ring is the same `hair`, and its drop shadow is `x-shade` at 16% (`0 12px 32px`, against a card's 6% at `0 1px 1px`). The popover fill is the theme's `raised` surface, so a menu is white in light and `#141414` in dark, the colour of the ground, and in dark it is told from the page by its ring and shadow alone. The popover radius is 16 (the card's) and the dialog radius 26 (the group's); each has its own name in `scales.radii` (`pop`, `dialog`). `x-check-ring` (light `#888888`, dark `#8a8a8a`) is the unchecked checkbox ring, an opaque grey in both modes (the earlier ring was a translucent hairline, and in dark it was barely visible). `x-chip` (light `#ffffff`, dark `#1a1a1a`) is the chip's own fill, so it can be tuned for the washes of C5 without moving the segmented thumb and the selected row's tile and badge, which share `x-lift`. Dark `desk`, `side`, `raised2` and `ink2` are not set; the parser derives them (`readPalette`), and the numbers below use the derived values.

### 8.1 Contrast numbers

Computed by a script with the repository's own formulas (WCAG 2 relative luminance; `PACK_TEXT_MIN` 4.5 for ink, ink2, muted and faint on the seven surfaces and on every plain fill, `PACK_MARK_MIN` 3 for faint on an accent-derived fill and for marks), and the same checks run in `ui/shell/src/themes/mist/mist.look.test.ts`, which recomputes them from the file so the table cannot drift. Run through the repo's real parser: Mist's format 1 part (palette, backdrop, layout, frame, material) parses with no errors.

#### Light

The seven surfaces (ink / ink2 / muted / faint, as ratios; the limit is 4.5 for all four, the bar `packTextContrast` holds every built-in pack to):

| Surface | Colour | ink | ink2 | muted | faint |
|---|---|---|---|---|---|
| ground | `#ffffff` | 18.88 | 15.52 | 6.29 | 5.25 |
| raised | `#ffffff` | 18.88 | 15.52 | 6.29 | 5.25 |
| raised2 | `#f4f4f4` | 17.17 | 14.11 | 5.72 | 4.77 |
| desk | `#f4f4f4` | 17.17 | 14.11 | 5.72 | 4.77 |
| side | `#f9f9f9` | 17.94 | 14.74 | 5.97 | 4.99 |
| wash | `#f4f4f4` | 17.17 | 14.11 | 5.72 | 4.77 |
| field | `#ffffff` | 18.88 | 15.52 | 6.29 | 5.25 |

Accent `#2f6bd0` with on-accent `#ffffff`: 5.08:1 (needs 4.5); accent on ground and raised: 5.08:1 (needs 3).

Every slot fill treated as an eighth surface (C1: all four need 4.5 on a plain fill; an accent-derived fill is shown separately below):

| Slot | Fill | ink | ink2 | muted | faint | fill against ground |
|---|---|---|---|---|---|---|
| tab.selected.fill | `#eeeeee` | 16.28 | 13.38 | 5.42 | 4.53 | 1.16 |
| seg.rest.fill | `#f4f4f4` | 17.17 | 14.11 | 5.72 | 4.77 | 1.10 |
| seg-thumb.rest.fill | `#ffffff` | 18.88 | 15.52 | 6.29 | 5.25 | 1.00 |
| row.hover.fill | `#f2f2f2` | 16.87 | 13.87 | 5.62 | 4.69 | 1.12 |
| row.selected.fill | `#eeeeee` | 16.28 | 13.38 | 5.42 | 4.53 | 1.16 |
| row.selected.tile-fill | `#ffffff` | 18.88 | 15.52 | 6.29 | 5.25 | 1.00 |
| row.selected.badge-fill | `#ffffff` | 18.88 | 15.52 | 6.29 | 5.25 | 1.00 |
| tile.rest.fill | `#f4f4f4` | 17.17 | 14.11 | 5.72 | 4.77 | 1.10 |
| tile-accent.rest.fill (accent at its pack value) | `#eff3fb` | 16.98 | 13.96 | 5.65 | 4.72 | 1.11 |
| badge.rest.fill | `#f4f4f4` | 17.17 | 14.11 | 5.72 | 4.77 | 1.10 |
| chip.rest.fill | `#ffffff` | 18.88 | 15.52 | 6.29 | 5.25 | 1.00 |
| chip.rest.fill while hovered (`--sel` over it) | `#f0f0f0` | 16.57 | 13.62 | 5.52 | 4.61 | 1.14 |
| chip.rest.fill while pressed (`--press` over that) | `#e0e0e0` | 14.30 | 11.76 | 4.76 | 3.98 | 1.32 |
| button.rest.fill | `#f4f4f4` | 17.17 | 14.11 | 5.72 | 4.77 | 1.10 |
| group.rest.fill | `#f4f4f4` | 17.17 | 14.11 | 5.72 | 4.77 | 1.10 |
| popover.rest.fill | `#ffffff` | 18.88 | 15.52 | 6.29 | 5.25 | 1.00 |

Ink slots against the fill they sit on: `row.selected.ink` #111111 on `row.selected.fill` #eeeeee: 16.28:1 (needs 4.5). Mist sets no `chip.rest.glyph`, so there is no glyph row. Faint is shown in the chip rows for information only: C5 does not check it, and a pressed chip's faint text is below 4.5 (3.98 in light, 3.81 in dark). The selected tab under the hover wash (C5): `#eeeeee` with `--hover` (.035 black) over it is `#e6e6e6`: ink 15.13, ink2 12.44, muted 5.04.

Field edge (the non-inset layer of `field.rest.elevation` and of `field.hover.elevation`), drawn on each of the seven surfaces and compared with it, worst case: `$hair` 1.13:1 (rest), `$ink@14` 1.35:1 (hover). Both need `PACK_EDGE_MIN`, 1.1. The popover edge (the non-inset layer of `popover.rest.elevation`) is the same `$hair`, 1.13:1 worst case, and needs the same 1.1. The unchecked check ring `#888888` is asserted at 3:1 or more on every surface and plain fill of the mode (`mist.look.test.ts`).

An accent-derived fill (`$accent@N`) is checked with the two extreme accents, black and white, composited at N% over the ground; at N = 8, the worst of the two gives ink 15.84, ink2 13.02, muted 5.27, faint 4.40 (below the 4.5 a plain fill needs, so this is the case the C1 carve-out covers: an accent-derived fill needs faint 3).

Selection cue, stated plainly (this is not a parse rule): the selected row's fill is 1.16:1 against the ground (the kit's own `--sel` is 1.14:1), and its text goes from muted to ink, a step of 3.00:1.

Sidebar plane (`side` `#f9f9f9`, where the classic sidebar draws its rows): `row.hover.fill` `#f2f2f2` is 1.06:1 against it, `row.selected.fill` `#eeeeee` is 1.10:1, and hover against selected is 1.04:1. A test asserts `row.hover.fill` differs from `side` and from `ground`.

#### Dark

The seven surfaces (ink / ink2 / muted / faint, as ratios; the limit is 4.5 for all four, the bar `packTextContrast` holds every built-in pack to):

| Surface | Colour | ink | ink2 | muted | faint |
|---|---|---|---|---|---|
| ground | `#141414` | 16.46 | 13.96 | 7.75 | 6.47 |
| raised | `#141414` | 16.46 | 13.96 | 7.75 | 6.47 |
| raised2 | `#1b1b1b` | 15.39 | 13.05 | 7.24 | 6.05 |
| desk | `#262626` | 13.52 | 11.46 | 6.36 | 5.31 |
| side | `#1d1d1d` | 15.06 | 12.77 | 7.09 | 5.92 |
| wash | `#1f1f1f` | 14.72 | 12.49 | 6.93 | 5.79 |
| field | `#141414` | 16.46 | 13.96 | 7.75 | 6.47 |

Accent `#7ba5ee` with on-accent `#0b1220`: 7.54:1 (needs 4.5); accent on ground and raised: 7.42:1 (needs 3).

Every slot fill treated as an eighth surface (C1: all four need 4.5 on a plain fill; an accent-derived fill is shown separately below):

| Slot | Fill | ink | ink2 | muted | faint | fill against ground |
|---|---|---|---|---|---|---|
| tab.selected.fill | `#282828` | 13.17 | 11.17 | 6.20 | 5.17 | 1.25 |
| seg.rest.fill | `#1f1f1f` | 14.72 | 12.49 | 6.93 | 5.79 | 1.12 |
| seg-thumb.rest.fill | `#2e2e2e` | 12.13 | 10.29 | 5.71 | 4.77 | 1.36 |
| row.hover.fill | `#222222` | 14.21 | 12.05 | 6.69 | 5.58 | 1.16 |
| row.selected.fill | `#282828` | 13.17 | 11.17 | 6.20 | 5.17 | 1.25 |
| row.selected.tile-fill | `#2e2e2e` | 12.13 | 10.29 | 5.71 | 4.77 | 1.36 |
| row.selected.badge-fill | `#2e2e2e` | 12.13 | 10.29 | 5.71 | 4.77 | 1.36 |
| tile.rest.fill | `#1f1f1f` | 14.72 | 12.49 | 6.93 | 5.79 | 1.12 |
| tile-accent.rest.fill (accent at its pack value) | `#1c1f25` | 14.75 | 12.51 | 6.94 | 5.79 | 1.12 |
| badge.rest.fill | `#1f1f1f` | 14.72 | 12.49 | 6.93 | 5.79 | 1.12 |
| chip.rest.fill | `#1a1a1a` | 15.55 | 13.18 | 7.32 | 6.11 | 1.06 |
| chip.rest.fill while hovered (`--sel` over it) | `#2d2d2d` | 12.30 | 10.43 | 5.79 | 4.83 | 1.34 |
| chip.rest.fill while pressed (`--press` over that) | `#3d3d3d` | 9.70 | 8.23 | 4.57 | 3.81 | 1.70 |
| button.rest.fill | `#1f1f1f` | 14.72 | 12.49 | 6.93 | 5.79 | 1.12 |
| group.rest.fill | `#1f1f1f` | 14.72 | 12.49 | 6.93 | 5.79 | 1.12 |
| popover.rest.fill | `#141414` | 16.46 | 13.96 | 7.75 | 6.47 | 1.00 |

Ink slots against the fill they sit on: `row.selected.ink` #f2f2f2 on `row.selected.fill` #282828: 13.17:1 (needs 4.5). Mist sets no `chip.rest.glyph`, so there is no glyph row. The chip fill `#1a1a1a` is 1.06:1 against the ground. Faint is shown in the chip rows for information only. The selected tab under the hover wash (C5): `#282828` with `--hover` (.045 white) over it is `#323232`: ink 11.45, ink2 9.71, muted 5.39.

Field edge, the same way, worst case: `$hair` 1.32:1 (rest), `$ink@14` 1.46:1 (hover). Both need `PACK_EDGE_MIN`, 1.1. The popover edge is the same `$hair`, 1.32:1. The unchecked check ring `#8a8a8a` is asserted at 3:1 or more on every surface and plain fill of the mode (`mist.look.test.ts`).

An accent-derived fill (`$accent@N`) is checked with the two extreme accents, black and white, composited at N% over the ground; at N = 8, the worst of the two gives ink 13.52, ink2 11.46, muted 6.36, faint 5.31.

Selection cue, stated plainly (this is not a parse rule): the selected row's fill is 1.25:1 against the ground (the kit's own `--sel` is 1.16:1), and its text goes from muted to ink, a step of 2.12:1.

Sidebar plane (`side` `#1d1d1d`): `row.hover.fill` `#222222` is 1.06:1 against it, `row.selected.fill` `#282828` is 1.14:1, and hover against selected is 1.08:1. The selected row's tile and badge `#2e2e2e` are 1.09:1 against its fill, so in dark the cue is mostly the fill step and the ink.

---

## 9. Accessibility and zero-change rules, each with its proof

"Zero visible change for every existing theme and for the default look" is a hard requirement. It is proven by tests, not by looking.

### 9.1 Zero change (Z)

| Rule | Proof |
|---|---|
| **Z1.** The kit's CSS with every hook reduced to its fallback, and every gated block removed, equals the CSS at `a0354c4bd` plus a closed list of added rules. | `ui/kit/src/lookZero.test.ts` against `lookGolden.json`. The reduction is `stripHooks` (in `ui/kit/src/testing/lookHooks.ts`, a balanced-parenthesis scanner that replaces each `var(--c-NAME, FALLBACK)` with `FALLBACK`) plus deleting each `@media not ((forced-colors: active) or (prefers-contrast: more)){…}` block that contains `data-look`. The golden is built from HEAD, normalised. `ADDED_RULES` lists, as the **exact normalised rule text including any media wrapper**, every rule the look work adds that is not gated: the inline-to-class rules (tile, badge, checkbox base geometry, group `box-shadow: none`, the segmented fallback) and the two forced-colours rules (the group border of 2.3 and the dark thumb of 4.4). **An entry holds the reduced text**, the rule as it reads after the reduction above: every `var(--c-NAME, FALLBACK)` replaced by its fallback, so no entry contains `var(--c-` (the test asserts that) and the same rule written with or without its hooks has one entry. The comparison runs on the reduced CSS, so this is the only form two engineers can agree on; a hook added later to an already listed rule (K2 hooking the badge) changes no entry. A rule that is not in the golden and not in `ADDED_RULES` fails the test, and so does an `ADDED_RULES` entry that is not in the CSS. |
| **Z2.** The shell's `packTokens`, `themePackCss` and `lookMessages` output for the nine themes and dusk is unchanged. Dusk is read as the host reads an installed pack: from `apps/theme-dusk/manifest.json`, take `pack.theme`, wrap it as `{kind:"pack",theme}` and pass it to `parseThemePack` (the model is `readInstalledPacks`, `themePack.ts:539`, and `themePack.test.ts:481`). | `ui/shell/src/state/lookZero.test.ts` against `lookGolden.json`. |
| **Z3.** The default drawing of the kit gallery, light and dark, for the nine themes and the default look, is the same by computed style and bounding box **as the merge-base kit draws it**. The proof is a comparison, not a stored picture: the gate checks out the merge-base into a detached worktree, renders the same gallery spec (`{key, component, props}` rows) with each side's own components against its own CSS, wraps each cell in `div[data-gallery-key]`, and compares the first element child. Only cell keys that exist at the merge-base are compared, and a key missing from the new side fails. It covers hover and focus (CDP `CSS.forcePseudoState`), `::placeholder`, selected and disabled, the dark thumb, the liquid material, the segmented fallback, forced colours, `prefers-contrast: more` and `data-contrast="more"` (`Emulation.setEmulatedMedia`), and a coarse pointer. Transitions are disabled. | `ui/shell/src/lookZero.browser.mjs` (needs Chrome); also guards the inline-to-class refactor. The gate carries three mutation checks (an inline Checkbox value, a `.btn:hover` shadow, the `#26262b` thumb) that must each make it fail. **After the branch lands on main the merge-base is `HEAD`, so the gate finds nothing to compare: it runs only its mutation self-checks, ends with "compared nothing" and exits 0.** From then on the kit's zero-change guarantee rests on `tools/check-look-adoption.mjs` and on the committed goldens (`ui/kit/src/lookZero.test.ts`). `LOOK_ADOPTION_BASE` overrides the base commit for the gate as it does for the checker; read the gate's last line, not only its exit code. |
| **Z4.** For a format 1 theme the SDK's `pack` message and init bundle are byte-identical, and the boot script, run against a stub document with an `mb` that has no `c` or `m`, sets exactly the properties and attributes it sets today, and runs without error when `matchMedia`, `dataset` or `setAttribute` is missing. (The boot script's text does change, because it learns to read `c` and `m`; its behaviour for old input must not.) | `sdk/js/test/lookZero.test.ts`, which stores the golden as data (the properties and attributes applied), not as script text. |
| **Z5.** A format 1 pack has no `look`, and `packFile` of it is byte-identical. | `themePack.look.test.ts`. |
| **Z6.** The two compile targets differ only in values that contain `$accent`. | `sdk/js/test/themeLook.test.ts`. |
| **Z8.** The shell's sidebar, top bar, launcher tile and settings group card read the look and draw as before without one: with every hook reduced to its fallback, each declaration equals the same declaration at the pinned base `a0354c4bd` (a per-declaration comparison, so it stays valid when main edits other lines). | `ui/shell/src/sidebarLook.test.ts` and `ui/shell/src/groupTileLook.test.ts` (sharing `ui/shell/src/cssLookSupport.ts`); `LOOK_ADOPTION_BASE` overrides the base. |
| **Z7.** No `if (id === "mist")` and no Mist-specific CSS. | `tools/check-look-adoption.test.mjs` scans `git ls-files ui sdk apps tools`, limited to `.ts .tsx .css .mjs .js .json`, for `\bmist\b` case-insensitively, skipping `*.test.*`, `*.browser.mjs` (browser tests are tests: X1's `ui/shell/src/lookGallery.browser.mjs` applies the Mist theme by name, and its neutral file name keeps the Mist literal out of `ui/shell/package.json`, which the scan does read) and `ui/shell/src/themes/mist/`. Two files are allow-listed, each by path **and** line pattern: `ui/shell/src/pages/themes/themesModel.ts` (the `PACK_IDEAS.mist` entry) and `ui/shell/src/state/themePack.ts` (the import and the `BUILTIN_FILES` entry). The test asserts that each allow-listed file does match, from the phase that adds the line (so a stale entry fails), and has unit cases for `mistake` (passes), `id === "mist"` in a plain `.ts` file (fails), the same text in a `*.browser.mjs` file (skipped) and in a `.json` file (fails). It lives in A0's test file. |
| **Z9.** A tile inside `.lead-tile` draws as a bare `.mini-tile` with no look, with a look that sets only `tile-*`, and with every `--c-*` reset (contrast-more, forced colours). | `ui/shell/src/frame/leadTile.test.ts` asserts the declaration shapes; `leadTile.browser.mjs` compares computed background, shadow, colour and radius in light and dark. Z1 and `tools/check-look-adoption.mjs` do not cover this file (section 10). |
| **Z10.** A format 2 pack writes no boot entry under `mini.packBoot`. | `themePack.bootMemory.test.ts`. |

### 9.2 Accessibility (A)

| Rule | Proof |
|---|---|
| **A1.** Every plain slot fill keeps ink, ink2, muted **and faint** at 4.5:1; a fill built from `$accent` or `$accent@N` keeps ink, ink2 and muted at 4.5:1 and faint at 3:1 against the extreme accents `#000000` and `#ffffff` (a bare `$accent` is checked the same way); every ink slot reads on its fill, and an ink may not use `$accent` or `$on-accent`. | `themePack.look.test.ts` (parser refuses a failing theme with the exact message) and `mist.look.test.ts` (Mist's numbers). |
| **A2.** Under contrast-more no `--c-*` and no `data-look` is on an app's root, by the `contrast` message and by the media query, and returns when it ends. | `sdk/js/test/applyLook.test.ts`. |
| **A3.** The shell stylesheet resets every look variable under contrast-more, after the base rules, at equal specificity. | `themePack.look.css.test.ts` (order and specificity), and the browser gate. |
| **A4.** Every rule that reads `data-look` is inside `@media not ((forced-colors: active) or (prefers-contrast: more))` and has `:not([data-contrast="more"])`, so none can outrank a forced-colours or high-contrast rule. The exceptions are the two ungated forced-colours rules the kit adds, neither of which is a look rule: the dark thumb rule (4.4) and the group border rule (2.3, `@media (forced-colors: active) { .mini-group { border: 1px solid ButtonText } }`). Each carries no `--c-` and no `data-look`, sits inside `@media (forced-colors: active)`, and is listed in `ADDED_RULES`. | `ui/kit/src/lookGated.test.ts` parses the kit CSS and asserts it, and asserts that the exceptions are exactly those two rules (a third ungated rule inside a forced-colours block fails). |
| **A5.** The checkbox has no inline border, shadow, outline or radius, so forced colours and box size are not broken. | `ui/kit/src/components.look.test.tsx` renders `Checkbox` (checked and unchecked, and a checked one with no `onChange`, clicked twice, to prove a refused change leaves the box showing the prop) and asserts no inline `border`, `boxShadow`, `outline` or `borderRadius`. |
| **A6.** Every fill is an opaque `#rrggbb`; shadows are decoration. | `sdk/js/test/themeLook.test.ts`. |
| **A7.** Focus rules are not touched. | `lookZero.test.ts` plus an assertion in `lookHooks.test.ts` that the focus rules (`.inp:focus`, `.mini-check > input:focus-visible + .box`, the segmented and tab focus rules) contain no `--c-`. |
| **A8.** The field keeps an edge at rest and on hover that stands apart from every surface by at least `PACK_EDGE_MIN` (1.1:1), never drawn in the accent, and the kit's 3:1 ring draws under Increase contrast. | rule C3 in the parser, tested in `themePack.look.test.ts`; the reset is asserted on the emitted CSS in `mist.look.test.ts`, and `lookGallery.browser.mjs` reads the ring Chrome computes. |
| **A9.** The dashed check keeps its box size (`box-sizing: border-box`), and check and radio boxes keep their size in every state. | `lookGated.test.ts` asserts the declaration. The browser gates compare bounding boxes, and X1 measures the check and radio `.box` (16×16 by default, 20×20 on a coarse pointer) checked and unchecked, light and dark, fine and coarse, forced colours and contrast-more. |
| **A10.** `data-selected`, `aria-selected`, `aria-pressed` and `aria-checked` on the kit's components are untouched. | `lookZero.test.ts` (no change to markup) and the existing component tests. |
| **A11.** The accent used as placeholder colour is `--accent-text`, the kit's already-guaranteed readable accent. | `lookGated.test.ts` asserts the rule uses `--accent-text`; the guarantee itself is the existing `accentText.test`. |
| **A12.** The look adds no animation. | `lookGated.test.ts` asserts the added blocks contain no `transition`, `animation` or `@keyframes`. |

---

## 10. Known limits

1. **The selected cue is weak on its own, in normal contrast.** It applies to rows, tabs and the top-bar toggle, and only in normal contrast (under forced colours and contrast-more the kit's own selection cues apply, by design). In Mist the selected fill is 1.16:1 against the ground in light (the kit's own `--sel` is 1.14:1) and 1.25:1 in dark (kit 1.16:1), and the text goes from muted to ink, a step of 3.00:1 in light and **2.12:1 in dark**. The cues are the fill, the ink step, the weight (`font-weight: 600` on the selected tab, `550` on the selected row title), the white or lifted tile and badge, and the `data-selected` semantics. The weight cue costs a small layout shift on selection, because bolder text is wider. The parser deliberately does not demand more, and says so here.
2. **A themed field edge may be below 3:1 in normal contrast.** Mist's edge is the theme's hairline (1.13:1 light, 1.32:1 dark at rest), which matches the reference and the hairline on Mist's cards and chips; it was rendered beside the reference crop in both modes. Rule C3 was relaxed from 3:1 to `PACK_EDGE_MIN` to allow it, so a theme's field boundary can fall short of WCAG 1.4.11 in normal contrast, as the kit's own card hairline does. The field keeps its fill, its accent placeholder and its shadow, the focus ring and invalid state are unchanged, and Increase contrast and forced colours bring the kit's ring back.
3. **Old shells refuse a format 2 file** (`theme.format is not part of a theme file`). An old SDK inside a new shell ignores the extra `look` key and shows the default look.
4. **`color-mix` inside a custom property.** Where the browser does not support it, the property is unset, not the fallback. Not verified against the host webview.
5. **`@media not (…)`.** A browser that does not understand it drops the additive rules, so the person sees the unthemed kit. That is the safe direction, but it means Mist's marks need a modern browser.
6. **A `Tile` given its own `bg`, `radius` or `color` prop keeps that inline style** and is not themed in that respect (`bg` and `radius`: the look's fill and radius; `color`: the look's glyph ink, including the accent tone's). `tone` is new, so no caller combines `tone` with `color`; if one does, its `color` wins.
7. **A selected `Card`** keeps its accent ring, which composes with the kit's `--card-shadow`, not with the theme's card elevation.
8. **The window frames of the other themes** (`ui/shell/src/frame/frames/`) do not read look variables; the classic frame, which Mist uses, does.
9. **No font-family slot** and no new frame, by decision.
10. **Liquid Glass is not combined with a format 2 look:** a format 2 theme must be `solid`.
11. **The vendored copy** `tools/relay-web/public/vendor/mini-tokens.css` is stale and unguarded, and is not touched.
12. **The look is not tested visually in CI.** The browser gates compare computed styles and boxes, not pixels.
13. **Adoption is partial by design.** The checker accepts one literal length, a kit radius token or a list of two to four of them as a radius fallback (and an app-local token declared from those), accepts the clamp form for growable fields, proves zero change for every hooked declaration against the merge-base (not by whole-file equality with a pinned commit), and has a no-history `--structure` mode that the gate and CI run. Mixed shadow lists, twins and values the decision procedure of 7.2 refuses are left, and 7.4 and each batch's ledger say which.
14. **Counts are a snapshot.** The adoption counts in 7.3 are from this branch and from `a0354c4bd`, and are a guide to size, not a contract; the contract is the decision procedure and the checker.
15. **`row-sel-tile` and `row-sel-badge` are kit-rows-only.** The classic sidebar and app-drawn rows do not read them. A theme that sets them styles the kit's `ListRow` and nothing else, and the slot table says so.
16. **Some slots are inert on a plain element.** The tile accent and the group slots apply only through the kit's classes (`Tile`, `Group`). A plain element with no class is unthemed, and X1 renders a plain-element fixture to prove it; K1's default fixture proves the kit's own classes draw as before.

17. **The accent tile has a narrow consumer.** `tile-accent` (rows 17 and 18) reaches a kit `Tile tone="accent"` and the shell's `LeadTile` surfaces (section 6): the command palette rows of an app, a view, a setting, an action, a quick action and the agent (not the 34px preview beside the list, and not rows for content or other programs), the Settings engine cards and the two onboarding steps. The dock, sidebar and launcher tiles do not use it, and a rendered before and after of the new surfaces was not made.
18. **The sidebar has no icon tile**, so `tile` and `row-sel-tile` do not reach it; `.onb-tile` is not hooked.
19. **A group radius of 26px with no `overflow: hidden`** is unchecked in a rendered page: content that fills a group card to the edge may poke past the corner.
20. **Not browser-checked:** the grey group card, the flat tile, and forced colours and contrast-more with Mist applied.
21. **Rollback boot memory.** The old first-paint script is a pinned fixture (`themePack.bootMemory.oldIndex.html`), checked against git history only when the commit is present; `themePack.bootWarm.test.ts` paints Mist from the real built-in boot table. The remaining window, a format 2 copy under `mini.packBoot` written by a build before `c48c6844e`, exists only in development checkouts: no released build contains Mist or format 2 (5.4).
22. **The strict pairs are checked in text, not in a browser.** Every pair fails the checker, and the rule that a pill radius needs a pill slot and that a radius fallback is a literal length or a kit/declared token is enforced; what the checker cannot see is how the converted control looks under Mist. Hover, selected and focus states that the reports found indistinguishable or dim under Mist, and hover fills that keep a literal because the control has no Mist hover treatment, are left as the reports list them (7.4); the Mist screenshots of the converted apps were not re-rendered after the last conversions.
23. **Many literals remain, by count and by decision.** `--report` still lists 288 radius, 290 shadow and 276 fill declarations in the apps and 391, 334 and 166 in the shell (upper bounds; the numbers move whenever a stylesheet changes). Part are meters, dots, charts, avatars, popovers and shapes that a look should not move (7.2); the rest are controls nobody has converted. The report does not tell them apart.
24. **The pinned base can flag the comparison tests** if main changes the value of a hooked declaration: they compare against `a0354c4bd`. Set `LOOK_ADOPTION_BASE` to a newer commit.
25. **The test CSS parser does not read CSS nesting** and throws on it.
26. **After landing, the browser gate usually reports "compared nothing"** (Z3). Read its last line, not only its exit code.
27. **Many per-app leftovers** remain unhooked (7.4 and `--report`): popovers, menus, canvas shapes and other controls the look has no slot for, and schedule's `.chip.on`, which keeps its own fill. Where a look made a hover equal to rest or a selected state dimmer than hover, the stylesheet carries an additive rule gated to an active look (off under forced colours and more contrast); those rules were measured in a browser for the Agent, Capital, Notes, Canvas, Portal, Dashboard and shell sidebar controls, not for every app.
28. **Shell stylesheets are read with a looser profile.** The checker reads them (7.1), but the shell has no fill fallback table, so a shell fill hook is proved only by text identity with the merge-base declaration, not against a slot's kit token. Part of `leadTile.css` (the `--lead-ink` pattern) is proved by `leadTile.test.ts` and `leadTile.browser.mjs`, which `ui/shell/package.json` runs in `test:browser`, not by the checker.
29. **Some Mist guarantees are asserted on text and tables, not on rendered pixels.** The check ring and field edge contrast are asserted from the theme's own colours against the listed surfaces, and the kit rule text is asserted as a string; no test measures composited pixels. The `leadTile.browser.mjs` fixture copies Mist's tile values instead of compiling the pack, so a change to the compiled values is not noticed there.
30. **Mist is compared with its reference by eye, not by a test.** The shell, Settings, Library, the palette and the Notes and Files apps were rendered under Mist in a real host and looked at beside the three reference screenshots supplied with the request (`shot-1` to `shot-3`, not kept in the repository), in light and dark; no test compares pixels with the reference images. Onboarding was rendered through `leadTile.surfaces.browser.mjs`, not in a first-run host.
31. **A square child can paint past a rounded `Group` corner.** The kit's `Group` has no overflow clip, with a look or without one, and a look that raises the group radius (26px for Mist, 12px in the kit) enlarges the corners a full-bleed child can spill into; the browser gate counts the stray pixels of a deliberately square child in each corner and prints them. A clip would also cut a focus ring at the group's edge, so none was added; a row inside a group should keep its own padding. This is recorded by `lookStates.browser.mjs` and not asserted.
