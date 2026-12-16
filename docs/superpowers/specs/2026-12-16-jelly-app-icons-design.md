# Jelly app icons: layered, glass in the Dock, moving in the shell

Status: draft for approval. Date: 2026-12-16.

## Intent

Mini's 26 apps and Mini itself get one icon family, called Jelly: soft, solid shapes in two shades of one colour.
The owner chose it from seven candidates because it looks like nothing else in a Dock or a launcher.

Three things were asked for on top of the look:

1. The icons go through Apple's Icon Composer, so the Mini app has a real layered glass icon on macOS.
2. The quality is what a person would expect from Apple: every icon built from real layers, clean at every size.
3. The icons move. The layers shift against each other inside Mini's shell.

A fourth thing was asked for at the start and still stands: a guide, so a person building a new app can make an
icon that belongs to the family.

The Mini icon must look special next to the app icons and carries no lettering.

## Goals

- Every app icon and the Mini mark is drawn as a short stack of layers, back to front.
- One set of layer files feeds three outputs: the flat `icon.svg` the shell draws today, an Icon Composer document,
  and the layer stack the shell animates.
- Mini.app on macOS ships an icon compiled from an Icon Composer document, with its light, dark, tinted and clear
  looks, and keeps a plain `.icns` for older macOS.
- In the shell, layers move on hover and on launch. Nothing moves at rest.
- An app with no layers still works and still gets a simpler motion.
- A new app's icon can be made by following one page, and a tool tells the author what is wrong with it.

## Non-goals

- No animated Dock icon. macOS does not animate Dock icons and Icon Composer documents hold no motion.
- No motion that loops. The screen stays calm (see `docs/dev/SIMPLE_FIRST.md`).
- No motion written by an app. Every icon moves by the same rule, owned by the shell.
- No glass effect inside the shell. Glass is Icon Composer's rendering and stays in the Dock.
- No change to the small interface icons in `ui/kit/src/icons.ts`.
- No "this app has something new" motion in this work (see Open 2): the shell has no such signal per app today.

## Anti-goals

- An icon that needs motion or glass to be understood. Each one must read as a flat still image at 16 px.
- Layers added to raise a count. A layer exists because it sits at its own depth.
- A family only an illustrator can extend.

## Constraints (all tested on this machine or read from the repository unless marked)

Icon Composer and Xcode (this machine has Xcode 27.2):

- Icon Composer keeps SVG gradients inside a layer.
- Icon Composer ignores SVG blur filters.
- Icon Composer misreads `hsl()` colours: a blue folder rendered purple. Colours must be hex.
- Icon Composer's command-line tool rendered six groups and twelve layers in one group. The app itself is believed
  to allow four groups (not tested), so documents stay within four.
- `xcrun actool` compiles an Icon Composer document into `Assets.car` (about 1.9 MB) plus an `.icns`, and reports
  the two `Info.plist` keys to set (`CFBundleIconName`, `CFBundleIconFile`).
- The tinted and clear looks render from the same document.
- The release job packages Mini.app on a `macos-15` runner (`.github/workflows/release.yml`). Its Xcode is older
  than the one that understands Icon Composer documents (believed, not tested), so the release job cannot be the
  thing that compiles the icon.

The repository:

- The shell draws an app icon through `<img>` so a package's SVG can never run a script. This property must hold
  for layers too. There are two components named `AppIcon`: the kit's (`ui/kit/src/components.tsx`, takes `src`)
  and the shell's wrapper (`ui/shell/src/pages/common/ui.tsx`, takes an app), used by the library and install pages.
- Icons are drawn at 28 px or more in the launcher tiles (44 and 28), the app frame while an app loads (28), the
  library (28 to 48) and the install flow (44). Everywhere else they are 16 to 24 px.
- The host serves an icon at `/api/v1/apps/{id}/icon` (`crates/mini-host/src/api.rs`). First-party icons come out
  of the bundled package through `local_icon` (`crates/mini-host/src/apps.rs`), which reads only the `icon` file.
- First-party apps ship as packed, hashed, signed packages (`packages/*.minipkg`, `packages/catalog.json`), behind
  a release gate (`tools/RELEASE-CATALOG.md`). A changed icon is a changed package.
- `scripts/package-macos.sh` copies `assets/brand/mini.icns` into the bundle; `Info.plist.in` names it.
- The manifest's `icon` is described as a 16-pixel stroke icon in `currentColor` in three places
  (`docs/CONTRACT.md` line 13, `developer/manifest.md`, `sdk/types/manifest.schema.json`). No shipped app follows
  that; all 26 are 64-unit colour icons. The words are stale and get corrected here.
- Ownership (`docs/AGENTS.md`): the contract crate, `sdk/types` and `docs/` belong to the integrator, and agents do
  not run git. This work touches those paths, so it needs the owner's say-so; the owner commits.

## Approaches considered

**Where the motion lives** (decided by the owner)

| | What a person sees | Cost | |
|---|---|---|---|
| A. Layers stacked and moved by the shell | Layers shift at different depths as a person interacts | The manifest gains an optional list of layer files | **Chosen** |
| B. Animation written inside each `icon.svg` | Icons loop, or play once on load; they cannot react | None in the shell; 26 looping icons | Rejected: not calm, not reactive |
| C. The flat icon moves as one piece | A scale or a bounce | Smallest | Kept as the fallback for apps with no layers |

**How the shell gets the layers** (my call)

| | How | Why / why not |
|---|---|---|
| 1. `iconLayers` in the manifest, one SVG file per layer | The host serves each file; the shell stacks `<img>`s | **Chosen.** Plain to read, checked like `icon`, keeps the no-script property |
| 2. One SVG, layers picked by a `#fragment` | No contract change | Hides a rule inside the file; the shell cannot learn the layer count without parsing the SVG |
| 3. The shell inlines the SVG and moves its groups | One request | Puts package markup in the shell's page; needs a sanitiser. Rejected for safety |

**Who draws** (my call)

Astra 6.3 drew Jelly and the owner liked its hand. Astra redraws all 27 as layered masters to the anatomy below;
this session writes the spec, builds the tools, and checks every render. A second pair of eyes on each icon is the
point of the split.

## Design

### 1. Anatomy of an icon

A 64 × 64 unit canvas. Free-standing shape, no tile, inside a 4-unit margin. Key edges sit on whole units that are
multiples of 4 where the shape allows, so the 16 px render lands on whole pixels.

Layers, back to front. An app icon has three to six; the first two are required.

| Layer | What it is | Colour |
|---|---|---|
| `back` | The part behind: gives the silhouette and the sense of thickness | The deep tone |
| `body` | The main face | A gradient from the light tone to the mid tone |
| `detail` | Marks on the face: lines, holes, a second shape | Deep tone, or white |
| `accent` | One small element in a second colour, when the idea needs it | Any family colour except orange |
| `shine` | A soft highlight along the top edge | White, low opacity. Left out of the Icon Composer document, which adds its own |

An icon may have two `detail` layers when two marks sit at different depths (the vault's dial over its door).

**Colour.** Each app has one hue. A hue gives four hex tones: light, mid, deep and shade. The tool prints the four
tones for a hue so nobody picks them by eye. Orange `#FC9E3D` belongs to the Mini mark and the Agent app only.
Contrast is checked on the tones, not by eye: the deep tone reaches 3:1 against `#ececf0`, the mid tone reaches 3:1
against `#1c1c1e`, and the mid tone reaches at least 1.6:1 against `#ececf0` (round 2 failed on light for Capital,
Sysmon and Terminal). A single 3:1 rule for the body on both backgrounds was the first draft; a light candy body
cannot meet it on a light background and keep its colour, so the deep tone carries the outline there.

**The Mini mark.** The orange flower with two eyes. It is the only icon whose parts are all separate layers: each
petal, the centre, the eyes, the shine. It may use up to twelve layers. It has two forms:

| Form | Used for |
|---|---|
| On a deep midnight tile | Everything the operating system shows as "the Mini app": the Icon Composer document, `.icns`, `.ico`, the Linux icon theme, the store images, the installer |
| Free-standing | Inside the shell, the favicons, and the one-colour tray silhouette |

In the Icon Composer document the tile is the document's fill, not a group. The petals are one group, the centre a
second, the eyes a third.

**Small sizes first.** Each icon is judged at 16 px before any other size. Round 2's weak spots are the starting
list: Chromium's land masses, Creative's palette holes, and anything with thin interior lines.

### 2. One source, three outputs

The layer files are the source. They live with the app that owns them.

```
apps/<id>/icon/1-back.svg        source, drawn by hand
apps/<id>/icon/2-body.svg
apps/<id>/icon/3-detail.svg
apps/<id>/icon.svg               generated: the layers flattened into one file
assets/app-icons/<id>.icon/      generated: Icon Composer document
assets/brand/mini/…              the Mini mark's layers
assets/brand/Mini.icon/          generated: Icon Composer document for Mini.app
```

`tools/app-icons/build.mjs` does the work. The untracked draft of this tool from earlier in the session is
rewritten for Jelly; its glyph-on-a-tile generator goes.

- **build**: flatten layers into `icon.svg`; write each Icon Composer document; rewrite `iconLayers` in each
  manifest so the list and the folder cannot disagree.
- **check**: write nothing; fail if any generated file is stale, or any rule below is broken.
- **sheet**: render every icon at 16, 24, 40 and 64 px on light and dark, plus Icon Composer's default, dark, tinted
  and clear renders when Icon Composer is installed.
- **ramp**: print the four tones for a hue.

An Icon Composer document is text: an `icon.json` and the layer SVGs. The tool writes both the same way every
time, so `check` compares them byte for byte and needs no Apple software. The files only Apple's tools can make
(`Assets.car`, `.icns`, the glass renders) are covered by a recorded hash of the layers they were made from;
`check` fails when that hash no longer matches, and says to rebuild on a Mac with Icon Composer.

Rules the check enforces on every layer: `viewBox="0 0 64 64"`; hex colours only; no `<filter>`, `<text>`,
`<script>`, `<image>`, `<foreignObject>` or outside links; ids unique within the icon; a size cap per file (builder
picks, about 4 KB); three to six layers (twelve for Mini); the tone contrast rule above; orange only where allowed.

In an Icon Composer document each app icon sits on a tile: a pale tint of its hue in light, a dark one in dark.
`back` is one group, `body` a second, everything in front a third, so glass and shadow fall between the depths.

### 3. The manifest

One new optional field.

```json
"icon": "icon.svg",
"iconLayers": ["icon/1-back.svg", "icon/2-body.svg", "icon/3-detail.svg"]
```

- Back to front. Two to twelve entries. Each is a path inside the package, checked exactly as `icon` is.
- `icon` stays required in practice: it is the still image, the small-size image, and what an older Mini draws.
- An older Mini ignores the field. A newer Mini with an app that has no field uses the flat icon. The manifest
  schema version does not change.
- Order is the only depth information. An app cannot say how far or how fast a layer moves.

The stale description of `icon` is corrected in the same change, in all three places: a 64-unit colour SVG, flat,
readable at 16 px.

Places this reaches, for the plan to size: `crates/mini-contract` (the struct and its checks), `sdk/types` (schema
and types), `docs/CONTRACT.md`, the SDK build that copies `icon.svg` into `dist`, the Portal's package scan, and
`tools/pack-apps.mjs`.

### 4. The host

- `GET /api/v1/apps/{id}/icon/{n}` serves layer `n`, with the same headers and path checks as the icon route.
- First-party apps read layers from the bundled package. `local_icon` reads one named file today; it gains a
  sibling that reads a layer, and the icon cache is keyed by app and layer, not by app alone.
- Wherever the host already sends `"icon": "/api/v1/apps/{id}/icon"`, it also sends `"iconLayers": <count>`
  (0 when the app has none). An app that is listed but not installed has none.

### 5. The shell

The motion lives in the kit, as a layered form of the kit's `AppIcon`, using the kit's existing motion helper
(`getMotion`) and tokens (`--dur-*`, `--ease`, `--ease-pop` in `ui/kit/src/tokens.css`). The shell's own `AppIcon`
wrapper passes the layer count through. Callers that draw small icons change nothing.

**At rest** it is what it is today: one `<img>` of the flat icon.

**Layers load in idle time.** After a screen with large icons has painted, the shell fetches the layers of the
icons on it when the browser is idle, and keeps them for the session. Nothing is fetched before first paint. If a
person reaches an icon before its layers have arrived, that one interaction uses the fallback motion.

**Two motions**, built from transforms on the stacked `<img>`s:

| Moment | Where | What happens |
|---|---|---|
| Hover or keyboard focus | Launcher tiles, library, install flow | Layers lift apart: the back stays, each layer in front rises and grows a little more than the one behind. The stack leans a pixel or two toward the pointer. Leaving springs it back. |
| Launch | Press on a launcher tile, then the app frame's loading view | On press the layers squeeze together. The launcher tile goes away as the app opens, so the second half plays on the 28 px icon the app frame shows while the app loads: the layers spring apart one after another, front last, then settle. Once. |

**Size rule.** Layered motion only in the four places icons are 28 px or more (listed under Constraints). Below
that (tabs, lists, menus) icons do not move at all; layers cannot be told apart at 16 px.

**Fallback.** An icon with no layers gets the same two moments as one piece: a small scale on hover, a
press-and-pop on launch.

**Reduced motion.** With the system setting on, no layer moves; hover is a brightness change only.

**The Mini mark** gets one signature of its own: its eyes blink once. This is the single exception to "every icon
moves by the same rule", and it is my proposal, not something asked for. The approved wording was "when Mini
starts", but the shell draws the mark nowhere and has no startup screen. Proposed instead, and waiting on the
owner: the mark goes on Settings > About and blinks once when that page opens.

### 6. Mini.app and the brand files

- `Mini.icon` is compiled on a Mac with Icon Composer by the icon tool, and the results (`Assets.car`, `.icns`)
  are committed under `assets/brand/`, as `mini.icns` is today. `scripts/package-macos.sh` copies both into the
  bundle and `Info.plist.in` gains `CFBundleIconName`. The release runner needs nothing new.
- macOS that understands `Assets.car` icons shows the glass icon; older macOS shows the `.icns`.
- `assets/brand/build_icons.py` draws everything from the "mi" wordmark today. Every output that is the app icon is
  remade from the Mini mark in the form the table in section 1 gives it.
- The menu-bar and tray images are also the wordmark. They become a one-colour silhouette of the flower. This is my
  call; see Open 3.

### 7. The guide

`developer/app-icons.md`, linked from `developer/manifest.md` and the `mini-app` skill.

It covers: the anatomy table; how to pick a hue and get its tones; a worked example from blank canvas to passing
check; the 16 px test; do and don't pictures taken from the real family; how to preview the motion; and, for people
with a Mac, how to open the Icon Composer document. It says plainly that the icon is drawn by hand: the rules make
that an hour's work with a starting template, not a job for an illustrator.

A starter set of layer files ships in the app template (`tools/templates/app/`).

## Order of work

Each step ends with something the owner looks at before the next begins. Steps keep to five files or fewer except
where noted.

1. **Proof, in scratch only.** The Mini mark and three apps (Files, Vault, Terminal) drawn in layers, taken through
   Icon Composer, with a single HTML page showing the motions. The owner approves the look and the feel here,
   before 23 more icons are drawn.
2. **All 27 masters, in scratch only.** Astra draws; this session checks each at 16 px; the owner approves the sheet.
3. **The tool** and its tests.
4. **The manifest field**, with the stale `icon` wording fixed.
5. **The host** route and listings.
6. **The shell** motion.
7. **The icons land** in `apps/`, each app with a patch version bump. This is one generator run across 26 folders,
   so it cannot keep to five files; it is reviewed from the sheet and `check`. Packing, signing and the release
   gate are not part of this step (see Open 1).
8. **Mini.app and the brand files.**
9. **The guide** and the template.

## Left to the builder

- Exact distances, scales and timings of the motions, tuned in step 1.
- The hue for each app, with no two neighbours in the launcher's default order sharing one.
- The per-file size cap and the exact tones formula.
- How `sheet` renders SVG to PNG.
- File lists and test names for each step.

## Open, for the owner

1. **Releasing the 26 apps.** New icons mean 26 changed packages. Proposed: this work stops at the changed sources
   and version bumps, and the owner runs the pack, sign and release-gate steps, since those need the signing setup.
2. **The "something new" hop.** Offered earlier as a third motion. The shell has no per-app signal for it today,
   so it is left out here and can be added when such a signal exists.
3. **The tray and menu-bar image:** flower silhouette (proposed) or keep the wordmark.
4. **The blink at startup:** keep or drop.
5. **Integrator-owned paths.** This work edits `crates/mini-contract`, `sdk/types` and `docs/`. Approval of this
   document is taken as the go-ahead for those edits; nothing is committed by this session.
