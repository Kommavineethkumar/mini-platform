# Mini main theme: live review (phase "live")

Checkout read: `/Users/vineeth-14679-t/Documents/Vinny/projects/mini-platform-channels` (HEAD `516300865`, branch `main`; its working tree already had unrelated uncommitted edits under `crates/mini-host/src/channels/`, which I did not touch).
Screenshots: `/private/tmp/claude-502/-Users-vineeth-14679-t-Documents-Vinny-projects-mini-platform/f432747a-c18d-40bd-beee-6e782545a689/scratchpad/out/mini-shots/` (11 PNGs, 1280x800 CSS px, listed at the end).

## 1. How to render the shell without the Rust host (reusable)

`ui/shell/package.json:6` has `"dev": "vite"`. `ui/shell/node_modules` and root `node_modules` exist, so nothing needed installing. Host-free pages live in `ui/shell/lab/*` (each says "Not part of the shipped bundle"); `tools/shots/lib.mjs:16-20` and `startVite` (lines 40-61) use the same approach.

Exact command used (run in the background, no install):

```
cd /Users/vineeth-14679-t/Documents/Vinny/projects/mini-platform-channels/ui/shell && NO_COLOR=1 node node_modules/vite/bin/vite.js --port 5183 --strictPort --host 127.0.0.1 --clearScreen false
```

Ready in about 0.9 s. Pages (base `http://127.0.0.1:5183`):

| URL | What it is |
| --- | --- |
| `/lab/frames/index.html?panes=2&mac=1` | The REAL `<Frame/>` (sidebar, top band, panes, palette, settings) with fixture data. Params (`lab/frames/main.tsx:6-8,56-77`): `pack=<id>` (omit = the default "Mini"/classic pack), `dark=1`, `panes=0..3`, `working=1` (agent activity island), `resume=1`, `mac=1` (macOS traffic-light room), `material=liquid`. Press Cmd+K for the palette; the gear (78,778) opens real Settings pages; Appearance is the 1st row of Settings nav. |
| `/lab/kit/index.html?theme=light\|dark` (also `&density=compact&look=liquid&contrast=more&accent=<name>&pack=<id>`) | Kit gallery: every `@mini/kit` component in all states, 28 `[data-shot]` sections (popover@16px, button@259, field@574, tabs@2448, dialog@2865, badges@4044, ... widgets@8742, parts@10296+; page is 13526 px tall). |
| `/lab/motion/index.html?theme=light\|dark&motion=full\|reduced\|off` | Buttons: Open dialog, Open sheet, Open menu, Add toast, Open menu upwards, plus a toggle, a count-pop, segmented and tabs. Use `preview_evaluate` to click by text. |
| `/lab/band/`, `/lab/widgets/?dark=1`, `/lab/themes/` | Browser band, widget surfaces, one theme-frame preview (not shot here). |

Caveats (verified): there is no host, so every `/api/v1/*` call returns 500 (console shows repeated "Failed to load resource ... 500"). Consequences: pane bodies show "Browser could not start / Internal Server Error", app icons render as a generic cube glyph, Settings > General shows a "Mini cannot read its background settings" error card further down, and "Glass on this machine" says "Tinted solid" (real macOS vibrancy is not reproducible in a browser; the desktop sidebar/top band are translucent there, `--vibrant-floor: 88%`, `tokens.css:48`). The real app contents (terminal, agent, etc.) were NOT seen. The full production page `ui/shell/index.html` needs a host (`MINI_HOST`, default `http://127.0.0.1:7410`, `vite.config.ts:11`; `tools/dev-host/server.mjs` is a stand-in host but I did not run it). Playwright capture alternative: `node tools/shots/capture.mjs --out DIR --matrix quick`.

The server was stopped (port 5183 verified closed) and my tab closed. No file inside any git repo was created/modified by me.

## 2. What the main theme actually is (measured)

- Default pack = "Mini" (classic frame), Settings > Appearance > Theme pack dropdown (screenshot 11). Look: Classic (Liquid Glass disabled in browser). Default font: "SF Pro (Default)" i.e. the system stack: computed `font-family: -apple-system, "system-ui", "Segoe UI", system-ui, sans-serif` (`tokens.css:211`).
- Google Sans is bundled (`tokens.css:11-19`) but is only an opt-in choice (Appearance > Font); `tokens.css:241-243` comment still talks about tracking being tuned for Google Sans.
- Type scale (`tokens.css:224-239`): 10.5 / 11 / 12 / 13 / 14 / 15 / 16 / 20 px; body 13px, line-height 1.45, tracking -0.004em body, -0.011em title, -0.022em head. Weights 400/500/600/700 documented as the only steps.
- Radius scale (`tokens.css:243-248`): 2 4 6 8 10 12 14 16, pill, round.
- Colours light (`tokens.css:23-36`): desk #e9e9ea, side #f2f2f3, ground #fafafb, raised #ffffff, ink #111216, hair rgba(0,0,0,.10), accent = system accent (fallback #007aff). Dark (`tokens.css:88-96`): desk #050505, side #111112, ground #0c0c0e, raised #18181b, ink #f5f5f7, hair rgba(255,255,255,.095), accent #0a84ff.
- Shadows: light `--pop-shadow: 0 0 0 .5px rgba(0,0,0,.15), 0 2px 6px rgba(0,0,0,.05), 0 22px 56px -16px rgba(0,0,0,.26)`; dark adds a 1px white .11 ring + 1.5px black .55 ring + inset top highlight + `0 22px 56px -16px rgba(0,0,0,.8)` (`tokens.css:34-35,97-98`). Cards: light `0 0 0 .5px rgba(0,0,0,.16), 0 1px 2px rgba(0,0,0,.06)`; dark `0 0 0 1px rgba(255,255,255,.09), inset 0 1px 0 rgba(255,255,255,.045)`.
- Motion tokens (measured from `:root`): `--dur-fast 70ms`, `--dur-base 100ms`, `--dur-layout 140ms`, `--dur-enter 170ms`, `--dur-exit 100ms`, `--dur-slow 240ms`; `--ease cubic-bezier(.2,.8,.2,1)`, `--ease-pop cubic-bezier(.3,1.2,.5,1)`, `--motion-pop .97`, `--motion-shift 6px`. Policy in `docs/design/design-system/motion.md` (Full / Reduced / Off; only transform and opacity animated).
- Sizes: hit 28px, icon button 26px, menu row 24px, field 30px, segmented 24px, sidebar 252px wide, top band 48px, pane head 37px (accessibility-tree boxes from the frame page). Page-measured: 9 distinct box-shadows on the Appearance page.
- Icon strokes measured on the Appearance page: mostly 1.4px, but also 1.45px, 1.7px and 2px strokes in the same view.

Motion was only checked in source and statically (the preview tool takes stills; I did not record animation). I cannot claim how the transitions feel.

## 3. Candid critique (senior product designer voice)

### What already looks right
1. **Layering and hairlines in dark are genuinely good.** Pop/menu/dialog use a 1px 11% white ring plus a black outer ring plus an inset top highlight and a long soft shadow (`tokens.css:97-98`); in screenshots 07/08 the dark menus and dialogs read as real objects, not boxes with a border. Light uses half-pixel rings (`.5px rgba(0,0,0,.15)`), the right Retina-native choice (screenshot 05 menu at top).
2. **The control system is tight and consistent.** Buttons (primary/default/ghost/danger) share 28px height, 7px radius, same weight; danger is a tinted wash, not a loud red slab (screenshot 05/07). Field focus/error states are crisp, error ring is clear in both schemes. The kit gallery documents every state, a sign of a real system.
3. **Restrained colour.** Accent blue appears only on primary buttons/selection; agent colour (orange) is confined to agent affordances (the "Tidy" chip, the working island, screenshot 04). Semantic washes (danger/ok/warn) are ~10% tints.
4. **Density feels native.** 13px body, 24-28px controls, 252px sidebar, 48px top band, `⌘K` pill, tab-order and traffic-light room: it reads as a macOS app rather than a web page (screenshots 01, 10).
5. **Settings is well structured**: grouped nav, one card per group, label + helper text on left, control right, consistent 63px row rhythm (screenshot 10/11; row boxes at 63px pitch in the tree).
6. **Motion policy is principled** (`motion.md` §1-2): only transform/opacity, nothing moves unprompted, three levels, durations of 70-240ms.

### What looks unrefined next to high-craft references
Every item cites what I measured or saw; "reference" here is my own sense of marked.dev-level craft, not something I measured on marked.dev in this phase.

1. **Surface layering is too flat in dark (the shell, not the kit).** Sidebar `--side #111112` vs stage `--ground #0c0c0e` is a 5-level luminance step (screenshot 04): the sidebar/stage/pane-head planes nearly merge, and the only separator is a 1px hairline (the pane split at x=766 is a bright full-height line). Light is similar: `#f2f2f3` sidebar vs `#fafafb` ground (~8 levels). High-craft shells usually get hierarchy from 3 distinct tones plus one raised surface; here nothing in the main frame is "raised" at all (no card/pane elevation; `main` has `box-shadow: none`, only a 16px top-left corner radius). The kit has `--raised`/`--raised2` tiers that the frame barely uses.
2. **Sidebar is busy and visually unranked** (screenshots 01/10). Five stacked bands before content: workspace row, search pill, app title row with three icon buttons, a Day/Stacks/Tabs segmented control, an "open panes" chip row, then a 4x2 grid of large 55x40 outlined app tiles, then "All apps", then a red now-line, then thread cards. Every band has the same visual weight (boxes with hairlines and a fill). Reference-grade sidebars use one quiet list and reserve boxes for the single active item. The tile grid (generic cube glyphs here because icons 500, but the tile chrome itself is heavy: ~1px dark outline plus fill) dominates.
3. **Radii are not on the documented scale, and are mixed in one region.** `tokens.css:243` says every radius comes from 2/4/6/8/10/12/14/16, but measured computed radii on the Settings page include **7px** (`.btn` `tokens.css:362`; sidebar rows `.sb-r`; settings nav `.row` `styles.css:419`; account button) and **9px** (`.search-pill` `sidebar.css:91`, `.sb-inbox-open`, rail app buttons `sidebar.css:285,359`, `.ns-orb` `tokens.css:1065`), alongside 6, 8, 10 and 999. Visible result: search pill (9) sits above sidebar rows (7) above the 8px card, which sits inside a 16px stage corner. Concentric-radius logic is absent; 7 and 9 are perceptually "almost but not quite" the same as 6/8/10.
4. **Type hierarchy is flat and uses off-scale values.** The page histogram has 12px/400 (48 nodes) and 12px/500 (48) doing most work, 11px/600 (21) for labels; titles are 14px/650 (`.set-title`, `styles.css:426`) and 20px/650 for page heads. Off-scale values measured: weights **450** (sidebar row labels, `sidebar.css:128`) and **650** (headings, `tokens.css:292`, `styles.css:426`) versus the documented 4 steps 400/500/600/700; sizes **12.5px** (All apps, Add widget, helper text) and an **8px** avatar letter versus the documented 10.5/11/12/13/14/15/16/20. On macOS system font these half-steps are invisible rather than expressive; they add inconsistency without adding hierarchy. Section titles in settings cards ("Look", "Accessibility", 13px/600) and row labels ("Start page", 13px/500-600) are nearly identical, so group and item don't separate (screenshots 10/11).
5. **Tracking applied to the system font.** `--track-title -0.011em` and `--track-head -0.022em` are commented as tuned for Google Sans being "set wider" (`tokens.css:241`), but the default is SF Pro, which already has optical tracking by size. Applying -0.022em to the 20px SF Pro heading may over-tighten it ("Appearance" in screenshot 11 looks tight). This is a hypothesis from the source comment and the visuals; I did not A/B it.
6. **Icon weight and style are inconsistent.** Stroke widths measured on one screen: 1.4, 1.45, 1.7 and 2px, at sizes from 5.9px to 28px; the generic cube placeholder in the app tiles is a heavy outlined glyph (stroke ~2px at 28px) next to hairline 1.4px nav icons (screenshot 01). Because icon fetches 500 in the lab, tile glyphs are a fallback, so judge the stroke mix cautiously: the 1.4 vs 1.7 vs 2 mix in the real icon set is a fact, the tile look is lab-dependent.
7. **Shadow quality is good on floating surfaces, thin elsewhere.** Palette, menus, dialogs, sheets have a proper 3-layer recipe, but resting cards and the stage have no shadow/ring (light cards are `.5px` ring only, `tokens.css:33`), and the pane head/stage division relies on a hairline. In light, the kit sheet and dialog shadows are soft and large (`0 22px 56px -16px .26`), a touch heavy against the 320px sheet (screenshot 09), and on a grey scrim they read slightly muddy.
8. **The scrim is nearly absent for the palette.** `native.css:76` mixes `--scrim-dark` to 70% (about rgba(20,20,22,.17) in light). Screenshot 02: the Cmd+K palette floats over a barely dimmed UI, so the sidebar text stays high-contrast and competes with the palette. Dialogs in the gallery use the full `--scrim-dark` (.24 light, .5 dark), so palette and dialog differ in depth treatment. The native build probably relies on vibrancy; in a browser this looks weak.
9. **Palette internals are cramped and mixed in typeface.** Result rows are 2-line (name + monospace bundle id `dev.mini.browser`) at 24-ish px pitch with ~12px mono secondary; the preview pane on the right shows the same id twice ("Browser / dev.mini.browser" then again "dev.mini.browser") and a footer warning "Results may be incomplete / Retry" (a lab artefact because the API is 500). The mono (`Google Sans Code`) secondary text next to SF Pro looks like a different product; the selected row is a saturated accent blue fill with white text, the loudest element in the app, while everywhere else selection is a quiet grey wash (`--sel`). Inconsistent selection language between palette (accent fill) and sidebar/settings (soft tint).
10. **Menu text truncation in the top-bar Controls menu.** "Hide private details w..." and "Do Not Disturb... Hold back alert..." are clipped in a 248px menu with a long inline description (screenshot 03; accessibility tree shows full text "Hide private details while you share your screen"). Inline helper text in a menu row is a craft smell: put it in a second line or drop it.
11. **State feedback in nav is confusing.** In the SubNav gallery (screenshots 06/08) the selected "Appearance" row has a blue-on-blue tinted background with a small saturated blue pill containing a barely legible "3" (light: the number is almost invisible against the pill). Active nav in Settings (screenshot 10/11) uses a pale blue tint with blue icon+label; but the sidebar's active tab ("Pull request 18") uses a grey fill with a small blue badge. Two selection idioms side by side.
12. **Dark primary button disabled state is lower contrast than it should be** (screenshot 07: "Disabled" primary is a dark navy block with dim text) and danger buttons in dark are a muddy maroon wash. Cosmetic but visible in the gallery.
13. **Top band is dense.** Right cluster: bookmark, more, inbox, four layout icons, edit layout, controls, agent panel = 10+ 26px icon buttons with identical weight (screenshots 01/04). A high-craft top bar prioritises 2-3 and groups the rest; here the layout switcher (1/2/3 panes + arrange) plus edit layout are always on. The activity island ("Mini") is the best part (a clear pill, working state with orange dot, screenshot 04) but it is visually detached from the address bar group, which is left-aligned.
14. **Typography of mono labels in the gallery** ("menu items (static)", etc.) is lab-only; not a product issue.

### Native feel vs web feel
Positive: 13px system type, native radii, traffic-light inset, ⌘ glyphs, 26px toolbar buttons. Negative: the browser preview cannot show vibrancy, so some flatness is partly an artefact; confirm in the desktop app before acting on items 1 and 7.

## 4. Things I could not verify
- Real pane content (terminal, agent, browser, calendar...), the lock screen, onboarding, approval cards, widgets gallery, toasts in the real frame, popovers over real content: not rendered (host-bound or not visited). `lab/widgets`, `lab/band`, `lab/themes` were not captured.
- Animation feel (only still frames and source tokens).
- Real macOS vibrancy/Liquid Glass.
- Whether marked.dev reference values match my "high-craft" yardstick: not measured in this phase.
- Hover/press states in the real frame (only the kit gallery's forced states were seen, which looked correct).

## 5. Screenshot index (all in `.../out/mini-shots/`)
1. `01-frame-light-2panes.png` main window, light: sidebar, top band, two panes (pane bodies show lab error cards)
2. `02-command-palette-light.png` Cmd+K palette over the frame
3. `03-controls-menu-light.png` top-bar Controls menu (popover)
4. `04-frame-dark-working.png` main window, dark, agent working (island + sidebar run card)
5. `05-kit-menus-buttons-fields-light.png` kit: menus, buttons, icon buttons, fields (light)
6. `06-kit-tabs-subnav-dialog-light.png` kit: tabs, segmented, SubNav, dialogs (light)
7. `07-kit-menus-buttons-fields-dark.png` same as 5, dark
8. `08-kit-tabs-subnav-dialog-dark.png` same as 6, dark
9. `09-sheet-and-toasts-light.png` motion lab: side sheet and stacked toasts (light)
10. `10-settings-general-light.png` Settings > General (light)
11. `11-settings-appearance-light.png` Settings > Appearance, shows theme pack list (Mini, Night, Shapes, Spine, Pearl, Dial, Pencil, Poster, Matte, Tint), motion and accessibility controls

Not captured: dark Settings, dark palette, dark toasts/sheet (only the dark kit gallery and dark frame).
