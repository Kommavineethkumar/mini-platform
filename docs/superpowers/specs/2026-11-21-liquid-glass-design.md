# Liquid Glass (native) — design

Status: approach approved by Vinny on 2026-11-21 after the spike (`spikes/liquid-glass`, commit ea11d59).
Branch: `feat/liquid-glass-native`, worktree `mini-platform-liquid-glass`. Nothing here lands on `main` yet.

## Intent

An optional "Liquid Glass" look for Mini that is real Apple glass, not a CSS imitation. The reference is
the three screenshots in the brief (task rows over a wallpaper, the "Listening…" pill, the Synq agent
list). The earlier attempt on `wip/liquid-glass-and-widgets` (commit 3004165) was rejected: the glass
looked artificial and mimicked, borders/shadows/animations felt fake, the layout was not liked and
components looked washed out. Do not reuse its CSS material.

## Goals

- Glass panels are `NSGlassEffectView` (macOS 26+), drawn natively under a transparent webview.
- Glass takes its colour from whatever is behind it. Two sources:
  1. a wallpaper the user picked, drawn natively behind the panels;
  2. no wallpaper + fully transparent window: the real macOS desktop passes through.
- Works on any wallpaper; no colour is hard-coded to the blue of the reference shots.
- Opt-in and separate. The existing themes and the existing `data-material` work are untouched.
  Starts in the Agent app only, then the shell sidebar, later other apps.
- Customisable by the user: on/off, wallpaper (pick image / none = desktop), glass style
  (regular / clear), tint (none / dark / light / accent, plus strength), motion (on / reduced).

## Non-goals

- Glass that refracts page content scrolling under it (the spike showed this limit: native glass sits
  below the web layer, so it bends the wallpaper or desktop, never HTML). Scrolled lists fade or clip
  at docked bars instead.
- Windows and Linux native glass. They, and macOS < 26, get the fallback below.
- Moving other apps to glass in this work.

## Anti-goals

- No CSS `backdrop-filter` stand-in presented as "Liquid Glass" on macOS 26. If native glass is not
  available the setting says so and falls back; it never fakes it silently.
- No washed-out text: every text tier must hold contrast on a bright and a dark wallpaper.

## Constraints found in the code

- Apps are iframes inside the shell's single webview (`ui/shell/src/frame/AppFrame.tsx`). The window is
  already transparent with an `NSVisualEffectView` behind it (`crates/mini-desktop/src/macos.rs`,
  `install_vibrancy`). Sidebar transparency and tint already exist as settings
  (`appearance.sidebarTransparency`, `sidebarTint` in `ui/shell/src/state/store.ts`).
- Native views are already positioned from measured web rects for the Browser app
  (`NativeCmd::SetBounds`, `crates/mini-desktop/src/native.rs`, `cap.rs`). Glass follows that precedent.
- `objc2-app-kit` 0.3.2 has `NSGlassEffectView` and `NSGlassEffectContainerView` bindings.
- The Agent paints an opaque ground plus `DitherBackdrop`; both must go transparent under glass.

## Approaches considered

- A. Native glass panels under a transparent webview, positions reported from the page. **Picked.**
  Real material, real refraction and highlights, follows system settings. Cost: rect tracking, macOS only.
- B. GPU shader in the page (WebGL refraction of a wallpaper texture). Cross-platform and can refract
  page content, but it is an imitation, cannot see the real desktop, and is what was rejected in spirit.
- C. CSS `backdrop-filter` + gradients. Already tried on the other branch and rejected.

## Design

### 1. Native glass layer (`crates/mini-desktop`)

New module `glass.rs`, ported from the spike. One `GlassLayer` per window:

- `host`: an `NSView` inserted below the webview, above the existing vibrancy view. While glass is
  on, the vibrancy view is hidden, so the glass refracts the real desktop (or the wallpaper) rather
  than an already blurred picture; turning glass off, or falling back, shows it again.
- `wallpaper`: a layer-backed `NSView` (aspect-fill image). Hidden = desktop pass-through.
- `panels`: `HashMap<String, NSGlassEffectView>` keyed by a stable id from the page. Each has frame,
  corner radius, style (regular/clear) and optional tint colour.
- `apply(GlassFrame)`: diff by id inside one `CATransaction` with actions disabled, so panels never
  animate behind the page. Unknown ids are created, missing ids removed.
- `set_wallpaper(Option<path>)`, `set_enabled(bool)`. Disabled removes the host and restores today's look.

Web coordinates are top-left CSS px; conversion to AppKit's bottom-left happens in one pure function
(unit-tested, no AppKit needed). Runtime check: macOS < 26 reports `supported: false`.

IPC: a new shell-only desktop message `glass` with `{ op: "sync" | "config", ... }`, handled next to the
existing window messages in `ipc.rs`. Only the shell origin may send it; apps never talk to it directly.

### 2. Shell bridge (`ui/shell`)

- `state/glass.ts`: settings signals persisted under `appearance.glass.*`
  (`enabled`, `wallpaper`, `style`, `tint`, `tintStrength`, `clarity`, `motion`), plus `supported` from the host.
- `state/glassBridge.ts`: every panel gets a tint floor in the theme's ground colour. `clarity` (0–100,
  default 100) sets it: at 100 the floor is the thinnest that keeps every ink 4.5:1 over the worst
  wallpaper (`TINT_FLOOR`, about a quarter of the wallpaper showing); at 0 the glass is frosted
  (`TINT_FLOOR_DENSE`, about a tenth). No clarity goes below `TINT_FLOOR`, so text is readable at every
  setting (revised 2026-11-23: clarity used to thin the floor to almost nothing, which left text at 1.1:1
  at clarity 100 and 2.3:1 at the old default of 50). In between the floor moves in even steps of optical
  density, −ln(1 − alpha), so each step lets the same share more of the wallpaper through. Regular and
  Clear get the same floor: Regular's frost adapts to what is behind it, so it is not credited. Increase
  Contrast raises the floor to `TINT_FLOOR_CONTRAST` where clarity leaves it thinner.
- A collector merges rects from two sources into window coordinates and posts one `glass sync` per
  animation frame, only when something changed:
  - shell-owned elements marked `data-glass` (sidebar, later top bar);
  - app frames, which report their own `data-glass` rects through the SDK; the shell offsets them by
    the iframe's rect and clips them to it. Hidden/occluded frames contribute nothing.
- Settings → Appearance gets a "Liquid Glass" group with the options above. Disabled with an
  explanation when `supported` is false.

### 3. SDK (`sdk/js`)

`mini.glass.track(root)`: observes `[data-glass]` elements (ResizeObserver, scroll, MutationObserver)
and posts `{ id, x, y, w, h, radius, depth, style }` to the shell. The theme message gains
`material: "liquid"` so an app knows to drop its opaque ground. No-op outside the desktop host.

### 4. Agent theme (`apps/agent`)

A separate stylesheet `liquid.css`, active only under `[data-material="liquid"]`. Ground and
`DitherBackdrop` go transparent; panels become transparent boxes with `data-glass`. Layout follows the
references: agent cards with a dot-matrix progress meter and percentage, expandable step list with
dimming tiers, floating composer ("Ask anything…" with a `+`), voice pill ("Listening…" with stop).
Text tiers are fixed white/ink alphas checked against bright and dark wallpapers. Animations are few
and physical (spring on expand, dot-matrix pulse) and stop under reduced motion.

### 5. Sidebar (after the Agent is accepted)

The sidebar becomes one glass panel (`data-glass` on the `<aside>`), replacing the tint overlay when
Liquid Glass is on. `sidebarTransparency`/`sidebarTint` keep working when it is off.

### 6. Reflections (added 2026-11-21, asked for by Vinny)

The references show more light than plain glass gives: a bright edge along each panel, a soft sheen
sweeping across the surface, and the wallpaper's bright areas blooming through. `NSGlassEffectView`
supplies its own highlights but exposes no control over them, so the extra light is drawn natively in
the same glass layer, one overlay per panel, never in CSS:

- `rim`: strength of the edge highlight (gradient stroke following the corner radius).
- `sheen`: strength of the diagonal specular sweep (`CAGradientLayer`, screen-blended).
- `angle`: light direction shared by rim and sheen, so every panel is lit from the same side.
- `bloom`: brightness/saturation lift on the wallpaper layer, which is what makes light spill through.
- `follow`: optional, the sheen shifts slightly with the pointer. Off under reduced motion.

All are 0–100 sliders (angle in degrees) under `appearance.glass.reflection.*`, with presets
"Subtle", "Reference" (tuned to the screenshots) and "Off". The default is "Off" (revised
2026-11-21 after review): Apple's glass already draws its own edge light, so out of the box the
user sees only that, and these sliders sit under "Extra light effects" for anyone who wants more.
At 0 the overlay layers are not created.
Colours come from white at varying alpha only, so reflections stay wallpaper-neutral.

Wire format: an additive `reflection` object on the `glass config` message. Built as phase 1b, after
phase 1 lands, so the running phase is not disturbed.

### 7. Whole of Mini: sidebar, top bar and every app (scope widened 2026-11-21 by Vinny)

Liquid Glass is one setting for the whole window, not an Agent-only theme. The non-goal "moving other
apps to glass" above is withdrawn. All 24 apps with a UI paint `var(--ground)` from `@mini/kit`
(`ui/kit/src/tokens.css`), which gives one switch for all of them. Two tiers:

- Tier 1, every app, no per-app code: under `[data-material="liquid"]` the kit makes `--ground`
  transparent, and the shell registers each visible app pane as one glass panel (the shell already
  knows each pane's rect, so no in-app tracking is needed). The sidebar (`Sidebar.tsx`) and the top
  bar (`TopBand.tsx`) are shell-owned glass panels of their own. Kit surfaces (`--raised`, cards,
  fields, popovers, toasts) get liquid values in the kit so they read as layers on the pane.
- Tier 2, per app, opt-in: an app marks inner elements `data-glass` through the SDK tracker to get
  separate floating panels (cards, composer, pills). The Agent is first, matching the references.

Reading surfaces stay legible: long text and code (Editor, Terminal, Reader, Notes, the Browser's page
area, Canvas) sit on the pane's `regular` glass with a stronger tint by default, set per app through a
kit token (`--lg-content-tint`), so glass never costs readability. Web pages in the Browser are opaque
by nature and stay so; only its chrome is glass.

Each app needs an audit pass for colours that bypass the kit tokens (hard-coded backgrounds, opaque
sticky headers). That is per-app CSS work, done in parallel batches.

### 8. A selectable theme; the current look stays (decided 2026-11-21 by Vinny)

Settings → Appearance gets a "Look" choice: **Classic** (today's Mini, the default, unchanged in every
detail) and **Liquid Glass**. It is independent of Light/Dark/Auto, which keep working under both.
Persisted as `appearance.look` (`classic` | `liquid`). Picking Liquid Glass reveals its options
(wallpaper, style, tint, reflections, motion); picking Classic hides them, removes the native layer
and keeps the saved values for next time. Every liquid rule in the kit and in apps is scoped under
`[data-material="liquid"]`, so Classic cannot regress; a test asserts Classic's computed tokens are
identical with the feature present.

### 9. Material fidelity checklist

What makes glass read as real rather than imitated. Each item has one owner so nothing is drawn twice.

| Aspect | Owner | Rule |
|---|---|---|
| Refraction, lensing at edges | native (`NSGlassEffectView`) | never approximated in CSS |
| Borders | native rim overlay (section 6) | liquid CSS sets `border: 0` on glass elements; no CSS hairline on top of the native edge |
| Shadows | native, under each panel | liquid CSS sets `box-shadow: none` on glass elements; depth 0/1/2 maps to three shadow strengths. The window's own system shadow is off while glass is on (AppKit traces it around the panels' soft shadows as a jagged line) and comes back with Classic |
| Reflections | native overlays (section 6) | one light angle for the whole window |
| Corner radii | page reports, native draws | nested panels are concentric: inner radius = outer radius − inset; one radius scale in the kit |
| Pixel alignment | native | frames snap to device pixels so edges never blur or shimmer while moving |
| Merging of neighbours | `NSGlassEffectContainerView` | panels in one group (for example the agent cards) share a container with spacing so close panels blend like the system's |
| Tint and adaptivity | native tint + scheme | glass follows Light/Dark; tint is the user's choice; the accent colour is kept for content, not smeared on glass |
| Text and icons | kit liquid tokens | fixed ink tiers with a contrast floor checked on bright and dark wallpapers (`ui/kit/src/contrast.ts`) |
| Hover / press | CSS on content + native highlight | a brief light lift on the panel, no scale wobble; off under reduced motion |
| Inactive window | native | glass dims as system windows do when Mini is not key |
| Resize, drag, scroll | bridge | sync in the same frame, no implicit animations |
| Layer order | native | wallpaper < glass < rim/sheen < webview; popovers and menus get their own panel above the pane's |
| Accessibility | host reports, UI obeys | Reduce Transparency → Classic surfaces; Increase Contrast → stronger tint and a solid edge; Reduce Motion → no sheen follow, no springs |

### Fallback

macOS < 26, Windows, Linux, or "Reduce transparency": the setting is shown as unavailable and the app
keeps the current theme. No imitation.

## Phases (each ≤ 5 files, verified, approved before the next)

1. Native glass layer + IPC (`glass.rs`, `macos.rs`/`native.rs` hook, `ipc.rs`, `Cargo.toml`, tests).
1b. Native reflection overlays (rim, sheen, angle, bloom, follow) on the `glass config` message.
2. Shell bridge + settings state + Appearance UI (including the reflection sliders and presets).
3. Kit liquid tokens + shell panels for sidebar, top bar and app panes (tier 1: every app on glass).
4. SDK tracker + Agent liquid theme (tier 2, matching the references).
5. Per-app audit of colours that bypass the kit, in parallel batches of 5–8 apps per subagent.

## Open risks

- Rect tracking lag during fast scroll or resize. Mitigation: sync in the same frame, panels that
  scroll are kept few (cards), docked bars never move.
- The shell's own opaque surfaces between the iframe and the window must be transparent wherever a
  glass panel sits; Phase 2 has to audit that path.
