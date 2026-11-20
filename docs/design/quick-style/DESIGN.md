# Look: the quick appearance and layout panel

A press of **⌘⇧L** (Ctrl+Shift+L on Windows and Linux) anywhere in Mini opens a small glass panel under the right side of the top band. It has live controls for how the whole of Mini looks and is arranged. It works like a menu-bar popover (Hoy, BetterStage, One Switch): several real controls in one compact place, not a single toggle. Each change applies at once. There is no Apply button.

## Entry points

| Where | How |
| --- | --- |
| Keyboard, shell focused | `Mod+Shift+L` in `frame/Frame.tsx` (main window) and `frame/PopWindow.tsx` (runtime windows) |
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

1. **Looks**: one-click bundles of theme, accent, density, text size, motion and sidebar tint. A Look never changes the layout.
   - Built-ins: Default, Focus (compact, graphite), Presentation (light, larger text, reduced motion) and Night (dark, orange).
   - "Save current as Look…" asks for a name. Saving a name that already exists updates that Look.
   - Your own Looks can be deleted. You can keep up to 8.
   - The Look that matches the screen is marked.
2. **Theme**: Light, Dark and System tiles, each with a wireframe of the shell drawn in that theme.
3. **Accent**: swatches for System, Blue, Violet, Pink, Red, Orange, Green and Graphite.
4. **Size and motion**: Density (Comfortable or Compact), Text size (four "A"s) and Motion (System, Full or Reduced). Below them is a strip of switches: Reduce motion and Reduce transparency.
5. **Sidebar**: layout (Browser, Day or Stacks, plus the current layout if it is another one), Expanded or Collapsed, tint swatches, and a transparency slider. The slider appears only where Settings shows it (macOS vibrancy).
6. **Layout**: the arrangement presets (`LayoutGlyph`; presets wider than `maxPanes` are disabled), Swap panes, and saved layouts with one-click apply. This section shows only in the full workspace.
7. **Footer**:
   - Edit layout… (⌘⇧E) closes the panel, then starts the editor. It is not shown in runtime windows.
   - Revert layout to original appears only when My layout is on and has edits.
   - Reset appearance applies the Default Look.
   - All settings… opens Settings › Appearance.

## Settings

All of these settings are core settings with flat keys. The host stores them as given, and the shell validates them on read. An invalid value reads as "not set", and the device keeps its own choice. Each one also has a `localStorage` copy, which `index.html` applies before the first paint so there is no flash. Changes reach other windows through `settings.changed` and through the `storage` event between same-profile windows. A choice made in this window is not undone by an older copy for 5 s, the same rule `general.motion` uses.

| Key | Values | Applied as |
| --- | --- | --- |
| `appearance.accent` | `system` `blue` `violet` `pink` `red` `orange` `green` `graphite` | `html[data-accent]` → `--sys-accent` and `--focus-ring`, one colour per theme (styles.css). White text stays at 4.5:1 or more on the accent, and the accent stays at 3:1 or more on --ground, --side and --raised (`state/appearance.test.ts`). |
| `appearance.density` | `comfortable` `compact` | `html[data-density="compact"][data-pointer="fine"]` makes the kit's targets a step smaller, never below 24 px. A finger keeps the 40–48 px targets. |
| `appearance.transparency` | `system` `reduced` | the kit's own `html[data-transparency="reduced"]`: materials turn solid |
| `appearance.looks` | array of `{id, name ≤ 40, theme, accent, density, textSize, motion, tint}`, at most 8 | `state/appearance.ts` (`looksFromSettings`). Invalid entries, duplicate ids and `builtin:*` ids are dropped. |

The panel and Settings › Appearance share the same signals (`state/appearance.ts`, `state/looks.ts`). Settings has the rows `accent`, `density` and `transparency`, and Settings search finds them. The existing settings are written the way Settings writes them: theme `setTheme`, motion `general.motion`, text size on the kit's device-local copy, and sidebar tint and transparency.

## Safety

- The panel is shell chrome. It is never a layout-editor region, it ignores layout overrides, and it cannot be open while the editor runs.
- The way back stays outside the panel. ⌘⇧E, the palette's "Revert layout to original" and Settings all still work.
- Locking closes the panel.

## Follow-ups

- **Keys from app frames on Windows and Linux.** On macOS the native View menu already catches ⇧⌘L while an app or a native page has focus. Elsewhere, Ctrl+Shift+L pressed inside an app iframe does not reach the shell. Mirroring the ⌘⇧E path needs these changes:
  - Add `Mod+Shift+L` to `LAYOUT_EDIT_KEYS` (sdk/types).
  - Forward it in `sdk/js/src/layoutEdit.ts`.
  - Have the shell's `layoutEdit.key` handler call `toggleQuickStyle()`.
  - Relay it from the Browser app (`apps/browser/src/siteLayout.ts`). Pages themselves must still not be able to send it.
- **Increase contrast switch.** The kit only reads `prefers-contrast: more`, so the panel has no contrast switch. It needs an `html[data-contrast]` hook in the kit first.
- **Accent for apps.** Forward the accent to app frames, for example as an optional `accent` field on the `theme` message. That is a protocol change (CONTRACT § 5).
- **Schedules.** Switch between light and dark automatically on a schedule (Sundown).
- **Per-app Looks.** Apply a Look while a given app is focused (Dynamic Menu Bar).
- **Rules.** Switch the Look by display or by condition (Workflo).
