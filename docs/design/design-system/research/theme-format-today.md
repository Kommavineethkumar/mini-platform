# Theme format today: how theming works end to end

Research only. Nothing was built, run or measured in a browser; everything below was read from code at the working-tree state of 2026-12-08 (branch `main`, `packages/catalog.json` modified, unrelated).

Convention: **[V]** = verified by reading the cited lines. **[I]** = inference (reasoned from the code, not confirmed by running it). **[?]** = could not determine.

Paths are relative to the repo root. `TP` = `ui/shell/src/state/themePack.ts`, `PS` = `ui/shell/src/state/packStyle.ts`, `PL` = `ui/shell/src/state/packLayout.ts`, `AL` = `ui/shell/src/state/appLooks.ts`, `AP` = `ui/shell/src/state/appearance.ts`, `TK` = `ui/kit/src/tokens.css`, `SDK` = `sdk/js/src`.

## 0. Summary of what is different from what the task brief says

1. **The shipped format is already well past `THEME-FORMAT.md`'s "nothing is built" header.** The doc's own section "What is built (ui/shell)" (`ui/mock/THEME-FORMAT.md:114-245`) says it is authoritative where it differs from the proposal. Tier 2 (layout: `sidebar`, `density`, `switcher`, `field`, `working`, `narrow`, `lists`), tier 3 (a closed stylesheet dialect), `extends` for mods, and theme packs as installable packages all exist. [V]
2. Only 7 of the 9 mocked themes have a pack: `shapes spine pearl dial pencil night poster` (`TP:284-292`). `tint` and `matte` (`ui/mock/themes/themes.js:30-47`) have none. [V]
3. The pack format can recolour a **fixed list of 22 kit tokens plus up to 24 own colours**, and reposition the shell via six enumerated switches. It cannot touch fonts, type scale, spacing, shadows, border widths, icons or motion through tokens; the only non-colour channel is the tier-3 stylesheet, and that reaches **only shell parts, never app insides**. [V]

---

## 1. The pack schema, field by field

File shape: `{ "kind": "pack", "theme": { … } }`. `parseThemePack` (`TP:157-181`) rejects anything else (`TP:159`) and rejects any key of `theme` other than `id, name, material, radius, layout, style, tokens` (`TP:161`). `extends` is the one extra key, and it is consumed *before* parsing by `extendPack` (`TP:412-424`) and only for a person's own file (see §6). Unknown things are errors, not ignored (`TP:156`). Errors are collected and listed together (`TP:158`, `179`).

### 1.1 Top-level fields

| Field | Type | Allowed values / validation | Default | Cite | What it ends up setting |
|---|---|---|---|---|---|
| `kind` | string | must be `"pack"` | required | `TP:159` | nothing |
| `theme.id` | string | `/^[a-z][a-z0-9-]{1,30}$/` (2-31 chars) | required | `TP:79`, `163`, `166` | root attribute `data-theme-pack="<id>"` (`TP:266`); scope prefix for every CSS rule (`TP:201`, `237`); localStorage choice `mini.themePack` (`TP:324`, `458`). Built-in ids and ids already installed are refused for user/installed packs (`TP:336`, `355`, `436`). |
| `theme.name` | string | trimmed, 1 to 40 chars | required | `TP:80`, `167-168` | picker label only |
| `theme.material` | `"solid"` or `"any"` | else error | `"solid"` | `TP:24`, `169-170` | `any` adds `:not([data-material="liquid"])` to the *surfaces* rule so the pack's surfaces stand down under Liquid Glass (`TP:238`, `244`); `solid` keeps them. Also removes surfaces from the message to app frames under liquid (`TP:219`). All 7 built-ins and theme-dusk are `solid`. |
| `theme.radius` | number | finite, 0 to 1.5 | `1` | `TP:81`, `171-172` | multiplies the six kit radii `--r-xs 4, --r-sm 6, --r-md 8, --r-lg 10, --r-xl 12, --r-2xl 14` px (`TP:96`, `205-206`); rounded to 2 dp. Written on `:root[data-theme-pack=id]` (`TP:240`) and sent to apps (`TP:218`). |
| `theme.layout` | object | see 1.3; unknown key is an error | `{}` | `TP:183-198` | see 1.3 |
| `theme.style` | string | closed CSS dialect; see §4 | `""` | `TP:164-165` | one rebuilt rule block appended to the pack stylesheet (`TP:249-252`) |
| `theme.tokens` | object | only keys `light` and `dark`, **both required** | required | `TP:173-176` | see 1.2 |

### 1.2 `tokens.light` / `tokens.dark` (`readPalette`, `TP:104-131`)

Values must be **hex only**, `#rgb` or `#rrggbb` with no alpha for kit tokens (`OPAQUE`, `TP:93`), and `#rgb/#rrggbb/#rrggbbaa` for the pack's own `x-*` tokens (`WITH_ALPHA`, `TP:94`). The stated reason is that hex "cannot carry a `url()`, a `var()` or a closing brace" (`TP:92`). Keys are lower-cased (`TP:113`).

| Key | Required | Default when omitted | Becomes | Cite |
|---|---|---|---|---|
| `ground` | yes | none | `--ground` | `TP:89`, `207-208` |
| `raised` | yes | none | `--raised` | same |
| `ink` | yes | none | `--ink` | same |
| `muted` | yes | none | `--muted` (see contrast caveat §2) | `TP:246` |
| `faint` | yes | none | `--faint` | same |
| `raised2` | no | `raised` mixed 3% toward `ink` | `--raised2` | `TP:122` |
| `desk` | no | `ground` mixed 8% toward `ink` | `--desk` | `TP:123` |
| `side` | no | `ground` mixed 4% toward `ink` | `--side` | `TP:124` |
| `wash` | no | `ground` mixed 4% toward `ink` | `--wash` | `TP:125` |
| `field` | no | `= raised` | `--field` | `TP:126` |
| `accent` + `on-accent` | optional, **must be given together** | `null` (kit/user accent stands) | `--sys-accent` and `--on-accent`, only while the user's accent is System (`:not([data-accent])`) | `TP:90`, `117`, `247` |
| `ink2` | **not settable** (not in `KNOWN`, `TP:91`) | `ink` mixed 8% toward `ground` | `--ink2` | `TP:127`, `245` |
| `x-<name>` | optional, max 24 per mode | none | `--x-<name>`; name `/^x-[a-z][a-z0-9-]{0,30}$/` | `TP:83-84`, `110`, `116`, `245` |

Anything else is `tokens.<mode>.<k> is not a token a pack can set` (`TP:111`). Mix is a straight sRGB blend (`TP:99-102`).

Contrast validation (`checkContrast`, `TP:134-154`), run per mode on every one of the 7 surfaces: `ink`, `ink2`, `muted` need 4.5:1 (`PACK_TEXT_MIN`, `TP:86`); `faint` needs 3:1 (`PACK_MARK_MIN`, `TP:87`); `on-accent` on `accent` needs 4.5:1; `accent` on `ground` and on `raised` needs 3:1. The light palette's ground must be lighter than its ink and the dark palette's darker (`TP:140-141`). **Not checked:** `x-*` tokens, `accent` on `side`/`desk`/`wash`/`field` (the kit's own accent table promises 3:1 on `--side`, `AP:21-23`), anything in the pack stylesheet, and every kit token the pack does not set (see §7).

### 1.3 `layout` (`readLayout`, `TP:183-198`)

All enums; a wrong value is `layout.<k> must be one of …`.

| Key | Values | Mechanism | How it lives | Cite |
|---|---|---|---|---|
| `sidebar` | `full`, `rail`, `hidden` | calls the store's sidebar setter **once, when the pack is chosen**; afterwards it is the person's setting (written to their prefs) | one-shot write | `TP:37`, `PL:18-29` |
| `density` | `comfortable`, `compact` | same one-shot, via `setDensity` (so it persists and syncs like a user choice) | one-shot write | `TP:74`, `PL:20` |
| `switcher` | `side` (default), `dock`, `island`, `strip`, `fan` | root attr `data-pack-switcher` (omitted for `side`); sidebar.css draws it. Only applies while the sidebar is a rail; no effect under Liquid Glass | live, while pack on | `TP:44`, `268-269`, `ui/shell/src/sidebar.css:420-452` |
| `working` | `pill` (default), `dot`, `banner`, `mark` | root attr `data-pack-working` (omitted for `pill`) | live | `TP:58`, `271-272`, `sidebar.css:482-499` |
| `narrow` | `drawer` (default), `sheet`, `strip` | root attr `data-pack-narrow` (omitted for `drawer`); **also** read by the store: `narrowHides(width, rule)` (`PL:12`) feeds `sidebarMode` (`ui/shell/src/state/store.ts:182`) | live | `TP:72`, `273-274`, `sidebar.css:512` |
| `lists` | `drawer` (default), `card`, `shelf` | root attr `data-pack-lists` (omitted for `drawer`) | live | `TP:69`, `275-276`, `sidebar.css:469-475` |
| `field` | `top`, `bottom`, `island` | **not drawn by the shell.** Sent to app frames in the `pack` message (`AL:155`), and the SDK writes `data-pack-field` on the app's root. Also read by `ui/shell/src/state/toolbar.ts:45` (returns null when `bottom`/`island`) | live; each app must opt in | `TP:51`, `395-398` |

`switcher` is documented as holding only while the sidebar is a rail (`TP:41-42`); a person's own "hide the sidebar" beats `strip`/`narrow` (`PL:11`; `THEME-FORMAT.md:197`).

### 1.4 Not part of the schema but part of the pack lifecycle

- **Storage / sync.** Chosen id in `localStorage["mini.themePack"]`, comment: "Kept on this device only for now: the host has no core setting for it yet" (`TP:323-324`). A person's own packs in `mini.themePacks`, max 24, re-parsed on every read (`TP:325-340`). Compare accent/density/contrast/transparency, which also save to core settings and follow the person (`AP:1-13`). So **the pack choice does not follow the person across devices or windows' profiles**. [V]
- **Installed packages.** `kind: "pack"`, `pack.type: "theme"`, theme block in `pack.theme` (`TP:344-358`; `apps/theme-dusk/manifest.json`). The host validates only that `pack.theme` is a JSON object when `type` is `theme` and that a theme package has that block (`crates/mini-contract/src/kinds.rs:219-236`; schema description "design-token map, data only", `crates/mini-contract/src/schema.rs:186`). No Rust-side check of colours, contrast or style was found. [V for what was read; absence of other checks is [I] from a grep of `crates/` for `theme`]. The shell is the only validator. `mini app check` presumably uses the same schema [?: did not read `crates/mini` check code].
- **Export.** `packFile` writes a pack back as a file, with every derived surface made explicit and `ink2` dropped (`TP:313-321`).
- **`extends`.** `extendPack` (`TP:412-424`) lays a mod over a base: `tokens.light`, `tokens.dark`, `layout` are merged key by key; all other fields replace whole. Output has no `extends`, so a later base change does not reach it (`TP:408-410`). Only runs in `addUserPack` (`TP:431`); `readInstalledPacks` calls `parseThemePack` directly, so `extends` in an installed package is an unknown-key error (`TP:354`, `161`; `THEME-FORMAT.md:242`). Built-ins are written out in full.
- **Limits:** 24 user packs (`TP:327`); installed packs unlimited by shell code [I].

---

## 2. The application pipeline: a numbered cascade

Order is **CSS source order + specificity**, with a few JS-gated omissions. Listed lowest to highest precedence.

1. **Kit base tokens**, light: `:root, .mini { … }` (`TK:23-…`; surfaces `TK:24`, inks `TK:25`, accent `TK:46`, fonts/type/radii/spacing `TK:174-196`).
2. **Dark mode**: class `dark` on `<html>`, toggled by `document.documentElement.classList.toggle("dark", resolvedTheme)` (`store.ts:1696`) from `themePref` (`light|dark|system`, `store.ts:188-193`). Dark token block `.dark, .mini.dark` (`TK:82-…`), `--sys-accent` for dark `TK:352`. First paint: `index.html:15-25` pre-applies theme, accent, density, transparency, contrast from localStorage. **It does not apply the pack** [V: grep of `index.html` finds no `themePack`]. The pack is applied by an effect after the bundle loads (`store.ts:1704`). [I] That implies a first-frame flash of Mini's own colours (and layout attributes) when a pack is chosen.
3. **Material** (Liquid Glass): `:root[data-material="liquid"]` makes `ground/desk/side` transparent and swaps `--muted/--faint/--link` for stronger values (`TK:146-163`). Set by the shell and by the SDK in apps (`docs/CONTRACT.md:1012`).
4. **Transparency / contrast, system level**: `@media (prefers-reduced-transparency | prefers-contrast: more | forced-colors)`, `@supports not backdrop-filter` (`TK:555-563`, `622-…`). Per-attribute: `[data-transparency="reduced"]`, `[data-contrast="more"]` (`TK:550-554`).
5. **Accent** (user): `:root[data-accent=X]` sets `--sys-accent` **and** `--focus-ring` (`ui/shell/src/styles.css:508-521`). `system` removes the attribute (`AP:98`).
6. **Density** (user): `:root[data-density="compact"][data-pointer="fine"]` overrides `--hit --hit-sm --hit-lg --icon-hit --row --field-h --menu-row --seg-h` (`styles.css:525-526`). Fine-pointer only.
7. **Theme pack (shell)**, one `<style id="mini-theme-pack">` rewritten wholesale on every change (`TP:256`, `262-265`), rules in this order (`TP:236-254`):
   1. radii on `:root[data-theme-pack=id]`;
   2. per mode, surfaces on `:root(.dark|:not(.dark))[data-theme-pack=id]` plus `:not([data-material="liquid"])` when `material: any`;
   3. per mode, `ink`, `ink2`, all `x-*`;
   4. per mode, `muted`/`faint` guarded by `:not([data-contrast="more"])`;
   5. per mode, `--sys-accent`/`--on-accent` guarded by `:not([data-accent])`;
   6. the sanitised pack stylesheet, scoped `:root[data-theme-pack=id] <part selector>`.
   The pack rules out-rank the kit's `:root`/`.dark` by specificity "without `!important`" (`TP:234`).
8. **Pack layout attributes** (`data-pack-switcher|working|narrow|lists`) on `<html>` (`TP:263-276`): read by sidebar.css and the store.
9. **Look** (saved bundle): `applyLook` calls the same setters as Settings for `theme, accent, density, textSize, motion, tint` (`looks.ts:40-48`; `AP:182`). **A Look has no pack field and never carries contrast or transparency** (`looks.ts:5-6`). So a Look is not a theme; applying a Look does not change the pack, but its accent (if not System) beats the pack accent via step 5/7.5.
10. **Pack one-shots**: choosing a pack writes `sidebar` and `density` into the user's own settings once (`PL:18-29`), after which they are ordinary user settings.
11. **Per-app look** (`AppLook = {accent?, contrast?}`, `AL:21`): **does not touch the shell's CSS at all** ("Mini's own sidebar, top bar and settings keep the global look", `AL:1-8`, `AppLooks.tsx:24`). It only changes what that app's frames hear (§3).
12. **User overrides**: accent, density, contrast, transparency, text size (`textScale`), motion, sidebar choice, tint are separate persisted prefs. A user accent beats the pack accent (guard in step 7.5); Increase contrast beats pack `muted`/`faint` (guard 7.4).

### Cascade subtleties

- **[V] Pack accent is a *default*, not an override** — it applies only with `data-accent` absent (`TP:247`; `TOKEN-MAP.md:58-60` proposed exactly this). The `--focus-ring` follows because `TK:348` defines it as `var(--sys-accent)` on `:root`; with a user accent `styles.css:508-521` sets `--focus-ring` explicitly.
- **[V] Guard asymmetry in contrast.** Pack `muted`/`faint` are suppressed by the attribute `data-contrast="more"`, but the kit's OS-level `@media (prefers-contrast: more)` block (`TK:622-626`) is lower specificity than `:root:not(.dark):not([data-contrast="more"])[data-theme-pack=id]`. **[I]** With contrast set to System and the OS in Increase Contrast, the pack's `muted`/`faint` would beat the kit's stronger greys. Not verified in a browser. Worth a test.
- **[V] `ink2` is derived, never authored**, so a pack's secondary ink is always 8% toward ground (`TP:127`).
- **[V] `hair`, `fill`, `hover`, `press`, `sel`, `pill`, `pop`, shadows, `--mat-*`, `--link`, status colours (`ok/warn/danger/info/agent/progress`), `--ink-fill`, `--on-ink`, `--sheet`, scrims are never set by a pack** (they are in `TK:24-78`; none appear in `TP` `surfaces()`/`packTokens`). They stay the kit's light/dark values on whatever ground the pack paints. That is what TOKEN-MAP §2.2 intended ("follow any ground without help"), but `--pop`, `--pill`, `--sheet`, `--mat-*`, `--link` are opaque/fixed colours, not translucent. [I] A pack with a strongly coloured ground may leave pop-ups, menus, pills in kit colours. Not measured.
- **[V] No persistence of "which Look/pack" combination** other than the independent prefs.

---

## 3. How themes reach app iframes, and what an app cannot receive

### 3.1 What flows today

The bridge posts three additive messages per ready frame, from `startAppLookBridge` (`AL:165-185`): `accent`, `contrast`, `pack`. A frame hears a message only when its JSON differs from the last one it heard; a fresh document starts from `BASELINE` and hears only non-defaults (`AL:138`, `168-176`). The effect re-runs on any change to accent, contrast, per-app looks, pack choice, or glass look (`AL:178-183`), and on every frame becoming ready (`AL:184`). Frames also get the same data in the one-shot `init` bundle (`ui/shell/src/frame/initBundle.ts:31-43`; `SDK/mini.ts:273-276`).

`lookMessages` (`AL:145-157`):

- `accent`: the app's effective accent. If it is System (null) and a pack is on, the pack's accent pair for the resolved theme (`AL:153`, `TP:227-230`). A per-app accent or a global accent beats the pack.
- `contrast`: `"more"` or null (`AL:154`).
- `pack`: `{ tokens, layout }` where `tokens = packTokens(pack, theme, {liquid, contrastMore})` (`TP:215-224`) and `layout = { field }` only if the pack sets `field` (`AL:155`).

`packTokens` contains: the 6 radii (`r-xs … r-2xl`, in px), the 7 surfaces (dropped under liquid when `material: any`), `ink`, `ink2`, `muted`+`faint` (dropped when the app's effective contrast is "more"), and every `x-*` of that mode. Max 6+7+4+24 = 41, under the SDK cap of 48 (`SDK/protocol.ts:92`) [I arithmetic].

SDK side (`SDK/mini.ts:235-253`, `SDK/protocol.ts:90-132`): `parsePackTokens` keeps only names matching `ground|raised|raised2|desk|side|wash|field|ink|ink2|muted|faint|x-…` and `r-xs…r-2xl`; colours must parse as hex/`rgb()` (`parseAccentColor`), radii `^\d{1,2}(\.\d{1,2})?px$`; each value ≤32 chars; stops after 48. Each `pack` message **replaces** the previous (`style.removeProperty` for dropped names). Tokens are written as `--name` custom properties on the app's root via `style.setProperty`. `layout.field` becomes `data-pack-field` on the root. Spec: `docs/CONTRACT.md:1024`. Apps must not send `pack` (the shell drops it).

Dark/light for the app: the `theme` message (resolved theme, plus `material: "liquid"` when glass; `CONTRACT.md:1012`). The iframe's colour scheme and the pane chrome around it follow the global theme, which is why a per-app theme is explicitly not offered (`AL:10-12`).

### 3.2 What an app cannot receive today ([V] from the message shapes above)

- The pack **id/name**, `material` as a pack property, `radius` as a number (it gets resolved px values only), or whether a pack is on other than via non-null tokens.
- Any `layout` value other than `field`: `sidebar`, `switcher`, `working`, `narrow`, `lists`, `density`.
- **Density**: "Density has no shell → app message yet" (`AL:11-12`). Compact density only changes the shell's `--hit/--row` tokens in the shell document (`styles.css:525`); an app's own kit instance would not see `data-density` [I].
- Any token outside the 22 settable names + `x-*`: `hair*`, `fill*`, `hover`, `press`, `sel`, shadows, `--mat-*`, status colours, `--sans/--mono`, `--fs-*`, `--lh`, `--sp-*`, `--dur-*/--ease`, `--text-scale` (text size is the kit's own per-device setting, `AP`/`textScale`), etc.
- The pack **stylesheet**. Tier 3 rules are scoped to shell part selectors (`PS:13-23`) and live in the shell document. Frames are separate sandboxed documents, so nothing reaches them. (GAPS A1 agrees: `ui/mock/GAPS.md:9-11`.)
- Anything that is not `x-` colours or the fixed list: own tokens must be colours (hex) in the shell parser (`TP:112`), and the SDK filters again (`SDK/protocol.ts:90`). So **no own length/shadow/duration/image tokens reach an app**.
- **Per-app theming.** `x-*` tokens are global; nothing identifies one app to a pack (the stylesheet cannot select by app id; `PACK_PARTS` has a generic `app` part, `PS:15`). Poster's "each app owns a colour" (`TOKEN-MAP.md:92`) has no channel.
- Apps that are not SDK-based and **native pages / websites in the Browser** never get `accent`, `contrast` or `pack` (`AL:7-8`; `CONTRACT.md:1020`). Older SDKs ignore `pack` (`CONTRACT.md:1024`).
- An app **cannot see which tier-2 choices** are active except `field`; it cannot adapt to a bottom dock or a hidden sidebar beyond the existing `sidebar` visibility message.

---

## 4. The optional pack stylesheet: what it may do and how it is validated

All in `PS` (140 lines). Entry: `sanitizePackStyle(raw, scope)` (`PS:105-140`). Checked at parse (`TP:165`) and re-run at render (`TP:251`); a pack whose text no longer passes keeps its colours and loses its rules (`TP:249-250`).

**Rejected outright:** non-string; over **8 KB** (`PS:46`, `107`); any backslash (`108`); any `@` anywhere, including inside comments or strings (`111`: all at-rules, no `@font-face`, `@media`, `@import`, `@layer`, `@scope`); unclosed comment (`110`); more than **60 rules** (`47`, `117`); nested or open rules (`121`); more than **24 declarations** a rule (`48`, `125`); empty rule (`136`). Any single fault means **nothing** is applied (`139`).

**Selectors** must be `[data-part="<part>"]` then optional `[data-state~="<state>"]` and `:hover | :active | :focus-visible` only (`PS:76-99`, `35`). Output selectors are *rebuilt* from a fixed table and prefixed with `:root[data-theme-pack="<id>"]` (`PS:137`, `TP:201`). Pack text never becomes a selector. The shell does not emit `data-part` attributes [V: no `data-part` in `ui/shell/src` outside `packStyle*.ts`/`themePack.ts`]; the names are an indirection to real classes:

| Part | Real selector |
|---|---|
| `sidebar` | `.sidebar` |
| `app` | `.sidebar .app-btn` |
| `item` | `.sidebar .sb-item` |
| `topbar` | `.topband` |
| `pane` | `.pane` |
| `pane-head` | `.phead` |
| `palette` | `.palette` |
| `palette-item` | `.palette .pal-item` |

(`PS:13-23`.) The comment says "The names are the contract; the classes are not" — i.e. renaming a class is safe but removing a part is a breaking change.

**States** (`PS:26-33`): `app`: `current` (`aria-pressed=true` or `aria-current=true`), `working` (`[data-working]`); `item`: `current` (`.sel`); `pane`: `current` (`[data-focus="1"]`), `working`; `palette-item`: `current` (`aria-selected=true`). A state a part lacks is an error (`PS:90`).

**Properties allowed** (`PS:38-44`): `color`, `background`, `background-color`, `box-shadow`, `border` (+ four sides, `-color`, `-width`, `-style`), `border-radius`, `font-family/size/weight/style`, `letter-spacing`, `text-transform`, `text-decoration`, `text-underline-offset`, `padding` (+ sides, `-inline`, `-block`), `gap`, `transition`. Everything else is an error, with the header listing the deliberate exclusions: `display, visibility, opacity, position, transform, pointer-events`, size, `outline` (`PS:6-9`) — "the way back to the app list, the palette and Settings cannot be hidden by a theme".

**Values** (`PS:50-73`): ≤200 chars; alphabet `[a-zA-Z0-9#%.,()\s/+*"-]` (so no `:`, `;`, `{}`, `<`, `\`, `'`, `@`, `!`); no `!important`; balanced quotes and parens; functions only `var rgb rgba hsl hsla oklch color-mix calc min max clamp linear-gradient radial-gradient cubic-bezier steps`; `var()` must have a plain `--name`. No `url()` (not in the function list). `var()` can name **any** custom property, including the kit's (`--hair`, `--x-lamp`, …).

**Cascading / sandbox properties.** It is not in an `@layer` and not `@scope`d (the proposal wanted both, `THEME-FORMAT.md:61-62`; at-rules are rejected, so it cannot do either itself). It out-ranks shell rules by the added `:root[data-theme-pack]` prefix specificity [I]. The guard against hiding is purely the property allow-list. [I] Gaps in that guard: `font-size`, `padding`, `border-width`, `gap`, `letter-spacing` can still make a part huge or unusable; `color`/`background` are **not** contrast-checked (only the palette is); `transition` accepts any duration. These do not violate the "can't hide the way back" rule but can degrade it. Focus-visible can be restyled but not suppressed via `outline`; `box-shadow` can mimic or cover a ring [I].

**Fonts.** `font-family` is allowed but no `@font-face`, no `url()`, no custom `@import`, so only **system or already-loaded fonts** (the kit loads Google Sans via its own `@font-face`, `TK:11-16`) can be named. Poster's Helvetica stack (`GAPS.md:42`) is expressible on shell parts only.

**Built-in use today:** `night` (4 rules: lamp via `box-shadow: inset … var(--x-lamp)`, `working` brighter) and `poster` (2 rules: weight/uppercase/tracking on `pane-head`, `item[current]`). Five others use no style. Verified by script over `ui/shell/src/themes/*/theme.json`.

---

## 5. What native-side chrome is and is not theme-aware

**Theme-aware only through one binary signal**, resolved light/dark. [V]

- Shell → desktop: `postDesktop({type:"window", op:"appearance", value: resolvedTheme})` from `ui/shell/src/frame/Frame.tsx:79` (main) and `App.tsx:45` (aux windows). Rust parses only `system|light|dark` (`crates/mini-desktop/src/ipc.rs:932-937`, enum `345-349`). **No pack id, accent, colour or tint crosses this path.**
- macOS: `macos::set_appearance` sets `NSAppearance` Aqua/DarkAqua on the window (`macos.rs:688-700`), which drives vibrancy and the traffic lights. Title bar is transparent, content full-size beneath it, no title text (`titlebar.rs:1-4`, `Overlay` `15-17`). The traffic lights are *positioned* by `macos::place_traffic_lights` (`macos.rs:655-…`, re-run on resize) onto the sidebar's first row; the shell reserves the ~80 px corner (`styles.css:26-27`, `sidebar.css:78`). Vibrancy: `NSVisualEffectView` material `Popover`, behind-window, active (`macos.rs:631-641`), **hard-coded**, not a pack input.
- Liquid Glass (macOS 26): native `NSGlassEffectView` panels sized from the shell's `data-glass` elements, with an optional `tint [r,g,b,a]` per panel supplied by the shell (`glass.rs:1-14`, `58-75`, `592-593`). So glass tint is shell-driven. [I] Whether the shell sources that tint from pack tokens (vs. sidebar tint) was not traced [?].
- Windows: `win::set_appearance` calls `window.set_theme(Light|Dark|None)` and, only if `MINI_WINDOWS_BACKDROP=mica`, `apply_mica(dark)` (`win.rs:38-50`, `76-88`). The env var is opt-in, default none. `TitleBar::Frameless` on Windows (`titlebar.rs:20-22`) with the shell drawing its own caption buttons, although the module header (`titlebar.rs:6-9`) still says Windows has an OS-drawn title bar. **That doc/code mismatch is real**: the first says "Windows and Linux: the OS draws the title bar … Mini never replaces them", the enum says Windows is `Frameless`. [V both; which is current for shipping builds: ?]
- Linux: native window-manager title bar, untouched (`titlebar.rs:18-19`).

**Not theme-aware:** title-bar colour, caption-button colours (Windows), traffic-light appearance beyond light/dark, vibrancy material, window background colour before the webview paints, the dock/tray icon, native menus, notifications, native popovers (`tray.rs`, menu-bar popover), window shadow. [I from absence: no code path takes a pack, accent or colour, and `grep` of `crates/mini-desktop/src` for theme/appearance/tint found only the light/dark path and glass tint] [?: I did not read the whole 4,489-line `app.rs`].

Consequence: a theme with a dark ground in "light" mode (or any mid-tone colour) gets a native frame in the system's idea of light or dark. The shell works around this inside its own webview; native chrome cannot follow.

---

## 6. Proposed format (`ui/mock/THEME-FORMAT.md`) versus the shipped schema, and GAPS.md status

Note `THEME-FORMAT.md` has two halves: the original proposal (lines 1-112) and a "What is built" half (114-245) that was appended later. The table compares **the proposal half** to **the code**.

### 6.1 THEME-FORMAT.md fields

| Proposal field / concept | Proposal | Shipped | Status |
|---|---|---|---|
| Container: `{kind:"pack", theme:{…}}`, manifest kind `pack` | `:19-22`, `68-71` | `TP:159`; package `pack.type:"theme"` (`TP:344-358`) | **Same** |
| `id`, `name` | `:72-73` | `TP:79-80`, `163-168` | **Same** (adds id regex, 40-char name cap) |
| `extends: "base"` | `:74`, `93-94` | `extendPack` (`TP:412-424`): names a built-in or added pack; own id required; resolved at add-time; not allowed in installed packages | **Different** (no "base"; merged-and-flattened, user files only) |
| `tokens.dark` / `tokens.light` | `:75-78` | `TP:173-178`; both required | **Same** (shape) |
| Token names `ground`, `ink`, `accent`, `x-*` | `:76-77` | `TP:89-91` plus `raised`, `muted`, `faint`, `raised2`, `desk`, `side`, `wash`, `field`, `on-accent` | **Same + more**; `ink2` not settable |
| `accent` as default, only while user accent is System | TOKEN-MAP `:58-60` | `TP:247` | **Same** |
| `on-accent` settable | TOKEN-MAP `:20` | `TP:90`, `117` | **Same** (must pair with `accent`) |
| Surfaces: 2 required, others derived | TOKEN-MAP `:41-43` | Required are `ground, raised, ink, muted, faint` (5); derived exactly as specified (`TP:122-126`) | **Different** (`muted`/`faint` required) |
| Own tokens `--x-*`, "five value types: colour, length, duration, shadow, image" | TOKEN-MAP `:98-100`; format `:29-30`, `33` | Colour only (hex ± alpha), max 24 per mode (`TP:83-84`, `112`) | **Different / missing**: no length, duration, shadow, image own-tokens |
| Validated types for kit tokens: "colour, a length inside a range, a duration inside a range, a font" | `:29-30` | Colour (hex, no alpha) and one scalar `radius` only | **Missing**: kit length, duration, font tokens |
| Contrast auto-check | `:31-32` | `checkContrast` (`TP:134-154`) | **Same** (subset: only authored tokens) |
| `radius` scalar 0-1.5 | TOKEN-MAP `:64-66` | `TP:81`, `171-172` | **Same** |
| `material: solid|any` | TOKEN-MAP `:79-81` | `TP:24`, `169-170` | **Same** in schema; the proposal's rule "only a theme that sets no surfaces may say `any`" is **not enforced** (`parseThemePack` has no such check) |
| `layout.switcher` = `{part:"rail", side, width}` object | `:80` | enum `side\|dock\|island\|strip\|fan` (`TP:44`) | **Different** (string enum; no `side`, `width`) |
| `layout.lists` = `{part:"strip", shows:"focused-app"}` | `:81` | enum `drawer\|card\|shelf` (`TP:69`); "`shows` is not read" (`THEME-FORMAT.md:185`) | **Different** (3 values not 5; no filtering) |
| `layout.field`: `top\|bottom\|island` | `:43`, `82` | same enum (`TP:51`) | **Same**; delivered to apps, not drawn by the shell |
| `layout.working`: `pill\|dot\|banner\|mark` | `:44`, `83` | same (`TP:58`) | **Same** |
| `layout.narrow`: `drawer\|sheet\|strip` | `:45`, `84` | same (`TP:72`) | **Same** |
| `layout.sidebar` (`full\|rail\|hidden`) | not in proposal table | `TP:37` | **Added** (one-shot) |
| `layout.density` | not in proposal | `TP:74` | **Added** (one-shot) |
| `style` as separate `night.css` file | `:86` | inline string in `theme.json` (`THEME-FORMAT.md:139`; `TP:164`) | **Different** (inline, one file) |
| Selectors only published parts/states: `tab`, `current`, `working` | `:56-57` | parts `sidebar app item topbar pane pane-head palette palette-item`; states `current`, `working` (`PS:13-33`) | **Same idea, different names** (`tab` does not exist; `item`/`app` do) |
| Property allow-list | `:58` | `PS:38-44` | **Same** |
| `@import` banned | `:58` | all `@` rejected (`PS:111`) | **Same, stricter** |
| `url()` only for files in the theme's folder | `:58` | `url()` forbidden outright | **Different / missing**: no bundled assets |
| Bundled assets in the theme folder | `:21` | none: a pack is one JSON file; no asset field | **Missing** |
| Fonts: "system stack or a font file in the folder" | `:30` | `font-family` in style only, system fonts | **Missing** (no font files) |
| Guard: switcher/palette/settings can't be hidden | `:59-60` | property allow-list (`PS:6-9`), `data-pack-switcher` doesn't remove controls (`THEME-FORMAT.md:150-151`) | **Same** |
| Applied in `@layer theme` and `@scope (.shell)` | `:61-62` | not layered/scoped; specificity prefix instead [I] | **Missing** (and unimplementable inside the dialect) |
| Scripted pieces built in as parameterised parts (radius, item size, open on hover/press) | `:47-48` | fixed behaviours per enum value; no parameters | **Different** (no parameters) |
| Stable `data-part`/`data-state` public contract, versioned | `:108-109` | names exist (`PS:13-33`); **no version field** in the format | **Missing** (versioning) |
| Per-app colours (Poster) | TOKEN-MAP `:92` | none (§3.2) | **Missing** |
| `find` colours | TOKEN-MAP `:23`, `128` | out of tier 1, as proposed | **Same** (not present) |

### 6.2 GAPS.md items and their current status

| GAPS item | Current status in code |
|---|---|
| **A1** Apps are separate frames; only `theme/accent/contrast` sent (`:9-11`) | **Partly outdated.** The `pack` message now also sends surfaces, inks, radii and `x-*` colours, and `layout.field` (§3). The claim that a theme "cannot restyle an app's inside" still holds: only the kit tokens in §3.1 and `data-pack-field`. [V] |
| **A2** Who owns tabs and chats (`:12-15`) | **Answered in GAPS itself** (`:80-84`): Browser tabs publish as `shell.sidebar` entries; Agent chats as `state.agent`; bookmarks need a bridge addition (not built, per the doc). Not re-verified here. `layout.lists` redraws the whole sidebar and cannot filter to the focused app (`THEME-FORMAT.md:185`). |
| **A3** Six apps in the mock vs 25 (`:16-17`) | **Open.** No overflow/pinned rule in the schema; sidebar scrolling is the shell's own. |
| **A4** States no design draws (offline, failed page, zero tabs, permission cards, onboarding, lock, inbox, resume strip, layout editor chrome, narrow modes) (`:18-20`) | **Open / partial.** `layout.narrow` handles the narrow modes (`TP:72`, `store.ts:182`). Others are not theme-format questions: a pack styles via tokens and the 8 parts only, so these surfaces inherit tokens and cannot be redrawn. |
| **A5** Axes the app has (accent, density, text size, contrast, transparency, glass, reduced motion) (`:21-22`) | **Answered for some:** accent = default (`TP:247`); contrast = guarded (`TP:246`, with the OS-media caveat in §2); glass = `material` (`TP:238`); density = one-shot (`PL`); text size, motion, transparency = untouched by packs (kit-owned). Reduced motion: pack `transition` is allowed with any duration, **no reduced-motion guard on the pack stylesheet** [I: no `@media` allowed, no `data-motion` selector available, and `transition` is the only motion property]. |
| **A6** Window top edge and drag region; macOS window-button corner (`:23-25`) | Addressed in GAPS (`:83`); **no pack field** controls it. The 80 px corner is fixed by shell CSS (`styles.css:26-27`, `sidebar.css:78`); native traffic lights are placed by Rust (`macos.rs:655`). A theme cannot move them. |
| **A7** Dark mode keyed three ways (`:26-27`) | **Resolved**: format gives `light` and `dark` palettes, never a selector (`TP:173-178`); shell applies by `.dark` on `<html>` (`store.ts:1696`). |
| **A8** Token names differ; map needed (`:28-30`) | **Done**: `TOKEN-MAP.md`; implemented as `TP` token list. Note GAPS says "133 tokens", TOKEN-MAP says 174, and a regex over `tokens.css` finds **203** distinct custom-property declarations (which includes component-local ones). Counts disagree; the settable set is **22** (`TP:89-91` + 6 radii + `x-`). |
| **B** Design faults (Night icon contrast, Poster font, hit targets, forced colours, etc.) | **Not format questions** except: Poster's font replacement is expressible only for shell parts (`font-family` in style); "no forced-colours rule" — the pack stylesheet cannot use `@media (forced-colors)` (`@` banned) [I]. Fixes listed "after the audit" (`:86-91`) are in the mock only. |
| **C** `check.js` checks (`:56-63`) | Real themes are checked by `checkContrast` in the shell (`TP:134`) and by unit tests (`themePack.test.ts`, `packStyle.test.ts`, `packLayout.test.ts`) [exist; contents not read]. |
| **D** Tint and Matte not on shared core (`:65-70`) | **Open**: no `tint` or `matte` pack exists in `ui/shell/src/themes` (`TP:284-292`). |
| **E** Suggested order (`:72-76`) | Steps 1 and 3 done (A2 answered; token map written and implemented for 7). |

---

## 7. Things a theme might want that have no channel at all today

"No channel" = cannot be expressed in `theme.json` (tokens, layout, style), and for apps, cannot be received over `pack`.

**No channel to either shell or apps (never settable by a pack):**

- **Font family for the whole UI** (`--sans`, `--font`, `--font-display`, `--mono`, `TK:174-178`). Only per-part `font-family` in the shell style (system/loaded fonts only; no `@font-face`/`url()`).
- **Font files / webfonts / OpenType features** (`--font-features`, `TK:181`).
- **Type scale** (`--fs-micro … --fs-head`, `TK:187-189`; `--text-scale` is the user's, `TK:186`), line height (`--lh`, `--lh-tight`), tracking (`--tracking-*`, `--track-*`, `TK:191-193`). Shell parts can set `font-size`/`letter-spacing` on the 8 parts only.
- **Spacing scale** (`--sp-1…--sp-12`, `TK:259`) and component heights (`--row`, `--hit*`, `--field-h`, `--menu-row`, `--seg-h`, `TK:195`, `199`). Density is a user/one-shot toggle, not a theme value.
- **Shadow recipes** (`--pill-shadow`, `--hover-shadow`, `--card-shadow`, `--pop-shadow`, `--win-shadow`, `--canvas-shadow`, `TK:31-37`). Only `box-shadow` on 8 shell parts, and no `x-` shadow tokens (own tokens are colours only).
- **Hairlines and fills** (`--hair*`, `--line*`, `--fill*`, `--sel*`, `--hover`, `--press`, `--highlight`, `TK:26-29`). Pencil's tinted line (`TOKEN-MAP.md:48-49`) cannot be done at token level.
- **Border width / stroke weight** as a token. Only `border-width` in shell parts.
- **Status/semantic colours** (`ok`, `warn`, `danger`, `info`, `agent`, `progress`, `private`, `peer-*`, `conn-*`, `TK:49-57`, `77`), link colour (`--link`), mark colour, terminal colours (`--term-*`), bot avatar palette (`--bot-*`).
- **Materials** (`--mat-*`, `--blur`, `TK:42-44`, `196`) and scrims.
- **Motion**: durations/easings (`--dur-*`, `--ease*`, `--t-*`, `--e-*`, `TK:250-257`) and reduced-motion behaviour. Only `transition` on shell parts.
- **Icon set / icon weight / glyph style**: icons are code in `ui/kit/src/icons.ts`; no token or pack field. (The Pencil "hand-drawn marks" need image masks, which need `url()`/assets, both banned.)
- **Images, patterns, textures, SVG masks, gradients as tokens.** `linear-gradient`/`radial-gradient` allowed in shell-part values only; no assets.
- **Sounds, haptics.**
- **Per-app colour/branding** (Poster) in either the shell or the apps.
- **Window chrome**: title bar, vibrancy material, window background colour, traffic-light placement, caption-button colours, Mica/Acrylic (env-var only), tray/menus/dock icon (§5).
- **Pre-first-paint pack** (flash risk): `index.html` does not apply it (§2.2).
- **Pack following the person across devices** (device-local, `TP:323-324`).
- **Pack bundled with a Look**: Looks hold no pack field (`AP:182`).

**Chrome structure not expressible (beyond the enums):**

- Top-bar restructuring: no `topbar` layout field at all. The `topbar` part is stylable (colours, padding, type) but cannot be moved, split, shown/hidden or reordered. Dial/Pearl/Night "no top band" is addressed in GAPS A6 but there is no field for it.
- Sidebar position (right side), width, group order, item order, which controls appear, which are hidden. Only `sidebar: full|rail|hidden`, `switcher`, `lists`, `narrow`, `working`.
- Parameterised parts (rail width, fan radius/arc, drawer size, hover vs press open): fixed per enum (§6.1).
- Pane layout (gutters, gaps, split seams), pane header placement, palette layout.
- Lists filtered to the focused app (`shows` is not read).
- Browser tab strip placement (the shell does not place it, `THEME-FORMAT.md:183-184`).

**Channels that exist but only partly:** radii (one scalar, `TP:81`), accent (default only), colours (22 names), `x-*` (colours only, usable only via the shell stylesheet or an app's own CSS that already reads `var(--x-…)`, which no app is told to expect), `field` placement (opt-in per app).

---

## 8. Risks to keep in mind when extending the format

### 8.1 Backwards compatibility (7 built-ins, installed packs, stored user packs)

- **Strict parser = forward-incompatible by design.** Any new top-level key or layout key is an *error* in every shipped shell (`TP:161`, `195`). A pack using a new field will be refused entirely by older shells; there is no `version` or `minShell` field in the format. [V] If installed packs (`pack.theme` in a `.minipkg`) can reach older hosts, they will be silently dropped from the list (`readInstalledPacks` skips failures, `TP:354-356`) with no error shown to the person. `manifest.minHost` exists on packages (`theme-dusk/manifest.json`) but is not tied to format features [I].
- **Stored user packs are re-parsed on every read** (`TP:325`, `335`), and silently dropped if they fail (`TP:336`). Tightening any rule (a stricter contrast minimum, a narrower stylesheet dialect, a tighter id regex) **deletes people's saved packs on next launch** with no message [V]. The same for the installed-pack cache (`TP:361-366`). The stylesheet has a softer path: a pack that fails the style check at render time keeps its colours but loses its rules (`TP:249-252`), but at *parse* time `sanitizePackStyle` failing rejects the whole pack (`TP:165`). **Those two behaviours disagree** [V].
- **Built-ins are checked lazily, on first read** and "stop the build's tests" if they fail (`TP:293-298`). Any new rule must keep all 7 passing; adding a required field breaks them.
- **Derived surfaces are baked on export/`extends`** (`TP:313-321`, `408-410`): if the derivation constants (3%, 8%, 4%, 8%) change, built-ins that leave surfaces to derive (all 7 do: none set `raised2/desk/side/wash/field`) will change appearance. Pinning derivation would need a version. [V from the theme.json script: no built-in sets those keys]
- **Part and state names are a public contract** (`PS:12`, `THEME-FORMAT.md:108-109`). `data-part` selectors map to classes; removing `.app-btn` or `.sb-item` silently breaks `night` and `poster` (they use `item`, `app`, `pane`, `pane-head`).
- **Tier-2 semantics are mixed**: `sidebar`/`density` are one-shot user writes, the rest are live. A new field must pick one; mixing makes "choose Mini again" ambiguous (`PL:1-5`).
- **SDK/app contract.** The `pack` message is additive and old SDKs ignore it (`CONTRACT.md:1024`). New token names will be silently dropped by SDKs with the old allow-list regex (`SDK/protocol.ts:90`); the 48-token cap truncates silently (`protocol.ts:121`). Extending the settable token list needs a shell and SDK change, plus SDK-version tolerance.
- **Token name drift**: `x-` limit mismatch risk. Shell allows `x-` + 1 letter + up to 30 more (33 chars, `TP:83`); CONTRACT says `x-` and up to 31 letters (`CONTRACT.md:1024`); SDK regex equals the shell's (`protocol.ts:90`). Consistent in code, documented slightly differently. [V]
- **Doc drift.** `THEME-FORMAT.md` header ("nothing is built"), the proposal tables, GAPS A1, and `TOKEN-MAP.md` ("nothing has been run in the real app") all predate the built half. People extending from the top of the doc will plan against a stale model.

### 8.2 Security of third-party packs

What is good [V]: no script anywhere; hex-only colours (`TP:92-94`); stylesheet rebuilt rather than passed (`PS:1-4`); closed selector/property/function sets; size/rule/declaration caps; `@`, `\`, `url()` banned; validated again at render; installed packs go through the identical parser (`TP:354`); the SDK re-validates anything sent into a frame and drops from-app `pack` messages (`CONTRACT.md:1024`); the host also only checks `object`.

Residual risks:

- **Stylesheet legibility attacks, not code execution.** Unchecked colours in `style` (`color`, `background`, `box-shadow`, gradients) can produce unreadable or deceptive UI on shell parts, e.g. matching text colour to background on the palette or sidebar, or large `padding`/`font-size`/`border-width` pushing controls out of reach (`PS:38-44`). The "can't hide the way back" guard (`PS:6-9`) covers `display/position/size/opacity/transform`, not these. [I]
- **`var()` can read any custom property**, which is fine today (all values are non-secret), but if a future token carries a secret or a URL, `var()` becomes an exfiltration-adjacent channel [I].
- **Any new value type is the risky one**: the mock's own notes flag the image type (`TOKEN-MAP.md:98-100`). `url()` and `data:` must stay forbidden or be restricted to package-local assets, which requires a loader that does not exist.
- **Fingerprinting / UI redress**: lookalike chrome (a pack drawing a fake "Allow" prompt using `pane-head` text transforms/colours) [I]. Permission and consent UI is shell chrome; confirm they are outside the 8 part names.
- **Packs reaching apps**: apps get 41 colours/lengths; the SDK filters, and values are ≤32 chars. Low risk. Under Increase Contrast a pack could still tint apps' ground (surfaces are sent regardless of contrast, only `muted`/`faint` are dropped, `TP:221`) [V].
- **Install trust**: the `dev.mini.*` id prefix rule (host turns off non-Mini packages with that prefix, `THEME-FORMAT.md:245`); a pack's permissions are none, but a package still passes through install flows.
- Native chrome is unaffected by packs (§5), which is itself a mitigation.

### 8.3 Contrast enforcement

- Enforced only for the 7 surfaces × {`ink`, `ink2`, `muted`, `faint`} and the accent pairs (`TP:134-154`). Not enforced for: `x-*`; `accent` on `side/desk/wash/field` (the kit's own table does this, `AP:21-23`); anything the pack doesn't set but the pack's ground changes the meaning of (`--link` on a coloured ground, status `*-ink` on its `*-wash`, `--on-badge`, `--pill`/`--pop` fixed light/dark backgrounds, `--mat-*` fixed tints); and the pack stylesheet.
- **Liquid Glass**: `material: any` is the only way to give way to glass; with `solid`, a pack paints opaque surfaces under glass. The `TK:153`/`163` stronger-contrast values for liquid are overridden by the pack's `muted`/`faint` (higher specificity) [I]. The contrast numbers the pack was checked against assume its own surfaces, which is right for `solid`, but with `any` + glass, the pack's `muted/faint` sit over whatever the glass is over; no check can exist.
- **Increase Contrast** attribute is honoured, the OS media query path may not be (§2 caveat) [I]; the pack's own palette is **not** re-checked against a stronger threshold.
- Light/dark threshold uses WCAG ratios from `@mini/kit` (`contrastRatio`), same as the kit tests (`TP:13`, `85`).
- **Dark in light mode** (an inverted theme) is rejected by the lighter/darker rule (`TP:140-141`), so a "dark only" or "light only" pack is impossible: both palettes are required and polarity-checked. Night, Poster's "dark first" designs must provide a light palette. [V]
- Accent contrast: pack accent uses 3:1 on `ground` and `raised` only (`TP:151-152`); user accents get 3:1 on `ground`, `side` and `raised` (`AP:21-23`) — a pack accent can fail 3:1 on `side` [V, comparing the two comments/checks].

### 8.4 Performance of switching

- Switching a pack = one signal write, then (a) rebuild and replace one `<style>` element's `textContent` (≈ radii 1 + 4 per mode × 2 + own rules; `TP:236-253`), (b) set/remove up to 5 root attributes (`TP:259-277`), (c) post `pack` + maybe `accent` to **every** ready frame (`AL:178-183`; the JSON diff prevents resends, but every frame recomputes `packTokens` and posts), (d) each frame runs `setProperty` for ≤41 properties on its root. A root-level custom-property change forces a document-wide style recalc in the shell and in each frame [I]. With many open apps (kept alive by the frame LRU, `ui/shell/src/state/frameLru.ts` exists) that is N recalcs; cost not measured [?].
- Validation cost: ~60 contrast computations per pack (`TP:296`). Built-ins are lazy (`TP:300-307`); **user and installed packs are parsed at module load** (`TP:342`, `368`), i.e. on the startup path, with sanitisation of each style (`TP:165`) and then again each time it renders (`TP:251`: `sanitizePackStyle` runs inside `themePackCss`) [V]. A pack switch therefore re-sanitises the chosen pack's style; cheap at 8 KB, but a larger limit, more tokens or more rules would scale that [I].
- Adding more settable tokens grows both the stylesheet and the message to every frame; the SDK cap is 48 (`SDK/protocol.ts:92`) and the 41 used leaves little headroom. Raising it needs a coordinated SDK change.
- `sidebar.css` pack rules are all `:root[data-pack-…]` attribute selectors with large structural changes (`switcher` re-parents layout to a bottom dock/fan). Changing them forces a layout of the shell and a resize of every pane and iframe [I]. Pearl, Dial and Spine are the cases to benchmark. Motion: `fan` and `drawer`/`sheet` animate with transitions that are disabled for reduced motion (`mini-ui.css:2034-2035` in the design copy; real file not read for the same lines [?]).
- First paint: because the pack is applied after the bundle, a startup with a pack chosen likely paints the default colours first (§2.2) [I]; moving the pack application into the `index.html` pre-script would require duplicating validation or caching the generated CSS, which increases surface area.

---

## 9. Not determined

- Whether `mini app check` / `mini app pack` run the shell's pack validation (only `crates/mini-contract` was read; `crates/mini` was grepped, not read).
- Where the shell gets the native glass `tint` from (pack colours or sidebar tint).
- Contents of the tests (`themePack.test.ts`, `packStyle.test.ts`, `packLayout.test.ts`, `contrastBridge.test.ts`) were not read; no tests were run.
- Whether the real `sidebar.css` pack rules (`:420-512`) disable animation under reduced motion. Only the design copy in `docs/design/mini-vision/screens/mini-ui.css:2034-2035` was seen.
- Whether Windows ships `Frameless` or OS-drawn title bars (`titlebar.rs` header and enum disagree).
- Real-browser behaviour of the OS `prefers-contrast: more` interaction with pack `muted`/`faint` (inferred from specificity), the first-paint flash, and per-frame recalculation cost.
- Whether any app's own stylesheet (Browser, Agent) reads `data-pack-field` today.
