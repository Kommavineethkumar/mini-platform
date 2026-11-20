# Look: the quick appearance and layout panel

A press of **⌘⇧L** (Ctrl+Shift+L on Windows and Linux) anywhere in Mini opens a small glass panel under the right side of the top band. It has live controls for how the whole of Mini looks and is arranged. It works like a menu-bar popover (Hoy, BetterStage, One Switch): several real controls in one compact place, not a single toggle. Each change applies at once. There is no Apply button.

## Entry points

| Where | How |
| --- | --- |
| Keyboard, shell focused | `Mod+Shift+L` in `frame/Frame.tsx` (main window) and `frame/PopWindow.tsx` (runtime windows) |
| Keyboard, an app frame focused | Every SDK app forwards `Mod+Shift+L` as `layoutEdit.key` (see "Keys from app frames" below). This is what makes it work on Windows and Linux; on macOS the menu already does. |
| Native menu | View › Appearance & Layout… (⇧⌘L, mini-desktop `MenuAction::QuickStyle`) runs shell command `quickStyle.toggle`. This also works while a native page has the keyboard. |
| Palette | "Appearance & layout…" (`quickStyle.toggle`, keywords look, theme, accent, dark, density, layout, customize…) |
| Shortcuts sheet | Layout › Appearance & layout |

The shortcut toggles the panel. It does nothing while the layout editor is on or Mini is locked, and the panel closes by itself when either one starts (`state/quickStyle.ts`).

## The panel (`frame/QuickStyle.tsx`, `frame/quickStyle.css`)

- `role="dialog"`, labelled "Appearance and layout", about 352 px wide. It is drawn in the kit's overlay root, at z-index 66: above frames, native-page pictures and the palette, and below menus and toasts. Under 720 px it becomes a bottom sheet.
- The panel is loaded on first open (`Overlays.tsx` `QuickStyleMount`, with a prefetch about 4 s after start). Its own JS and CSS chunk keeps it out of boot.
- While open it holds `occlude("quick-style")` and stays invisible until the native pages have become pictures (`useOverlayReady`).
- Closing:
  - The kit's pop-up manager closes it on Escape, a press outside, focus leaving, the window blurring, the page hiding, or a native click. The shortcut closes it too.
  - It stays open on navigation and resize, because applying an arrangement changes the route.
- Focus moves to the selected theme tile, Tab stays inside the panel, and focus returns to what had it before.
- Reduced motion drops the entrance animation and the switch transitions. Text follows `--text-scale`. Targets use the kit's density tokens.

Sections:

1. **Looks**: one-click bundles of theme, accent, density, text size, motion and sidebar tint. A Look never changes the layout, and never Increase contrast or Reduce transparency: those are access needs, not a style, so applying any Look (Presentation included) keeps them as they are, and a saved Look does not record them.
   - Built-ins: Default, Focus (compact, graphite), Presentation (light, larger text, reduced motion) and Night (dark, orange).
   - "Save current as Look…" asks for a name. Saving a name that already exists updates that Look.
   - Your own Looks can be deleted. You can keep up to 8.
   - The Look that matches the screen is marked.
2. **Theme**: Light, Dark and System tiles, each with a wireframe of the shell drawn in that theme.
   - **Auto** (`frame/AutoLook.tsx`) follows Theme: rules that switch the Look by time, display or window width. See "Auto rules" below.
3. **Accent**: swatches for System, Blue, Violet, Pink, Red, Orange, Green and Graphite.
4. **Size and motion**: Density (Comfortable or Compact), Text size (four "A"s) and Motion (System, Full or Reduced). Below them is a strip of switches: Reduce motion, Reduce transparency and Increase contrast.
   - **This app** (`frame/ThisAppLook.tsx`) shows between Size and motion and Sidebar, only while an installed app's view has the focus (not a shell page). See "Per-app looks" below.
5. **Sidebar**: layout (Browser, Day or Stacks, plus the current layout if it is another one), Expanded or Collapsed, tint swatches, and a transparency slider. The slider appears only where Settings shows it (macOS vibrancy).
6. **Layout**: the arrangement presets (`LayoutGlyph`; presets wider than `maxPanes` are disabled), Swap panes, and saved layouts with one-click apply. This section shows only in the full workspace.
7. **Footer**:
   - Edit layout… (⌘⇧E) closes the panel, then starts the editor. It is not shown in runtime windows.
   - Revert layout to original appears only when My layout is on and has edits.
   - Reset appearance applies the Default Look and puts Increase contrast and Reduce transparency back to System.
   - All settings… opens Settings › Appearance.

## Settings

All of these settings are core settings with flat keys. The host stores them as given, and the shell validates them on read. An invalid value reads as "not set", and the device keeps its own choice. Each one also has a `localStorage` copy, which `index.html` applies before the first paint so there is no flash. Changes reach other windows through `settings.changed` and through the `storage` event between same-profile windows. A choice made in this window is not undone by an older copy for 5 s, the same rule `general.motion` uses.

| Key | Values | Applied as |
| --- | --- | --- |
| `appearance.accent` | `system` `blue` `violet` `pink` `red` `orange` `green` `graphite` | `html[data-accent]` → `--sys-accent` and `--focus-ring`, one colour per theme (styles.css). White text stays at 4.5:1 or more on the accent, and the accent stays at 3:1 or more on --ground, --side and --raised (`state/appearance.test.ts`). |
| `appearance.density` | `comfortable` `compact` | `html[data-density="compact"][data-pointer="fine"]` makes the kit's targets a step smaller, never below 24 px. A finger keeps the 40–48 px targets. |
| `appearance.transparency` | `system` `reduced` | the kit's own `html[data-transparency="reduced"]`: materials turn solid |
| `appearance.contrast` | `system` `more` | the kit's `html[data-contrast="more"]` (tokens.css): the same declarations as its `@media (prefers-contrast: more)` block, light and dark (stronger hairlines and card rings, darker or lighter secondary text, the full accent as the focus ring, 3 px focus outlines, inputs ringed), and materials turn solid. "System" leaves it to the media query. `tokens.test.ts` checks the two blocks stay equal and the text tokens keep 4.5:1. |
| `appearance.apps` | `{[appId]: {accent?, contrast?}}`, at most 64 apps | `state/appLooks.ts` (`parseAppLooks`): keys must be manifest ids (`[a-z0-9.-]`, 3–100, never `core`), only the valid fields of each entry are kept, an entry with none left is dropped, inherited names never read. Device copy `mini.appLooks`. Reaches app frames only, never the shell's chrome. |
| `appearance.looks` | array of `{id, name ≤ 40, theme, accent, density, textSize, motion, tint}`, at most 8 | `state/appearance.ts` (`looksFromSettings`). Invalid entries, duplicate ids and `builtin:*` ids are dropped. |
| `appearance.auto` | `{enabled, rules: [{id, name?, when, look}]}`, at most 8 | `state/autoLook.ts` (`autoFromSettings`); see "Auto rules" |

The panel and Settings › Appearance share the same signals (`state/appearance.ts`, `state/looks.ts`). Settings has the rows `accent`, `density`, `transparency` and `contrast`, and Settings search finds them. The existing settings are written the way Settings writes them: theme `setTheme`, motion `general.motion`, text size on the kit's device-local copy, and sidebar tint and transparency.

## Accent in apps

The accent also reaches app frames: the shell posts `accent {accent, onAccent?}` (CONTRACT § 5) with the chosen colour for the resolved theme, or `null` for System. It goes out right after `init` when an accent is chosen and on every change of the accent or the theme (`state/store.ts`, `accentFor` in `state/appearance.ts`). The SDK writes it as `--sys-accent`, `--accent`, `--focus-ring` and `--on-accent` on the app's root, accepting only `#rgb`, `#rrggbb` or `rgb(r, g, b)`. Native pages (websites in the Browser) never get it. Mixed versions: `state/accentBridge.test.ts` (shell with an old app and with the real SDK) and `sdk/js/test/accent.test.ts` (an SDK on a shell that never sends it). Increase contrast goes the same way as `contrast {contrast: "more" | null}` (CONTRACT § 5): `"more"` when it is on, `null` to follow the system, sent after `init` when on and on every change. The SDK sets or removes `data-contrast="more"` on the app's root, so the kit's `html[data-contrast="more"]` block applies there; anything but `"more"` or `null` is ignored. Mixed versions: `state/contrastBridge.test.ts` and `sdk/js/test/contrast.test.ts`. Both messages now go out per frame from `startAppLookBridge` (`state/appLooks.ts`, started by `state/store.ts`): each frame hears only what differs from what it last heard, and a new document starts from "nothing said".

## Per-app looks

One app can keep its own accent and Increase contrast (like Dynamic Menu Bar's per-app looks), stored in `appearance.apps` (Settings table above), with the same save, sync, grace and storage-event path as `appearance.looks`.

- **Effective value.** An app's frames show its override, else the global choice, field by field (`effectiveLook`). Its `accent` and `contrast` messages are re-sent when the global choice, the override or the theme changes. Mini's own chrome, every other app, and native pages (websites in the Browser) keep the global look. The Browser's own chrome is an app frame, so an override for the Browser changes only its tab strip and toolbar.
- **Contrast override values.** `"more"` turns it on for the app, and `"system"` turns Mini's switch off for the app (the system's own setting still applies through the kit's media query). Unset follows the global.
- **Theme is global.** A per-app theme was left out. A frame's theme also drives its `init`, the iframe's colour scheme and the pane chrome the shell draws around it, so one pane would show two themes. Density is left out too: it has no shell → app message.
- **Panel.** "This app" shows the app's icon and name, a swatch row (Use global, shown with a dashed ring in the global colour, then System and the seven colours), a Global / System / On contrast control, and "Reset this app" when it has an override.
- **Settings › Appearance › Per-app looks** (`pages/settings/AppLooks.tsx`, search row `app-looks`): one row per app with what it overrides and Reset, plus Reset all.
- **Removed apps.** An entry for an app that is not installed does nothing, because no frame of it exists. Settings lists it as "Not installed here" (it may be installed in another workspace) so it can be reset. At the cap of 64, setting a new app first drops entries for apps that are not installed.
- Tests: `state/appLooks.test.ts` (validation, junk, cap, sync), `state/contrastBridge.test.ts` (send and re-send per app, real SDK), `frame/thisAppLook.ui.test.ts` (panel and Settings rows, search).

## Auto rules

Rules switch the Look by themselves (Sundown's schedule, Workflo's display rules). Model `state/autoLook.ts`, runtime `state/autoLookRuntime.ts`, UI `frame/AutoLook.tsx` (panel) and `frame/AutoLookSettings.tsx` (Settings).

- **Setting.** `appearance.auto` = `{enabled, rules: [{id, name?, when, look}]}`, at most 8 rules, with the same save, sync, grace and storage-event path as `appearance.looks` (`choose` and `onAppearanceSync` in `state/appearance.ts`; device copy `mini.autoLook`). Invalid rules and duplicate ids are dropped; anything that is not an object reads as off with no rules.
- **Conditions.** `{kind: "schedule", from: "HH:MM", to: "HH:MM", days?: 0–6}`: local wall-clock time, `from` inclusive and `to` exclusive. `to` before `from` crosses midnight, and `days` then names the day the span starts on (Friday 22:00–06:00 holds early Saturday). Equal times mean all day. `{kind: "display", match: "external" | "builtin" | "count>=2"}` and `{kind: "width", min?, max?}` (the main window's width in CSS px, both ends inclusive, at least one given).
- **Looks.** A built-in or saved Look id (the whole Look applies), or `{theme: "light" | "dark"}` for the theme alone. A rule whose Look was deleted is skipped.
- **Precedence.** List order: `evaluate(rules, ctx)` returns the first rule that holds. Settings has Move up and Move down; the panel shows the list in the same order.
- **Applying.** Only when the winner changes (its id or its Look) does anything apply, through `applyLook`, the path a click on a Look takes, so Settings, the panel and other windows follow, and nothing flickers while a condition stays true. When no rule wins any more, what was on screen before the first rule comes back, unless the person changed it meanwhile.
- **The person wins.** A change to anything the applied rule set (the theme, or any field of a Look) pauses Auto until the winner changes again. The panel and Settings show "Auto: <rule> · paused by your change" with Resume, which applies the rule again. Changes within 1 s of an apply count as the apply settling. The paused state is kept on the device (`mini.autoLook.state`), so a reload does not re-apply.
- **When it looks.** At start (after the core settings are read), on a timer at the next schedule boundary (`nextBoundary`: starts, ends and, for day-limited rules, midnights, built as local dates so a DST change moves with the clock; at most 6 h ahead), on a resize (debounced 250 ms), on a display change (`screen` `change`, a `resolution` media query), when the page becomes visible or focused again (sleep, clock or time zone changes), and on a one-minute backstop. Timers and listeners exist only while Auto is on and has rules.
- **Main window only.** Runtime windows, the palette and the menu bar window do not run it, so windows of different widths never fight over the shared theme.
- **Displays are best effort.** The shell had no display signal, and no Rust was added. The runtime reads `screen.isExtended` (Window Management API, Chromium engines). A page cannot tell built-in from external, so one display counts as built-in. WebKit (the macOS window today) does not report it, so display rules never match there, and the editor says so ("This window cannot see your displays").
- **Sunset.** Left out: it needs a location, and Mini has none to use.
- **Boot.** `state/autoLookBoot.ts` loads the runtime (its own chunk) only in the main window, once the core settings are read and Auto is on with a rule. The rule is weighed then, so a boundary crossed while Mini was closed can show the earlier theme for a moment at start.
- **Panel and Settings.** The panel's "Auto" section (after Theme) has the switch, the state line, the rules ("Dark · 19:00–07:00"), Add rule, and Edit and Delete inline (time pickers, day toggles, a Look select, an optional name). Adding the first rule turns Auto on. Settings › Appearance › Auto rules has the rows `auto-look` (switch and state) and `auto-rules` (the list with Move), found by search ("auto rules", "dark at night", "sundown", "schedule").
- Tests: `state/autoLook.test.ts` (validation, evaluate, boundaries, DST dates, sync), `state/autoLookRuntime.test.ts` (fake timers, debounce, pause and Resume, reload), `frame/AutoLook.ui.test.ts` (panel and Settings).

## Safety

- The panel is shell chrome. It is never a layout-editor region, it ignores layout overrides, and it cannot be open while the editor runs.
- The way back stays outside the panel. ⌘⇧E, the palette's "Revert layout to original" and Settings all still work.
- Locking closes the panel.

## Keys from app frames

The shell never sees keys typed inside an app's iframe, and Windows and Linux have no native accelerator for it, so the SDK runtime in each app forwards the key the same way it forwards ⌘⇧E (there is no separate "reserved keys" list: `LAYOUT_EDIT_KEYS` in `sdk/types/layoutEdit.ts` is the one list of keys a frame sends to the shell).

- `layoutEditKey` in `sdk/js/src/layoutEdit.ts` returns `Mod+Shift+L` in normal mode only (⌘⇧L on macOS, Ctrl+Shift+L elsewhere, by letter or physical key). It is swallowed with `preventDefault`, sent once per press (a held key is ignored) and skipped while composing or when something already handled the key. It behaves like ⌘⇧E in text fields: the shell owns it. Edit mode swallows every key itself and the panel cannot open then anyway.
- The shell's `layoutEdit.key` handler in `frame/layoutEdit/frameLink.ts` calls `toggleQuickStyleFromFrame()` for it. That runs in every window (pop-outs and runtime windows too), not only where the editor is wired.
- **No double toggle.** On macOS WebKit gives the page the keydown first, and the runtime's `preventDefault` stops the menu accelerator from firing for it; if the menu gets it first, the page never sees it. Either way a press toggles once. As a second guard, `toggleQuickStyleFromFrame` ignores a toggle that follows any other toggle within 250 ms. This is analysed from WebKit's key-equivalent behaviour and from the ⌘⇧E path, which has the same shape; it has not been observed on a Mac with the forwarding build.
- **The Browser.** Its own chrome (tab strip, address bar, toolbar) is an SDK frame, so it forwards the key like any app. Its shortcut handler no longer treats Mod+Shift+L as "focus address bar" (that is plain Mod+L). **Websites do not forward it.** A native page has no runtime in normal mode (the Browser boots one only for a layout edit session), forwarding would mean running a key listener in every page, and a page can forge any key. The page build of the runtime (`trustedOnly`) never sends it, `PAGE_KEYS` in `apps/browser/src/siteLayout.ts` and the shell's `parsePageMessage` still drop it. So on Windows and Linux, while a website has the keyboard, Ctrl+Shift+L is the website's. Use the palette ("Appearance & layout…") or move the keyboard to Mini's own chrome first. On macOS the menu accelerator still works over a website.

## Follow-ups

- **Per-app theme and density.** See "Per-app looks": theme needs per-frame `theme` and `init` plus pane chrome that follows the app, and density needs a shell → app message.
- **Auto rules: a native display signal.** A small additive message from mini-desktop (display count and whether the window is on the built-in one) would make display rules work in WebKit and tell built-in from external.
- **Auto rules: sunset.** A sunset or sunrise condition, once Mini has a location it may use.
