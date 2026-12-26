# Liquid Glass theme, widget themes and the widget catalog

**Re-scoped 2026-11-20 (Vinny): the Liquid Glass material is parked** (sections 1 and 1.1, and the `--lg-*` tokens; the work is kept on branch `wip/liquid-glass-and-widgets`). **Widgets go ahead on the current theme, a little refined.** For this branch: the widget `glass` preset is defined from the existing kit tokens (`--mat-*`, `--raised`, `--hair*`, `--card-shadow`, `--accent`), not from `--lg-*`; it uses `backdrop-filter` only where the existing materials already do, and degrades to tidy opaque cards. Sections 2 to 4 (widget themes, catalog, widgets for every app) are fully in scope, functionality complete. Read every `--lg-*` mention below as "the existing material tokens".

Status: decided 2026-11-20 (Vinny). Source of truth for the three work streams below. Extends D23 and `docs/design/app-kinds.md` § 7; it does not replace them. Widgets stay **data, not frames** (CONTRACT § 3.7): the shell and the Dashboard draw `WidgetData`. Better looks come from the renderer and from tokens, never from per-app HTML.

## 0. Visual reference

Reference images are in the session scratchpad (copy them to `docs/design/img/liquid-widgets/` if you need them kept):
`/private/tmp/claude-502/-Users-vineeth-14679-Documents-Vinny-projects-mini-platform/12ee06a8-2300-4e1a-be51-0f05c55d70c9/scratchpad/ref/` (`x-post.jpg` is the key one; `gumroad-1..8.jpg` show Small, Medium, Large and XL widgets).

What to take from it (Nox Glaze, iOS 26 style):
- A big rounded slab (radius about 40 px on large, 28 px on small) of **frosted, refractive glass**: the wallpaper shows through, blurred and slightly magnified at the edges, with a thin bright rim, a soft inner top highlight and a long soft shadow.
- **Split widgets**: a frosted-glass pane beside a solid near-black pane in one slab (summary on the glass, detail on the black). Small widgets are a single glass slab with a pill header.
- Type: clean sans, white on dark; bold dates and values; muted grey secondary text; one hot accent (orange `#ff5a1f`) for "today" and "now".
- Content: calendar grid, agenda rows with icon + time, checklist rows with circle bullets, dotted grids, rings.
- Sizes: Small, Medium, Large, XL. Map to Mini sizes `s m l xl` (1x1, 2x1, 2x2, 4x2).

## 1. Theme model: two independent axes

| Axis | Values | Where it lives | Default |
| --- | --- | --- | --- |
| **Material** | `liquid` \| `classic` | core setting `appearance.material`; `data-material` attribute on `<html>` and on every app frame's root | `liquid` |
| **Scheme** | `light` \| `dark` \| `system` | exists today (the `.dark` class on `<html>`) | `system` |

Liquid is a material, not a colour scheme: liquid works in light and in dark, and "classic" is today's look unchanged. `data-material` reaches app frames through the same channel that carries light/dark today (find it; do not invent a second one).

### 1.1 Liquid tokens (defined once in `ui/kit/src/tokens.css`)

Liquid re-maps the existing tokens (`--mat-*`, `--ns-glass*`, `--side`, `--raised`, `--hair*`, `--pop`, shadows) under `:root[data-material="liquid"]` so that every app that already uses the kit looks liquid with no per-app change, and it adds these, each with a light and a dark value:

| Token | Meaning |
| --- | --- |
| `--lg-wallpaper` | the layered mesh-gradient / soft-light backdrop painted behind the whole shell, so glass has something to refract |
| `--lg-fill`, `--lg-fill-strong`, `--lg-fill-solid` | glass fill (translucent), a denser glass, and the opaque fallback |
| `--lg-blur`, `--lg-saturate`, `--lg-filter` | `blur(Npx) saturate(Nx)` pieces and the combined filter value |
| `--lg-rim` | the 1 px bright edge plus inset top highlight (a `box-shadow` list) |
| `--lg-specular` | the thin gradient sheen laid on top edges |
| `--lg-shadow`, `--lg-shadow-lift` | resting and lifted shadows |
| `--lg-radius-slab` (28px), `--lg-radius-card` (20px), `--lg-radius-ctl` (12px), `--lg-radius-pill` (999px) | the corner scale |
| `--lg-ink`, `--lg-ink-2`, `--lg-ink-3` | text on glass (must pass the contrast tests on the glass over the wallpaper's worst case) |
| `--lg-accent` | the hot accent (orange `#ff5a1f` default; follows the app accent where one is set) |

Fallbacks are part of the theme, not extras: `prefers-reduced-transparency`, the existing no-`backdrop-filter` `@supports` branch and the "Reduce transparency" setting all map liquid to opaque `--lg-fill-solid` surfaces. `prefers-reduced-motion` turns off specular drift and spring easing.

**Apps run in iframes**: `backdrop-filter` inside a frame cannot sample the shell behind it. Liquid therefore needs (a) frames with transparent roots where the platform allows it, and (b) every app root painting its own `--lg-wallpaper` layer so its glass cards have something to blur. Settle which (a) or (b) per surface after reading how frames mount; document the answer in section 5 of this file.

## 2. Widget themes (per widget, individually changeable)

A widget instance (a Dashboard tile, a sidebar widget, a top-bar chip) carries an optional style:

```ts
type WidgetStyle = {
  preset: string;                          // registry id; only "glass" ships now
  mode: "auto" | "light" | "dark";         // auto = follows the browser/system scheme (and Mini's scheme setting)
  tint?: "accent" | "agent" | "ok" | "warn" | "danger"; // optional hue pushed into the glass
  split?: boolean;                         // use the glass + solid split layout at sizes m, l and xl (default true)
};
```

- Absent style = `{preset: "glass", mode: "auto", split: true}`.
- `mode: "auto"` follows the scheme; `light` / `dark` pin that one widget. A per-widget `mode` never changes any other widget.
- A **preset** is data: `{id, name, tokens: {light: Record<string,string>, dark: Record<string,string>}}` over the `--wg-*` widget tokens (fill, rim, ink, ink-2, accent, solid-pane, radius). The registry lives in `@mini/types/widgets` (`WIDGET_PRESETS`) so a later user-made preset (custom widget themes) is a data entry, not new code. **Ship exactly one preset now: `glass`.** Do not build a preset editor yet; do leave the registry and the `preset` field so one can be added.
- A widget is drawn with `data-wpreset="glass" data-wmode="auto|light|dark"`; the CSS reads `--wg-*`, which each preset defines from the liquid tokens (so on `classic` material the glass preset falls back to opaque raised cards, never to broken styling).
- Stored per instance: Dashboard tile (`dashboard.v1` doc: tile gets `style?`), shell sidebar widget entry (`sidebar.widgets`: entry gets `style?`), top-bar chip (always `auto`). Unknown preset id renders as `glass`.

## 3. Widget catalog (iOS / macOS style)

- **Dashboard**: in edit mode a **Catalog** panel opens on the Dashboard's own sidebar edge: search, app filter chips, every widget of every installed app (and Library apps, with their static `preview`) as live-looking cards at each supported size, with a size switcher. **Drag a card onto the grid** to place it (drop shows the target cells, snaps, others reflow); click or Enter also adds (keyboard path), with a visible focus ring and an `aria-live` confirmation. Existing keyboard move/resize stays.
- **Per-widget theme control**: Control-click / right-click / the card's "..." in edit mode opens "Edit widget": size, theme mode (Auto, Light, Dark), tint, settings form (`input` schema).
- **Shell sidebar**: the sidebar's widget section gets an "Add widget" button on its heading (a row while it has no widget) that opens the same catalog (Widget Gallery page) and accepts a drop of a catalog card; at most six, reorder, remove (existing rule).
- Placements stay as D23 says (`topbar`, `sidebar`, `dashboard`); a widget cannot be dropped where it lists no placement (show a clear "not available here" drop state).

## 4. Widgets for every app

Every app that has something worth glancing at gets widgets, kept in step with the app (`widgets[]` in its manifest, a `preview`, the data action, `placements`, `privacy`, tests). Rules:
- Audit first: per app, the widget count, sizes, placements and whether a preview exists, then fill gaps. Decide deliberately for the apps that should have none and write the reason in the audit table (infrastructure with no glanceable state: `browser-chromium` engine, `voice-island`; `island` is the presenter of glance data, not a source).
- `vault`: `privacy: "secret"` (glance only), never item names. `capital`: `audience: "person"` rules unchanged.
- Widgets must look good in the single `glass` preset at every size they declare; data shapes use the existing `WidgetData` kinds (`metric`, `list`, `chart`, `table`, `markdown`, `progress` (draw as a ring when it is a single value), `timeline`, `empty`). If a new kind is truly needed (for example `calendar`), add it additively in `mini-contract`, `sdk/types`, `CONTRACT.md` and the redaction cases together.
- When a Mini app changes, its widget changes with it: add a line to `docs/dev/CONVENTIONS.md` (or the app-authoring doc) stating that an app change that alters what the app shows must update its widgets and previews in the same change.

## 5. Decisions log (append as you decide)

- (stream A) frame/transparency approach: **(a) transparent frame roots, everywhere the shell hosts a frame** (panes, the sidebar panel, runtime/pop-out windows; all three engines, Chromium/WebView2, WebKit and WebKitGTK, composite a transparent iframe when its colour scheme matches the host's). Under `data-material="liquid"` the shell paints `--lg-wallpaper` on `body`/`.shell`; each pane is a glass slab (`--lg-fill` + `--lg-filter` + `--lg-rim` + `--lg-shadow`) drawn by the shell, so its blur samples the real wallpaper; the frame host and the `<iframe>` are transparent and take the frame's `color-scheme` (light/dark), so no opaque canvas is painted. In the kit, `html` and `body` are transparent under liquid and the surface tokens (`--ground`, `--side`, `--raised`, `--field`, `--wash`, `--pill`) become thin glass layers, so an app that paints `background: var(--ground)` on its root (most do) lies on the pane's glass with no per-app change. Glass inside a frame (`.card`, sticky table headers, dialogs, sheets) blurs the frame's own content. **(b) is the opt-in fallback**, not the default: a liquid document with nothing behind it (`html[data-lg-backdrop]`, or any element with `.lg-wallpaper`) paints `--lg-wallpaper` itself. Why not (b) by default: an in-frame wallpaper never lines up with the shell's (different viewport) and shows a seam at every pane edge, and blurring a soft mesh looks like the mesh, so it buys nothing over (a). Apps whose root paints a literal colour (not a kit token) still cover the pane; the per-app pass fixes those. Text contrast is measured for app text on the re-mapped surfaces over the pane's glass over the wallpaper's worst stops (`tokens.test.ts`).
- (stream A) where `appearance.material` is read and pushed: core setting `appearance.material` (`liquid` | `classic`; the host defaults it to `liquid` in `GET /settings/core` and refuses other values on `PUT`). The shell reads it in `state/store.ts` (`materialPref`, hydrated at `init`, `initAuxiliary` and on `settings.changed` via `syncCoreSettings`; a choice made in this window wins for 5 s while its save lands), remembers it in `localStorage` `mini.material` for the first paint (`index.html` writes `data-material` before the bundle loads; `@mini/kit` `material.ts` holds the helpers), and writes `<html data-material>`. It reaches frames on the channel that already carries light/dark: `init.material` and the `theme` message, now `{type: "theme", theme, material?}` (CONTRACT § 5); the SDK's `applyTheme` writes `data-material` on the frame root, live, without a reload and without a `theme` event when only the material changed. Pop-out (runtime) windows are shell windows and run the same store, so they follow both the setting and `settings.changed`. Settings › Appearance › Material is two radio buttons, "Liquid Glass" and "Classic". Nothing in the shell writes `html[data-transparency="reduced"]` yet; the tokens honour it (and the system's Reduce transparency) when something does.
- Reading of "limited to one": one ships preset (`glass`) now; the registry and `preset` field exist for more.
- (stream C) `WidgetStyle` as built: `normalizeWidgetStyle` always returns `{preset, mode, split}` plus `tint` only when valid (so a stored style is never partial); a style equal to the default is not stored (`storableWidgetStyle`), which keeps old dashboards byte-identical. `WIDGET_PRESETS` entries are `{id, name, tokens: {light, dark}}` with `tokens` empty until the UI fills them; Rust mirrors only the preset ids (the tokens are CSS). The top-bar chip stores no style. One shared cases file, `sdk/js/contract/widget-style.cases.json`, run by Rust and TS.
- (stream C) Dashboard placement from the catalog: the Dashboard grid is order-based dense packing (`core/grid.ts` `pack`), there is no stored cell. `placeFromCatalog(doc, {app, widget, size, cell?, cols?})` therefore maps a dropped cell to an insertion index (`insertIndexForCell`: the index whose packing puts the tile on that cell, nearest otherwise, the others reflow after it); no cell appends. `cols` is the grid width the drop was measured in (default 4). It refuses at MAX_ITEMS (60) with `reason: "full"`.
- (stream C) Widget audit and the widgets added for each app: `docs/design/widget-audit.md`.
- (stream B, 2026-11-20) **Scope: the current theme, not Liquid Glass.** Liquid Glass is parked on `wip/liquid-glass-and-widgets`; on `feat/widgets` the `glass` preset is "glass-lite" built from the existing kit tokens. No `data-material`, no wallpaper, no token values changed.
- (stream B) **One visual system in the kit.** `ui/kit/src/widgets.tsx` + `widgets.css` own the card (`WidgetCard`: slab, pill header chip, split or single pane, corner tools) and every body (`WidgetBody` for one pane and the compact `s` form, `WidgetSummary` for the glass pane, `WidgetDetail` for the solid pane, `Ring`, `RedactedBody`, `GlanceBody`, `HiddenBody`, `WidgetStateLine`, `WidgetSkeleton`). The kit takes structural types (`WgData`, `WgStyle`, `WgPreset`) and never imports `@mini/types`; callers pass `widgetPreset(style.preset)`. The shell (`frame/WidgetView.tsx`, sidebar, Widget Gallery) and the Dashboard (`ui/render.tsx`, `Grid.tsx`, `Redacted.tsx`, `Catalog.tsx`) draw through it; their own drawing was deleted. The Dashboard plugs its richer interactive chart and its Markdown reader in as `slots`; the built-ins (greeting, Needs you, Today…) keep their own bodies inside the kit card.
- (stream B) **Preset values and pinning.** `WIDGET_PRESETS.glass.tokens` hold `--wg-*` values for light and dark, mostly `var(--mat-thin)`, `var(--raised)`, `var(--ink*)`, `var(--hair*)`, `var(--highlight)`, plus literals for the shadow, the orange accent (`#e4501c` light, `#ff6a33` dark) and the near-black solid pane in dark. A card gets them inline as `--wgl-*` / `--wgd-*`; `widgets.css` maps them to `--wg-*` (auto: `.dark` ancestor picks dark; `data-wmode="light|dark"` picks its own). A pinned card also takes the kit's `mini` (light) or `dark` class, which re-scopes every base token for that card, so the `var(--…)` values and the kit controls inside it follow the pin. Unknown preset ids render as `glass` (`widgetPreset`). A new preset is a data entry over the fixed token list `WG_TOKENS` (a Dashboard test checks the glass preset defines all of them for both schemes).
- (stream B) **Split rule.** `splitFor`: sizes m/l/xl, `style.split !== false`, and data with detail (list/timeline with items, table with rows, chart with 2+ points, progress, markdown with 2+ lines). Metric, empty, redacted, glance and built-ins stay one pane. A list's glass pane shows the count, its label, the date (day in the accent) and the next timed item; its solid pane shows the rows (two at m when rows have a second line, else three; six at l/xl). Progress is always a ring.
- (stream B) **Fallbacks.** The fills are the kit materials, so reduced transparency (`html[data-transparency="reduced"]`, the media query, more contrast) and engines without `backdrop-filter` already turn them opaque; `widgets.css` also forces `--wg-fill-solid` and no blur in those cases, and a plain bordered card under forced colours.
- (stream B) **Dashboard canvas.** No backdrop layer: `styles.css` paints `--dash-canvas`, three faint radial tints (accent, agent, ok) over `--ground`, so translucent tiles read as glass. Row height is now 150 px (was 120) so a medium card's two panes fit.
- (stream B) **Catalog.** In edit mode a 300 px panel on the Dashboard's left edge (next to Mini's sidebar), open by default, toggled by "Add widget". Entries: the built-ins, every installed widget whatever its placements, and the Library's (from the shell, below), each drawn from its static `preview` (`parseDecl` now keeps it, normalized, at most 8 KB; nothing is read to draw the catalog) at the size chosen on the card, the initial size being the default but never wider than large. A widget with no Dashboard placement shows "Not available on the Dashboard"; a Library widget shows "Not installed" and "Get app". The old live-preview dialog stays as "Preview with your data" (it is also where pinned actions are added).
- (stream B) **Drag and drop.** `GridCtl.beginExternal`: a copy of the card follows the pointer (pointer capture on the card), the drop cell is the one under the card's centre (`cellAtPoint`), `insertIndexForCell` gives the order index, a phantom item in the packing shows the drop slot and reflows the others; drop calls `store.place` → `placeFromCatalog` with `ctl.columns`. Esc cancels the drag only (a capture listener stops it before the page's Esc-leaves-edit-mode). A widget that is not available here shows a "Not available here" ghost, no slot, and the drop is ignored. Tile dragging is untouched. Keyboard: Add, or Enter on a focused card, places at the first free spot; `store.say` writes the `aria-live` line ("… added to your dashboard, position 3 of 9").
- (stream B) **Sidebar from the Dashboard.** The Dashboard (an app) cannot read the Library's catalogue nor write the sidebar list, so two additive bridge messages (CONTRACT § 5, `BridgeMessage`): shell → Dashboard `widgets.library {widgets}` (sent with the suggestions, cached a minute) and Dashboard → shell `widget.place {target: "sidebar"|"gallery", …}` (the shell honours it from the Dashboard only and applies the gallery's rules, at most six). During a catalog drag the panel's top edge becomes the "Drop here to add it to Mini's sidebar" zone (or "Not available in the sidebar").
- (stream B) **Edit widget.** Right click (Control-click), the "…" in a tile's edit toolbar, or Enter / the context-menu key on a focused tile in edit mode: size (declared sizes only), theme Auto / Light / Dark, tint (none, orange, coral, green, amber, red), "Summary beside detail" (split), the settings form (`input` schema) with Save, "Rename…" / "Edit links…" (the old dialog), "Reset look". Every change saves at once through `setTileStyle` / `setSize` / `setInput`.
- (stream B) **Shell.** The sidebar block always ends with an "Add widget" row (it opens the Widget Gallery; when full it reads "Widgets (6 of 6)"); each sidebar widget is themed like a card (`.wg-themed`, its `style`) and its menu has Theme: Auto / Light / Dark behind Look… (`styleInSidebar`). The Widget Gallery's cards draw the same `WidgetCard`, with its sizes in the card's ⋯ menu, are draggable (HTML drag and drop) onto the sidebar block, which shows "Drop to add it to the sidebar", "Not available in the sidebar" or the six-widget limit; the page lists the sidebar's widgets ("In your sidebar, n of 6"), each with a menu that has its theme and Remove. The top-bar chip stays `auto` and unchanged.
