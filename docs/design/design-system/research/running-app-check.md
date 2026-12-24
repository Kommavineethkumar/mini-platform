# Running-app check: design-system/integration

Date: 2026-12-08. Branch `design-system/integration` (HEAD 0bab05b0 at the start). Shots are in `running-app-shots/` (1.9 MB).

## How it was run

The native app was built and launched with an isolated profile. **The Mac was on the lock screen for the whole session**, so the native window never drew: macOS reported a 144×145 "Mini" window at x=-267, and `screencapture` of the whole screen showed only the lock screen. Every check below that needs pixels therefore comes from the **web fallback**: headless Chrome (Playwright, `tools/chrome-path.mjs`) loaded the same isolated host at `http://127.0.0.1:7410`. It ran in two modes:

- **macOS desktop emulated.** An init script sets the same `window.__MINI__` the desktop injects (`crates/mini-desktop/src/scripts.rs:153`: real shell token, `platform: "macos"`, `desktop: true`). It also adds `html.mini-desktop.mini-macos` and stubs `window.ipc.postMessage` to record what the shell sends. The shell then renders exactly as in the desktop: `.shell.traffic` and `[data-traffic]` are on, and drag presses post `{"type":"window","op":"startDrag"}`.
- **Traffic lights drawn on top** where `macos.rs:575-577 place_traffic_lights` puts them: x0 16, spacing 20, 14 px buttons centred at y 25, so the rect is 16..70 × 18..32. Overlap was measured on the DOM (visible text, controls and icons meeting that rect) and checked by eye on the screenshots.

Commands (repo root):

```sh
pnpm install --frozen-lockfile && pnpm build && PATH="$HOME/.cargo/bin:$PATH" cargo build -p mini   # BUILD_OK, ~1 min incremental
S=<scratch>; mkdir -p $S/home $S/portal
target/debug/mini portal --data $S/portal --listen 127.0.0.1:7520 --seed-demo &         # isolated demo portal
MINI_HOME=$S/home MINI_KEYSTORE=keyfile MINI_WEBVIEW_CONSOLE=1 target/debug/mini --dev --profile $S/home &
# shell token: $S/home/runtime.json .shellToken ; host http://127.0.0.1:<port in runtime.json>
```

Lab pages were served by `tools/shots/lib.mjs startVite()`. The Playwright scripts live in the scratch dir. They are not committed.

**What the fallback cannot prove:** that macOS really draws the lights at that spot, a real window move, native full screen, and anything inside a native browser page view.

## Verdicts

| # | Item | Verdict |
|---|------|---------|
| 1a | Nine frames, content under the traffic lights (1280 px wide) | **works** for all nine (emulated) |
| 1b | Tint with its side panel hidden | **broken** |
| 1c | Leaf / Wall, narrow top-left column | Leaf **broken** at 640 px; Wall works |
| 1d | Full screen keeps the button space reserved | **broken, inferred from code** |
| 2 | Window drag by chrome; chrome controls keep their clicks | **works** in all nine (emulated IPC); Ruler column has no drag spot |
| 3 | Token migration, main screens light/dark | mostly **works**; 3 visual defects |
| 4–5 | (text of these items was lost from my brief) | **could not check** |
| 6 | Approval card | card **works**; the three named buttons are **not in the card** |
| 7 | `lab/band` console problem | **found**: favicon 404 |
| 8 | Filter tabs / ⌘D bookmark / Find a binding / time range | see below |

### 1. Theme frames: traffic lights

Shot: `01-frame-corners-1280.png` (top-left 360×160 of every frame, lights drawn). Packs used: night=lamp, tint=tint, shapes=wall, poster=poster, matte=sheet, spine=ruler, pencil=leaf, pearl=island, dial=dial. At 1280×820 no visible text, control or icon meets the lights in any frame. Ruler's `button.ruler-cover` spans its whole 56 px column, under the lights, but it is a transparent hit area.

**1b. Tint, side panel hidden: broken.** `03-tint-hidden.png`, `02-frame-corners-narrow.png` (tint-w640). With the panel hidden, and the same in Tint's narrow mode at 640 px, the "Restored N panes: …" strip starts at x 22, y 8. Its text runs straight under all three lights. Only `.tint-strip` gets the traffic padding (`ui/shell/src/frame/frames/tint/tint.css:170`). The resume strip is `left: 0` in every frame (`ui/shell/src/styles.css:548`), and in hidden mode the stage moves to 8 px (`tint.css:45`), so nothing keeps that strip clear. It shows on every launch that restores panes, until dismissed.

**1c. Leaf at 640 px: broken.** `02-frame-corners-narrow.png` (leaf-w640). The narrow drawer is about 42 px wide, so its red rule at x≈42 runs through the yellow (minimize) button. The content below starts under the band, so no text is covered. It is the line-through-button look reported last night. Wall at 640 and 900 px is clear: the rail icons start below the lights.

**1d. Full screen: inferred from code, not seen.** `place_traffic_lights` returns early in full screen (`crates/mini-desktop/src/macos.rs:658`). The shell gets no full-screen signal: no `fullscreen` handling in `ui/shell/src` other than the DOM Fullscreen API in FrameLayer/AppFrame. `.shell.traffic` and `[data-traffic]` depend only on `trafficLights()` = token && platform macos (`ui/shell/src/frame/frames/actions.tsx:109`). So in native full screen, where macOS hides the lights, the 80×40 room (`styles.css:9`) stays reserved. This matches the report.

### 2. Window drag

For each frame, every `[data-window-drag]` region was pressed on bare ground (3 points each), and up to 4 chrome controls per region were clicked. Results (emulated: the recorded IPC message stands in for the native move):

- All nine frames: bare chrome posts `startDrag` (lamp-strip, tint-side, wall, po-field, mt-strip, ruler's frame-band, leaf, island and dial's frame-band and pane heads).
- Controls (tabs, app tiles, Split, One pane, Search, New tab, Close) took their own click and **never** posted `startDrag`. The other messages they posted (`menu.app`, `occlude`) are their normal actions.
- **Ruler: the 56 px ruler column (`.ruler`, `data-window-drag`) has no bare spot.** `button.ruler-cover` covers it fully, so the window cannot be dragged from the ruler, nor from the 56 px under the lights. The band to its right (56..1280 × 0..40) drags. Likely file: `ui/shell/src/frame/frames/ruler/RulerFrame.tsx` (the cover button). Minor.
- Classic (not one of the nine) has no `[data-window-drag]` element. It drags through TopBand's own handler, which this test did not cover.

### 3. Main screens (classic, light and dark)

Shots: `04-screens-light.png`, `05-screens-dark.png` (Requests, Settings, Library, Activity), `06-library.png`, `07-requests.png`. No blank or unthemed screen, and no console errors. Dark mode has no white blocks. Defects:

1. **Library "All" chip count nearly invisible.** When pressed, the count `<span class="num muted">` keeps `--muted` (rgb 84,86,99) on the accent fill (rgb 0,117,255): about 1.9:1 contrast. `.kind-chip[aria-pressed]` sets `color: var(--on-accent)` (`ui/shell/src/styles.css:305`), but `.muted` on the span (`ui/shell/src/pages/library/index.tsx:132`) overrides it.
2. **Library header squeezes its subtitle to one word per line** in a half-width pane ("Apps / you / can / add / to / Mini"). Kit `PageHead` puts the title block and `right` in a row that doesn't wrap (`ui/kit/src/components.tsx:409`). Three buttons leave the title about 39 px.
3. **"core" shown as a pane name.** When a core page (Requests, Settings, …) is a restored pane, the resume strip reads "Restored 2 panes: core, Notes" (`ui/shell/src/state/store.ts:1279` falls back to `i.appId`). The sidebar's pane-map chip also reads "core" (`ui/shell/src/frame/sidebar/Thread.tsx:93`, `appName(c.appId)`).
4. Lesser: the Requests count badge reads "00" (`ui/shell/src/pages/requests/index.tsx:57`, deliberate `padStart(2,"0")`, it just looks odd). In a half-width pane the Activity table's Result column is cut off at the right edge. In a half-width pane the Settings section list shows only three rows (Appearance, General, Notifications) above the content (`12-privacy-time-range.png`). The rest is reachable only by scrolling that small box.
5. Not visual, found on the way: **the palette ranks an exact page name near the bottom.** Typing "Settings" puts the Settings page at #67 of 78 results, Requests #13/17, Library #26/29, Activity #24/30. Actions (`*.v1`) come first, so Enter runs an action.

### 4–5. Could not check

The text of these two items was lost from my brief, so they were not checked.

### 6. Approval card

Kit gallery (`ui/shell/lab/kit/main.tsx:423-425`), shots `08-approval-card-high.png` and `08-approval-card-low.png`. The card renders: source pill, risk, title, reason, and a What/Where/Cost/Undo 2×2 grid. Buttons: low and medium risk show Don't allow / Allow once / Allow for this task / Always for this folder; high risk shows Don't allow / Allow once. **"No, do this instead…" and "Always say no in this chat" are not part of the kit card.** The Agent adds them in `apps/agent/src/ui/AskCard.tsx:150-151`, during a live run only. That could not be triggered here: no model, no run. **"Review & allow" does not exist anywhere in the repo** (grep over `apps/` and `ui/`, inferred from code).

### 7. `lab/band` console problem

`09-lab-band.png`. On a fresh load Chrome logs `Failed to load resource: 404 (Not Found)` for **`/favicon.ico`**. `ui/shell/index.html:10` has `<link rel="icon" href="data:," />`, but `ui/shell/lab/band/index.html` has no icon link. A second load in the same browser does not repeat it (the miss is cached), hence one per run. The 401s from `/api/v1/*` in the same run appeared only because the vite proxy reached my running host. Without a host they become proxy errors instead.

### 8. Quick looks

- **Sidebar "Filter tabs": broken styling.** `10-filter-tabs.png`. It shows as a raw browser input: 2px inset grey border, square corners, white fill, 23 px tall, unlike every other field. `ui/shell/src/frame/sidebar/thread.css:101` sets only box-sizing, width and margin. It filters correctly. (In WKWebView the default look differs, but it is still unstyled.)
- **⌘D "Add bookmark" behind the native page view: could not check.** Browser pages are native webviews in the desktop, and the fallback has none. Dialog source: `apps/browser/src/ui/BookmarkDialog.tsx:28`.
- **Shortcuts sheet "Find a binding": works.** `11-shortcuts-and-settings-search.png`. Mod+/ opens it, typing filters, and nonsense shows "No binding matches. Try "pane" or "sidebar"."
- **Delete browsing data, time range: works, odd order.** `12-privacy-time-range.png`. Settings → Privacy and data. The Time range segmented control (Last hour / Last day / Last 7 days / All time, default All time) sits **below** the "Delete history" button it applies to (`ui/shell/src/pages/settings/Privacy.tsx:201`). Settings search for "Time range" finds it.

## Severity order (broken)

1. Tint hidden/narrow: resume strip text under the traffic lights (`styles.css:548`, `tint.css:45/170`). Seen, emulated.
2. Library "All" chip count invisible on accent (`library/index.tsx:132`, `styles.css:305`). Seen.
3. Full screen keeps the 80 px traffic room. Inferred from code (`macos.rs:658`, `actions.tsx:109`).
4. Filter tabs unstyled (`thread.css:101`). Seen.
5. Library header subtitle squeezed in narrow panes (`kit/src/components.tsx:409`). Seen.
6. "core" as a pane name in the resume strip and sidebar chip (`store.ts:1279`, `Thread.tsx:93`). Seen.
7. Leaf narrow: red rule through the minimize button. Seen, emulated.
8. Palette buries exact page names. Seen.
9. Ruler column can't drag the window (`RulerFrame.tsx` cover button). Emulated.
10. `lab/band` favicon 404 (`lab/band/index.html`). Seen.

## After fixes

Branch `design-system/app-check-fixes`. I drove the app the same way as above: an isolated `mini --dev` with `MINI_DEV_UI=1` serving a rebuilt `ui/shell/dist`, plus headless Chrome with `__MINI__` injected, and a throwaway data dir. Screenshots are in `running-app-shots/after-fixes/`.

| # | Defect | Before | After | How verified |
|---|---|---|---|---|
| 1 | Library selected-chip count | `before-1-chip-light.png`, `before-1-chip-dark.png` | `after-1-chip-light.png`, `after-1-chip-dark.png` | On screen. The pressed chip now uses the ink fill: white on `rgb(17,18,22)` in light, `rgb(17,18,22)` on `rgb(245,245,247)` in dark. Both are above 17:1 (it was 1.9:1). `kindChips.test.ts` covers this. |
| 2 | Sidebar Filter tabs box | `before-2-filter-tabs.png` | `after-2-filter-tabs.png` | On screen: the kit search field, with a pill radius and no inset border. `thread.ui.test.ts` covers this. |
| 3 | Header subtitle squeezed | `before-3-split-settings-library.png` | `after-3-split-settings-library.png`, `-activity`, `-widgets` | On screen in half-width panes, where the subtitle now sits on one line. `pageHead.test.tsx` covers this. |
| 4 | "core" as a pane name | `before-4-restored.png` | `after-4-restored.png` | On screen: "Restored 2 panes: Settings, Library", and the pane map says "Library". `threadModel.test.ts` and `storeBootstrap.test.ts` cover this. |
| 5 | Palette ranking | `before-5-palette-settings.png` | `after-5-palette-settings.png` | On screen: "Settings", "Requests", "Library" and "Activity" each rank first. `rank.test.ts` covers this. |
| 6 | Lab favicon 404 | `before-6-lab-band.png` | `after-6-lab-band.png` | On screen: none of the 5 lab pages logs a favicon 404. `labIcons.test.ts` covers this. |
| 7 | Privacy time range order | `../12-privacy-time-range.png` | `after-7-privacy.png` | On screen: the range control now sits above "Delete history" (range at 40px, button at 84px). `clearHistoryOrder.ui.test.ts` covers this. |

### A. Portal blocked version in the Library (`mini portal --seed-demo`)

1. **Fixed: the detail sheet showed the wrong version and no block notice once the installed version was blocked.** I installed third-party `com.acme.hello` 0.2.0 from the Portal, then blocked 0.2.0 as operator. The sheet said "Version 0.1.0 · Installed", and its versions list marked 0.1.0 as "latest". The block notice was missing because the catalog falls back to the older listed version, and `blockedHere` compared against that version, not the installed copy. The fix is in `ui/shell/src/pages/library/AppDetail.tsx:34-37`: the sheet now names the installed version and shows "Version 0.2.0 was blocked … Your copy keeps working". Before: `A-before-blocked-installed-detail.png`. After: `A-after-blocked-installed-detail.png`. After unblocking, the notice goes away: `A-after-unblocked-detail.png`. A new case in `pages/tests/library.blocked.ui.test.ts` fails without the fix.
2. **Not changed: blocking a seeded `dev.mini.*` package has no visible effect.** The seeded Portal only lists `dev.mini.*` packages. These are first-party mirrors of the bundled apps (`crates/mini-host/src/updates.rs:421-427`, `apps.rs:1124`). Blocking Recipes 1.3.2 or Canvas 0.2.0 removes the Portal copy from the catalog, and the Library goes on showing the built-in copy ("From Built into Mini"). Through the host API, Canvas 0.2.0 still installs from the bundled catalog (`source: "local"`). This looks like the documented first-party design, so I left it alone. That is inferred from the code, not confirmed with the owners.
3. The block was set through the operator endpoint the Portal app's block form calls (`POST /portal/v1/admin/packages/{id}/versions/{v}/block`). I did not click the form itself, because the Portal app is not installed in the isolated instance.

### B. Kit gallery lab page: the 11 new parts

I checked the parts in light, dark, compact, Liquid Glass light and Liquid Glass dark. On every page there were no console errors, no failed requests and no missing sections. Keyboard: 35 Tab stops through the parts sections in each mode, and every one has a visible ring (`B-focus-light.png`).

1. **Fixed (lab only): ApprovalCard was drawn about twice its real height, with large gaps.** In the light gallery the card measured 542px; its real height is 256px. The gallery's `.gal-stage.col` wraps, and a wrapping column measures the card (an inline-size container) at zero width, so its grid rows keep the narrow-width heights. The fix is `flex-wrap: nowrap` in `ui/shell/lab/kit/gallery.css:11-13`. Before: `B-before-cards-light.png`. After: `B-after-cards-light.png`, `B-after-cards-liquid-dark.png`. One shipped call site, `apps/agent/src/ui/AskCard.tsx:142`, would stretch the same way if its parent were a wrapping column flex. I did not check that on screen.
2. **BecauseLine "you" contrast, measured from screenshot pixels.** The lead word "Because" uses `--ink`, not the accent: 17.94:1 in light, 17.95:1 in dark, 18.72:1 in Liquid light, 17.21:1 in Liquid dark. Only the icon carries the accent, `rgb(0,117,255)`: 4.04:1 in light, 4.64:1 in dark, 4.21:1 and 4.45:1 in Liquid. All of these pass the 3:1 rule for non-text marks (`B-marks-dark.png`). An earlier CSS-only measurement gave 1.09:1 in Liquid dark. That was wrong: the Liquid surface is translucent, and the measurement fell back to white.
3. Compact density (`B-listrow-compact.png`): nothing wrong seen.

### Lab page consoles (rechecked after the fixes)

There are no favicon 404s on any lab page. `band` logs 5 errors and `frames` logs 13, all from before this work and none about the favicon. They are 401s from `/api/v1/*`, because the lab pages call the host without a token, and on `frames` also 404s from `/_grant/masset_*`. `kit`, `themes` and `widgets` log nothing.
