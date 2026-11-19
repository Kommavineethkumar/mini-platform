# Layout editor: customise the whole of Mini

Status: being built. Look and feel: `mocks.html` in this folder (Original, Scope, Ghost, Skeleton, Interactions, Save, Entry points). Shared model: `sdk/types/layoutEdit.ts` (tests: `sdk/js/test/layoutEdit.test.ts`).

## What it is

A person presses ⌘⇧E (Ctrl+Shift+E elsewhere), the top-bar layout button, or runs "Edit layout" from the palette. A scope bar asks what to edit, like the macOS screenshot tool:

| Scope | Editable |
|---|---|
| **Entire Mini** (default) | The sidebar, top band, every pane and the dock |
| **Pane** | One pane (hover highlights, click picks); the sidebar and top band can be picked too |
| **Area** | A dragged rectangle. Regions that **touch** it are editable (partly-inside ones get a dashed outline) |

Everything outside the scope is dimmed and inert. The scope resets to Entire Mini each time edit mode starts.

Two looks, switchable while editing (the layout never moves between them):

- **Skeleton**: a wireframe. Text becomes grey bars (bold = thicker), icons/images become grey blocks, no readable content.
- **Ghost**: the real app held still. Text at about 68 % opacity with a 0.3 px blur, a faint 1 px outline on every region, margin/padding bands on hover.

Edits: padding, margin, gap, border, radius, width/height (drag), bold, reorder siblings, hide/show. Selection shows px badges and guides. An inspector (floating or docked; the person's choice, remembered on this device) shows the selected region's numbers. Undo/redo, Reset region, Reset all, Cancel, Save.

**Save** keeps one personal layout ("My layout") and asks which workspaces it applies to (all, or a chosen few). **Original** is always one click away ("Revert to original" in the save dialog, the toolbar, the palette, Settings). Multiple named layouts come later.

## Regions

A region is a named block. Three kinds of id:

- `shell.<name>`: the shell's own chrome (`shell.sidebar`, `shell.topband`, `shell.pane-header`, …). The shell puts `data-mini-region` on them.
- `<name>` / `<group>/<name>`: an app's own blocks, named with `data-mini-region="composer"` (optional `data-mini-region-label="Message box"`). `data-mini-region="off"` makes a subtree uneditable.
- `auto:<selector>`: found from the DOM by the edit runtime (a structural selector such as `main>div:nth-of-type(2)>ul`). Works for any SDK app and, later, any website. Less stable than a named region, so first-party apps name their main blocks and let the rest fall back to `auto:`.

## Storage and applying

One core setting, `layoutEdit.v1` (`LayoutEditStore`: `enabled`, `workspaces`, `shell`, `apps[appId]`, `sites[origin]`), validated on every read by `parseStore`. Overrides are applied as one generated stylesheet (`overridesCss`), never as inline styles, so re-renders keep them. The shell applies `shell` overrides to itself and sends each app frame its own `apps[appId]` (`layoutEdit.apply`, on `hello`/`init`, on change and on `settings.changed`). Applying never needs the editor code to be loaded.

Top-bar actions already have hide/reorder/reset stored per app (`topbar.actions.<appId>`). In the editor those items hide and reorder **through that model**, not through CSS.

## Bridge (CONTRACT § 5, "Layout editing")

Shell → app: `layoutEdit.apply | enter | mode | scope | overrides | patch | select | exit`. App → shell: `layoutEdit.ready | selected | change | regions`. Types: `LayoutEditToApp` / `LayoutEditFromApp`. The shell validates every app message in `parseAppMessage`. The in-app overlay (outlines, badges, handles, drag) is drawn **by the runtime inside the app's own document**, because that is where pointer events and the DOM are. The shell owns the scope frame and dimming, the toolbar, the inspector and the save dialog. The scope reaches each frame as a `FrameScope` in the frame's own coordinates (`frameScope`).

The runtime lives in `@mini/sdk` (`sdk/js/src/layoutEdit.ts`), starts itself on `hello`/`init`, and needs no opt-in. So every Mini SDK app supports it.

## Safety

- The way back is never an editable region: ⌘⇧E, the palette command and the toolbar's Cancel/Revert are drawn outside any region and ignore overrides. "Hide" refuses to hide a region that contains one of them.
- Overrides are clamped (`LIMITS`), region ids are validated (`isRegionId`), and the generated CSS only contains values from the model: nothing a person or app typed reaches a stylesheet unvalidated.
- An app that does not answer `layoutEdit.ready` is simply left unedited and shown dimmed.

## Phases

1. **Shell chrome**: core model, apply-at-boot, scope bar, Ghost/Skeleton, toolbar, inspector, save dialog, shortcut/button/palette.
2. **Apps**: the in-app runtime, bridge messages, `data-mini-region` on first-party apps.
3. **Mini browser pages**: the same runtime reaches a website through the browser's existing page-script path, keyed by origin (like Arc Boosts).
