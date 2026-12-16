# Jelly App Icons Implementation Plan

## Amendment (2026-12-16): Jelly is an icon pack

Read this first. Where it disagrees with the tasks below, this section wins.

The owner looked at the proof and changed three things.

1. **Jelly is an icon pack in the shell, not a replacement for each app's own icon.** `apps/<id>/icon.svg` stays as it
   is and is the "Classic" pack. Jelly lives in `ui/shell/src/iconPacks/jelly/<app id>/`: `icon.svg` (flat) and the
   layers it was cut into, `N-role.svg`, numbered back to front. The pack in use is the appearance setting
   `appearance.iconPack` (`jelly` by default, `classic`), chosen in Settings > Appearance > App icons. An app the pack
   has no icon for keeps its own. This is built: `ui/shell/src/state/iconPacks.ts`.
2. **The 26 icons are the original Jelly drawings, split into layers, not redrawn.** So an icon has one to five layers
   (the Mini mark has eight), and the roles are `back`, `body`, `detail`, `accent`. Rules that say "three to six
   layers" or "`back` and `body` are required" now read "one to six layers, `body` is required".
3. **Jelly icons carry a short shadow** in the shell (`ui/shell/src/styles.css`), since they stand free.

What that does to the tasks:

| Task | Now |
|---|---|
| 1, 2 | Done in scratch. |
| 3 | The tool reads layers from `ui/shell/src/iconPacks/jelly/<app id>/` and from `assets/brand/mini/`, and writes `icon.svg` beside them. It never writes under `apps/`. `--check` proves every `icon.svg` is what the layers flatten to. |
| 4 to 7 | Unchanged. `iconLayers` is how an app that is not in a pack ships its own layered icon. |
| 8, 9, 11 | Unchanged in behaviour. Layers come from the pack when the pack has the app (bundled, loaded on first need), otherwise from the app's own `iconLayers` through the host. |
| 10 | Replaced by the pack. No app version changes. |
| 12 | Mini.app's Dock icon is the Jelly flower. |
| 13 | The guide covers both: drawing an icon for a pack, and an app shipping its own. |

Git: the owner asked for this work to be committed on `icons/jelly` and merged into `main`. Sub-agents still do not
run git; the session that owns the branch commits.


> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give Mini's 26 apps and Mini itself one layered icon family (Jelly) that is a glass icon in the macOS Dock and moves, layer by layer, inside Mini's shell.

**Architecture:** Hand-drawn layer SVGs are the only source. One Node tool flattens them into the `icon.svg` the shell already draws, writes an Icon Composer document per icon, and checks every rule. A new optional manifest field, `iconLayers`, lets the host serve each layer and the kit stack them as `<img>`s that move on hover and launch.

**Tech Stack:** Node 24 (`node:test`), Rust (axum host, serde contract), Preact + vitest (kit and shell), Apple Icon Composer `ictool` and Xcode `actool` (Mac only, never needed by a check), Python + Pillow (existing brand script).

**Spec:** `docs/superpowers/specs/2026-12-16-jelly-app-icons-design.md`

## Global Constraints

- Layer and icon SVGs: `viewBox="0 0 64 64"`; hex colours only (Icon Composer misreads `hsl()`); no `<filter>`, `<text>`, `<script>`, `<image>`, `<foreignObject>`, no outside links; ids unique within an icon.
- Three to six layers per app icon, up to twelve for the Mini mark. `back` and `body` are required.
- Orange `#FC9E3D` and its tones belong to the Mini mark and the Agent app only.
- Every icon reads as a flat still at 16 px on `#ececf0` and on `#1c1c1e`.
- Icon Composer documents use at most four groups.
- App icons reach the shell only through `<img>`. No package SVG is ever inlined into the shell's page.
- Nothing moves at rest, nothing loops, and no layer moves when motion is reduced (`data-motion="reduced"` on the root, or the system setting).
- Layered motion only where an icon is drawn at 28 px or more.
- Durations and easings come from the tokens in `ui/kit/src/tokens.css`; `pnpm lint:style` gives new files a budget of zero raw values.
- `check` runs without Apple software.
- Agents do not run git in this repository (`docs/AGENTS.md`). Tasks end with verification; the owner commits.
- Each task touches five files or fewer, except Task 10 (one generator run) as the spec allows.

**One correction to the spec, made in Task 1.** The spec asks for the body to reach 3:1 against both backgrounds. A light candy body (yellow Notes) cannot do that on a light background and stay yellow. The rule becomes: the deep tone reaches 3:1 on `#ececf0`, the mid tone reaches 3:1 on `#1c1c1e`, and the mid tone reaches at least 1.6:1 on `#ececf0`.

**Two things the code decided.**
- The shell draws the Mini mark nowhere today, and Mini has no startup screen. The approved "blink once at startup" has no place to play, so the mark goes on Settings > About and blinks once when that page opens (Task 12).
- The relay gateway treats `/api/v1/apps/…/icon` as a static asset by its ending. Layer URLs need the same treatment (Task 6).

## Review Focus

1. **A listed layer is missing, too large, or not an SVG.** The host answers 404 for that layer; the shell shows the flat icon with the one-piece motion; no broken image. (Tasks 6, 8)
2. **A layer path tries to leave the package** (`..`, leading `/`, backslash). The manifest is invalid and the host refuses the path. (Tasks 4, 6)
3. **A newer shell meets an older host or relay** that has no layer route. The layer fetch fails once, is remembered as failed for the session, and the icon behaves as an icon with no layers. (Task 8)
4. **Motion is reduced.** The layer stack is never mounted; hover changes brightness only. (Task 8)
5. **The moment ends early**: the pointer leaves mid-lift, the tile unmounts as the app opens, focus moves by keyboard. No icon is left lifted, and keyboard focus lifts exactly as hover does. (Tasks 8, 9)

---

### Task 1: Proof (scratch only)

**Files:** nothing in the repository except the one spec line named above. All output under `<scratch>/jelly-proof/`.

**Interfaces:**
- Produces: `ramp.mjs` exporting `ramp(hue: number): { light: string; mid: string; deep: string; shade: string }` (hex) and `contrast(a: string, b: string): number`, moved into `tools/app-icons/` in Task 3. Orange is fixed, not computed: `mid` is `#FC9E3D`.
- Produces: layer files `<scratch>/jelly-proof/layers/<id>/N-<role>.svg` for `mini`, `mini-dock`, `files`, `vault`, `terminal`, following the spec's anatomy and file naming (`1-back.svg`, `2-body.svg`, …; roles `back`, `body`, `detail`, `accent`, `shine`).

- [ ] **Step 1:** Write `ramp.mjs` (OKLCH to sRGB hex, gamut-clipped). Print tones for the four proof icons and confirm the corrected contrast rule passes for each.
- [ ] **Step 2:** Astra 6.3 draws the five layer sets to the anatomy, using only the printed tones and white.
- [ ] **Step 3:** Build an Icon Composer document for each and render default, dark, tinted and clear with `ictool`. Confirm how a dark tile is declared (`fill-specializations` in `icon.json`); if Icon Composer does not honour it, use one mid tile per app.
- [ ] **Step 4:** Build `motion.html`: each icon at 28, 44 and 64 px as a stack of `<img>`s with the hover lift, pointer lean, press squeeze and open spring, plus the Mini blink. Tune distances and timings here using the token values from `ui/kit/src/tokens.css`. Record the final numbers in the page.
- [ ] **Step 5:** Render `sheet.png`: flat icons at 16, 24, 40, 64 px on light and dark, next to the four glass renders.
- [ ] **Step 6:** Correct the contrast sentence in the spec.
- [ ] **Gate:** the owner approves the look and the motion.

### Task 2: All 27 masters (scratch only)

**Files:** `<scratch>/jelly-masters/layers/<id>/…` for 26 apps, `mini` and `mini-dock`; `<scratch>/jelly-masters/family.json`.

**Interfaces:**
- Produces: `family.json`: `{ "apps": { "<app id>": { "hue": number } }, "mini": { "tile": ["#hex", "#hex"] } }`. No two neighbours in the launcher's default order share a hue.

- [ ] **Step 1:** Assign hues; print every app's tones.
- [ ] **Step 2:** Astra draws the remaining 23 to the approved proof.
- [ ] **Step 3:** Check every icon at 16 px on both backgrounds; send back any that fail, naming the app and what is lost.
- [ ] **Step 4:** Render the full sheet as in Task 1.
- [ ] **Gate:** the owner approves the sheet.

### Task 3: The tool

**Files:**
- Create: `tools/app-icons/layers.mjs`, `tools/app-icons/composer.mjs`, `tools/app-icons/ramp.mjs`
- Rewrite: `tools/app-icons/build.mjs` (the untracked draft); delete `tools/app-icons/icons.json`
- Create: `tools/app-icons/family.json` (from Task 2)
- Test: `tools/app-icons/build.test.mjs`
- Modify: `package.json` (add `tools/app-icons/*.test.mjs` to `test:tools`; add `"icons": "node tools/app-icons/build.mjs"` and `"icons:check": "node tools/app-icons/build.mjs --check"`)

**Interfaces:**
- `layers.mjs`: `readLayers(dir: string): Layer[]` where `Layer = { role: string; file: string; svg: string }`, ordered by the number in the file name. `checkLayers(id: string, layers: Layer[], rules: { maxLayers: number; tones: string[]; orange: boolean }): string[]` returns one plain sentence per problem, empty when clean. `flatten(layers: Layer[]): string` returns one SVG with each layer's content in a `<g>`.
- `composer.mjs`: `composerFiles(id: string, layers: Layer[], tile: { light: string; dark: string }): Record<string, string>` maps paths inside `<id>.icon/` to text. `shine` layers are left out. Groups: front, body, back.
- `build.mjs`: `build(root: string): Record<string, string>` maps repo-relative paths to generated text (`apps/<id>/icon.svg`, `assets/app-icons/<id>.icon/**`, each `apps/<id>/manifest.json` with `iconLayers` rewritten). CLI: no flag writes; `--check` writes nothing and exits 1 listing stale files and rule breaks; `--sheet <dir>`; `--ramp <hue>`; `--brand` (Task 12).

- [ ] **Step 1: Write failing tests** in `build.test.mjs`, one per rule, each building a tiny layer set in a temp folder:

```js
test("a layer with an hsl() colour is refused", …)          // problem mentions the file and "hex"
test("a filter, text, script, image or outside link is refused", …)
test("the same id in two layers is refused", …)
test("two layers are too few and seven are too many for an app", …)
test("orange is refused outside mini and agent", …)
test("a colour outside the app's tones and white is refused", …)
test("flatten keeps layer order, back first", …)
test("composer output is identical on two runs and leaves out shine", …)
test("build rewrites iconLayers to match the folder", …)
test("the committed icons are current", …)                   // build(repo) equals what is on disk
```

- [ ] **Step 2:** Run `node --test tools/app-icons/build.test.mjs`. Expected: fail, modules not found.
- [ ] **Step 3:** Implement the three modules and the CLI. The size cap per layer file is 4096 bytes.
- [ ] **Step 4:** Run the tests again. Expected: all pass except "the committed icons are current", which passes after Task 10; mark it `todo` until then.
- [ ] **Step 5:** `pnpm lint:biome`. Expected: no new diagnostics.

### Task 4: The manifest field

**Files:**
- Modify: `crates/mini-contract/src/lib.rs` (`Manifest` at :149, `validate` at :698, tests at :1711)
- Modify: `crates/mini-contract/src/schema.rs` (`KNOWN_FIELDS` :17, `icon` :55, count assertion :274)
- Regenerate: `sdk/types/manifest.schema.json`
- Modify: `sdk/types/index.ts` (`Manifest` :99)
- Modify: `docs/CONTRACT.md` (:13 and the package layout block)

**Interfaces:**
- Produces: `Manifest.icon_layers: Option<Vec<String>>` (JSON `iconLayers`, omitted when `None`); TypeScript `iconLayers?: string[]`.
- Produces: `pub fn icon_layer_path_ok(p: &str) -> bool` in `lib.rs`, used by the host and the Portal.

- [ ] **Step 1: Write failing tests** in `lib.rs`:

```rust
#[test] fn icon_layers_are_optional_and_round_trip()      // absent stays absent; ["icon/1-back.svg","icon/2-body.svg"] survives
#[test] fn icon_layers_need_two_to_twelve_entries()       // 1 and 13 are invalid
#[test] fn icon_layers_stay_inside_the_package()          // "../x.svg", "/x.svg", "a\\b.svg", "./x.svg" invalid
#[test] fn icon_layers_are_svg_and_distinct()             // "icon/a.png" invalid; a repeated path invalid
```

- [ ] **Step 2:** `cargo test -p mini-contract icon_layers`. Expected: fail to compile.
- [ ] **Step 3:** Add the field and `validate_icon_layers(&self) -> MiniResult<()>`, called from `validate`. Path rule as `validate_skills` (:873): relative, no backslash, no `.` or `..` segment; must end `.svg`. The existing `icon` field gains no new check, so no published manifest becomes invalid.
- [ ] **Step 4:** Add `iconLayers` to the schema; change the count to 39 ("38 manifest fields plus $schema"). Describe `icon` as "Path of the app's icon inside the package: a flat colour SVG on a 64-unit canvas that reads at 16 px." Run `UPDATE_SCHEMA=1 cargo test -p mini-contract schema`.
- [ ] **Step 5:** Add the TypeScript field; correct `docs/CONTRACT.md`.
- [ ] **Step 6:** `cargo test -p mini-contract` and `pnpm typecheck`. Expected: pass.

### Task 5: Layers reach the package

**Files:**
- Modify: `sdk/js/src/vite.ts` (`validateDist` :65, the icon copy at :230)
- Test: `sdk/js/test/vite-build.test.ts`
- Modify: `crates/mini-portal/src/scan.rs` (:192, tests at :278)

**Interfaces:**
- Consumes: `iconLayers` from Task 4; `mini_contract::icon_layer_path_ok`.
- Produces: every `iconLayers` path present in `dist/` at the same relative path, so `tools/pack-apps.mjs` (which zips `dist/`) packs it unchanged.

- [ ] **Step 1: Write failing tests:** in `vite-build.test.ts`, "a built app carries its icon layers" and "a listed layer that does not exist fails the build, naming the file"; in `scan.rs`, `icon_layers_are_read_and_checked` (a missing layer warns `icon_layer_missing`; a non-SVG warns `icon_layer_not_svg`; both use the 64 KB cap `MAX_ICON_BYTES`).
- [ ] **Step 2:** Run `pnpm --dir sdk/js test vite-build` and `cargo test -p mini-portal icon_layers`. Expected: fail.
- [ ] **Step 3:** Implement the copy and the two checks.
- [ ] **Step 4:** Run both again. Expected: pass.

### Task 6: The host serves layers

**Files:**
- Modify: `crates/mini-host/src/api.rs` (route :95, `app_icon` :1155)
- Modify: `crates/mini-host/src/apps.rs` (`local_icon` :2228)
- Modify: `crates/mini-host/src/relay/gateway.rs` (:270)
- Test: `crates/mini-host/tests/host.rs` (`notes_pkg` :247, icon call :945)

**Interfaces:**
- Produces: `GET /api/v1/apps/{id}/icon/{n}`, `n` from 0, back first. 200 with the icon route's headers, ETag and `?v=` caching; 404 when the app has no such layer, the path fails `icon_layer_path_ok`, the file is missing, over 64 KB, or does not contain `<svg`.
- Produces: `pub fn local_icon_layer(package_id: &str, n: usize) -> Option<String>` in `apps.rs`, memoised up to 512 entries.
- The response building in `app_icon` moves into one private function both handlers call. Cache entries for layers are keyed `"{id}/{n}"` in the existing `caches.icons` map.

- [ ] **Step 1: Write failing tests** in `host.rs`: give `notes_pkg` two layer files and `iconLayers`; then

```rust
// layer 0 and 1: 200, content-type image/svg+xml, same content-security-policy as the icon
// layer 2 (not listed): 404
// a package whose iconLayers names a missing file: 404 for that layer, 200 for /icon
// If-None-Match with the returned etag: 304
```

- [ ] **Step 2:** `cargo test -p mini-host --test host ui_actions_connect_flow_and_misc`. Expected: fail with 404 on layer 0.
- [ ] **Step 3:** Implement the route, `local_icon_layer`, and extend the gateway's static rule to paths matching `/api/v1/apps/{id}/icon/{digits}`.
- [ ] **Step 4:** Run the test again, then `cargo test -p mini-host`. Expected: pass.

### Task 7: Listings carry the layer count

**Files:**
- Modify: `crates/mini-host/src/apps.rs` (`app_json_view` :699, `slim::SlimManifest` :573)
- Modify: `crates/mini-host/src/updates.rs` (:328, :1655), `crates/mini-host/src/remote/snapshot.rs` (:275)
- Modify: `ui/shell/src/api/client.ts` (`SlimManifest` :525)
- Test: `crates/mini-host/tests/host.rs`

**Interfaces:**
- Produces: `"iconLayers": <number>` beside each `"icon"` / `"iconUrl"` URL in the app row, update entries and the remote snapshot; `iconLayers` kept in the slim manifest. TypeScript: `"iconLayers"` added to the `SlimManifest` pick. Intent and widget rows are left alone: they are never drawn at 28 px or more.
- Produces for the shell: `app.manifest.iconLayers?.length ?? 0` is the layer count of an installed app.

- [ ] **Step 1: Write failing test:** the slim app row for the test app has `manifest.iconLayers` of length 2 and `iconLayers: 2`; an app without the field has `iconLayers: 0`.
- [ ] **Step 2:** Run it. Expected: fail.
- [ ] **Step 3:** Implement with one helper, `fn icon_layer_count(m: &Manifest) -> usize`.
- [ ] **Step 4:** `cargo test -p mini-host` and `pnpm typecheck`. Expected: pass.

### Task 8: The kit's layered icon

**Files:**
- Create: `ui/kit/src/iconStack.tsx`
- Test: `ui/kit/src/iconStack.test.tsx` (`// @vitest-environment happy-dom`, `render` from `preact`, as `checkRadio.test.tsx`)
- Modify: `ui/kit/src/components.tsx` (`AppIcon` :900)
- Modify: `ui/kit/src/tokens.css` (beside `.mini-app-icon` :1173)
- Modify: `ui/kit/src/index.ts`

**Interfaces:**
- Produces: `IconStack({ flat, layers, size, play, fallback }: { flat: string; layers: string[]; size: number; play?: "open"; fallback?: preact.ComponentChildren })`. `flat` and `layers` are ready-to-use image URLs.
- Produces: `layerSrc(src: string, n: number): string` puts `/n` before any query string.
- Produces: `AppIcon` gains `layers?: number` (default 0) and `play?: "open"`. With `size >= 28` it renders through `IconStack`, using `layerSrc(src, n)`; below 28 it is unchanged.
- The moving host is the nearest ancestor matching `button, a, [data-icon-host]`; the stack listens there for pointer enter, leave, move, focus in and focus out.
- Custom properties set on each layer `<img>`: `--i` (index, back is 0) and `--n` (count). On the stack: `--lean-x`, `--lean-y` in the range -1 to 1.
- Classes: `mini-icon-stack`, `is-lifted`, `is-pressed`, `is-opening`; one-piece fallback on the flat image: `mini-app-icon is-lively`.

Behaviour the tests pin (numbers come from Task 1's page):

```ts
test("at rest it renders exactly one img, the flat icon")
test("below 28 px it never mounts a stack and attaches no listeners")
test("layers are fetched in idle time, not on mount")                 // none requested before the idle callback fires
test("hover on the host mounts one img per layer, back first, with --i 0..n-1")
test("keyboard focus lifts the same way as hover")
test("leaving removes is-lifted and returns to one img after the settle")
test("pointer down adds is-pressed; play='open' adds is-opening once")
test("a failed layer is remembered: no stack, flat img gets is-lively, no second request")
test("with reduced motion no stack is mounted and no listener leans the icon")
test("unmounting mid-lift clears timers and listeners")
test("layerSrc('/api/v1/apps/a/icon?v=3', 1) is '/api/v1/apps/a/icon/1?v=3'")
```

- [ ] **Step 1:** Write the tests above.
- [ ] **Step 2:** `pnpm --dir ui/kit test iconStack`. Expected: fail.
- [ ] **Step 3:** Implement `IconStack`. Reduced motion comes from the kit's `reducedMotion()` and `onMotion()` (`ui/kit/src/motion.ts`). Layer readiness uses the same pattern as `loadAppIcon` (:887), with failures cached.
- [ ] **Step 4:** Add the CSS rules to `tokens.css`: transforms computed from `--i`, `--n`, `--lean-x`, `--lean-y`; transitions `var(--t-move) var(--ease-pop)`; press uses `var(--press-scale)` and `var(--t-press)`; the open spring is one keyframe with `animation-delay: calc(var(--i) * var(--t-stagger))`. Under `:root[data-motion="reduced"]` and the matching media query, the lively hover is `filter: brightness(1.08)` and nothing else.
- [ ] **Step 5:** Run the kit tests, `pnpm --dir ui/kit typecheck`, `pnpm lint:style`. Expected: pass, no new style debt.

### Task 9: The launcher and the app frame

**Files:**
- Modify: `ui/shell/src/frame/launcher/Tile.tsx` (:51)
- Modify: `ui/shell/src/frame/AppFrame.tsx` (`BootNote` :1015)
- Modify: `ui/shell/src/frame/layer.css` (`.fl-boot` :20) only if the open spring is clipped
- Test: `ui/shell/src/frame/launcher/tileIcon.test.ts`

**Interfaces:**
- Consumes: `AppIcon` props from Task 8; `app.manifest.iconLayers` from Task 7.
- Produces: `iconLayerCount(app: ShellApp): number` in `Tile.tsx`'s folder, used by both files.

- [ ] **Step 1:** Test `iconLayerCount`: 0 for no field, the length otherwise, 0 for a length of 1.
- [ ] **Step 2:** Pass `layers={iconLayerCount(app)}` in the tile (hover, focus, press) and `layers` plus `play="open"` in `BootNote` (the second half of launch).
- [ ] **Step 3:** `pnpm --dir ui/shell test`, `pnpm --dir ui/shell typecheck`. Then run Mini and confirm by eye: hover and focus lift a pinned tile; pressing squeezes; the loading view springs once; a 16 px icon in the sidebar does not move.

### Task 10: The icons land

**Files:** for each of 26 apps: `apps/<id>/icon/*.svg` (new), `apps/<id>/icon.svg` and `apps/<id>/manifest.json` (generated); `assets/app-icons/<id>.icon/**` (generated).

- [ ] **Step 1:** Copy the approved masters into `apps/<id>/icon/`.
- [ ] **Step 2:** Raise each app's `version` in `manifest.json` by one patch. `package.json` versions are left alone; they already differ from the manifests.
- [ ] **Step 3:** `pnpm icons`, then `pnpm icons:check`. Expected: exit 0.
- [ ] **Step 4:** Remove the `todo` from "the committed icons are current"; `pnpm test:tools`. Expected: pass.
- [ ] **Step 5:** `node tools/app-icons/build.mjs --sheet <scratch>/landed` and compare with the approved sheet.
- [ ] **Step 6:** Build one app (`pnpm --dir apps/notes build`) and confirm `dist/icon/` holds its layers.

Packing, signing and the release gate are the owner's (`tools/RELEASE-CATALOG.md`).

### Task 11: Library and install pages

**Files:**
- Modify: `ui/shell/src/pages/common/ui.tsx` (`AppIcon` :527, `useIconData` :515)
- Modify: `ui/shell/src/pages/library/index.tsx`, `Street.tsx`, `AppDetail.tsx`, `InstallFlow.tsx`

**Interfaces:**
- Consumes: `IconStack` from Task 8; `iconLayers` counts from Task 7.
- Produces: the shell's `AppIcon` gains `layers?: number`. Each layer goes through the same fetch and `svgDataUrl` check as the icon before it is handed to `IconStack`.

- [ ] **Step 1:** Test, beside the existing icon data tests: a layer that fails `svgDataUrl` yields no stack.
- [ ] **Step 2:** Implement `useIconLayers(url: string | undefined, count: number): string[] | null` and pass `layers` from the four pages. Entries for apps that are not installed pass 0.
- [ ] **Step 3:** `pnpm --dir ui/shell test`, `pnpm typecheck`, `pnpm lint:style`. Confirm by eye in the library.

### Task 12: Mini.app, the brand files and the About page

**Files:**
- Create: `assets/brand/mini/*.svg` (the mark's layers, both forms); generated `assets/brand/Mini.icon/**`, `Assets.car`, `mini.icns`, `apple-build.json`
- Modify: `tools/app-icons/build.mjs` (`--brand`)
- Modify: `assets/brand/build_icons.py`
- Modify: `scripts/package-macos.sh` (:123), `packaging/macos/Info.plist.in`
- Modify: `ui/shell/src/pages/settings/About.tsx` (and two generated mark files beside it)

**Interfaces:**
- `--brand` writes, from the mark's layers: `mini-icon.svg`, `mini-icon-flat.svg`, `mini-icon-small.svg`, `mini-icon-16.svg`, `mini-icon-store.svg` (tiled form), `mini-tray-template.svg`, `mini-tray-white.svg` (one-colour silhouette), and `Mini.icon/`. On a Mac with Icon Composer it also runs `actool` and writes `Assets.car`, `mini.icns` and `apple-build.json` (`{ "source": "<sha256 of Mini.icon's files>" }`). `--check` fails when that hash is stale.
- `build_icons.py` stops drawing the wordmark. It reads those SVGs and keeps making the PNG sets, `.ico`, Linux theme, store images, tray PNGs and `.rgba` files. Its `render` uses `rsvg-convert` when present and headless Chrome otherwise. It no longer writes `mini.icns`.

- [ ] **Step 1:** Tests in `build.test.mjs`: "brand output is identical on two runs" and "a changed mark layer makes check report the Apple files as stale".
- [ ] **Step 2:** Implement `--brand`; run it; run `python3 assets/brand/build_icons.py`; run `pnpm --dir tools/site-web sync`.
- [ ] **Step 3:** `package-macos.sh` copies `Assets.car` into `Contents/Resources`; `Info.plist.in` gains `CFBundleIconName` `Mini`. Run `scripts/package-macos.sh` and confirm `plutil -lint` passes and Finder shows the glass icon.
- [ ] **Step 4:** About page: the free-standing mark at 48 px, eyes as a second `<img>` that blinks once on open (one keyframe in `tokens.css`, off when motion is reduced).
- [ ] **Step 5:** `pnpm test:tools`, `cargo test -p mini-desktop --lib`, `pnpm typecheck`, `pnpm lint:style`. Open `assets/brand/contact-sheet.png` and check every size.

The relay site's own favicon (`tools/relay-web/public/favicon.svg`) is separate artwork and is not changed.

### Task 13: The guide and the template

**Files:**
- Create: `developer/app-icons.md`; add it to `developer/order.txt` after `manifest.md`
- Modify: `developer/manifest.md` (:145, and a new `iconLayers` row)
- Modify: `developer/skills/mini-app/SKILL.md` (after :25)
- Modify: `tools/templates/app/` (`icon/1-back.svg`, `icon/2-body.svg`, `icon/3-detail.svg`, `icon.svg`, `manifest.json`)

- [ ] **Step 1:** Write the guide with the sections the spec lists, using pictures rendered from the real family.
- [ ] **Step 2:** Replace the template's 16-unit stroke icon with a three-layer Jelly starter that passes `checkLayers`.
- [ ] **Step 3:** `node tools/build-dev-docs.mjs` and `pnpm test:tools`. Expected: pass.

## Final verification

`pnpm typecheck`, `pnpm lint`, `pnpm lint:style`, `pnpm test`, `pnpm test:tools`, `cargo test --workspace --exclude mini-desktop`, `cargo test -p mini-desktop --lib`, `pnpm icons:check`.
