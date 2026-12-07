# Kit inventory and bypass audit

Scope: `ui/kit` (`@mini/kit`, entry `ui/kit/src/index.ts`) against `ui/shell/src` and `apps/*`. Measured by scripts (kept in the session scratchpad `kit/`). Counts exclude `*.test.*`/`*.spec.*`, `node_modules`, `dist` and `ui/kit` itself, and cover `.tsx` only (507 files).

## How far to trust this

- Counts in §2 are exact for the regexes used. A regex counts `<button`, `<input`, `<select`, `<textarea`, `role="dialog"` and `role="listbox"` occurrences, so a multi-line or spread-props usage is counted once.
- Button reasons in §3 were assigned by script for **all 771** raw buttons, using class names, `role`, `aria-*` and the extra attributes on each tag. I spot-read a stratified sample of about 145 raw buttons (shell 40, agent 22, remote 14, portal 14, reader 12, builder 10, teamboard 8, dashboard 6, and 3–4 each from seven smaller packages) to check the buckets. The sample was shown to me as rendered text images, so the spot-check is approximate, not a line-by-line audit.
- Dialogs and listboxes: all 30 and 29 were located and checked. The accessibility flags in §6 are **heuristics** (keyword search in a window of about 100 lines around each site), not a manual audit of each one.
- "Predates the kit" could not be determined: it needs git history per call site, which I did not mine. "Legitimately not a kit concern" is small and shown separately.

## 1. Kit inventory (true)

`index.ts` is 27 lines of `export * from ...` (plus three CSS side-effect imports), so every `export` in the kit files is public.

Real export count: **269** (154 functions, 31 consts, 55 interfaces, 29 types), not about 96. **80** are components that return JSX. 22 test files exist (`a11y`, `botAvatar`, `collab`, `flip`, `flow`, `grid`, `keyboard`, `listbox`, `live`, `popover`, `tactile`, `toasts`, `widgets`, and others; the rest cover pure logic such as `contrast`, `density`, `keys`, `motion`, `platform`, `popup`, `textScale` and `tokens`). CSS: `tokens.css` 823 lines, `widgets.css` 220, `tactile.css` 151, `flow.css` 99, `keyboard.css` 8.

Notes on the table: "CSS" lists the files containing a class selector whose name appears as a string literal in the component. That is over-inclusive for generic words, so read the first file as the primary one. "inline" means no matching selector was found (the component styles with `style={{}}` and CSS variables). "Render test" means a test file contains `<Name`. "Mentioned" means only the bare name appears in a test.

### Core controls and layout (`components.tsx`)

| Component | Props / variants / sizes / states | CSS | Test |
|---|---|---|---|
| Button | `kind` ""\|primary\|ghost\|danger; `size` ""\|sm\|lg; icon, label, title, pressed, expanded, haspopup (menu\|dialog\|listbox\|true), describedBy, disabled, type (button\|submit), style, class, tabIndex. **No** role, id, ref, data-*, onKeyDown/Focus/Blur/ContextMenu/Pointer/Mouse/Drag. | tokens (`.btn`) | none |
| IconButton | icon, label (required), title, size (default 16), color, active, pressed, expanded, haspopup, disabled. No class, no badge, no variants, no other handlers. | tokens (`.ib`) | a11y |
| Pill / Badge | Pill: `kind` neutral\|ok\|warn\|danger\|agent\|progress\|private, dot, icon. Badge: kind. Both static (not interactive). | widgets, tokens | none |
| Kbd | children | tokens | none |
| Toggle / Checkbox / Radio | on/checked, onChange, label, sub, disabled, name. | tokens, widgets | Toggle, Checkbox: a11y. Radio: none |
| Segmented | items, value, onChange, label (generic T). | tokens | a11y |
| Tabs | items {value,label}, value, onChange, label. Roving arrow keys, Home/End, animated indicator. | tokens | a11y; tactile mentions |
| Field | label, ariaLabel, value, onInput, placeholder, icon, error, hint, type, mono, disabled, trailing, autoFocus, onEnter, name, invalid, describedBy, maxLength. Error and hint wired with aria-describedby. No onKeyDown/onFocus/onBlur/ref. | tokens, widgets | a11y |
| TextArea | label, ariaLabel, value, onInput, placeholder, rows, mono, maxLength, hint, error, disabled. | tokens | none |
| Select | label, value, options, onChange, hint, error, disabled. Native `<select>`. | tokens, widgets | none |
| Listbox | label, ariaLabel, value, options {value,label,lead,sub,disabled}, onChange, hint, placeholder, width, disabled. Button trigger plus Popover listbox, typeahead, arrow keys. | tokens, widgets, tactile | listbox |
| Avatar / Who / Tile / Spinner / Dot / Stat | presentational (name/size/color, icon/size, value/label). | widgets, tokens; Dot inline | none |
| StepsBar / SegBar / HeatGrid / Bars / Ticks | small data-viz primitives, inline styled. | inline | none |
| Card | children, style, onClick, selected (clickable card becomes a button). | tokens | grid; collab/a11y mention |
| Section / SettingRow / PageHead / SubNav | title, sub, right/control, gap, groups. | widgets, tokens, tactile | none |
| Table | columns, rows, onRowClick, selected, compact, empty, label. Roving-grid keyboard. | widgets, tokens, keyboard | keyboard |
| Empty / EmptyState / Skeleton / ErrorNote | icon, title, sub, action; Skeleton width/height/radius; ErrorNote error/id. | tokens, flow | none |
| Icon / SvgIcon / AppIcon | name, size, color, stroke. | inline/tokens | none |
| Scrim / Dialog / Sheet | Dialog: title, sub, children, footer, width (560), onClose, label, alert. Sheet: same plus width 440, modal (true), scrim (false). Focus scope, Escape, overlay hold. | tokens | popover+keyboard (Dialog), popover+a11y (Sheet); Scrim mentioned in keyboard |
| Popover / MenuItem / MenuSep | Popover: x, y, width, onClose, label, up, role menu\|listbox. MenuItem: icon, shortcut, onClick, danger, agent, selected, sub, check, indent, disabled. | tokens, widgets, tactile | listbox, popover, keyboard |
| Toast / Locked / KV | Toast: text, action, onAction, icon, sub, onDismiss. Locked: text. KV: rows, keyWidth. | tokens, keyboard, tactile | Toast not rendered in tests (ToastStack is) |

### Other kit modules

| Component | Notes | CSS | Test |
|---|---|---|---|
| ToastStack (`toasts.tsx`) | items, onDismiss, max, label, center. | tokens, keyboard, tactile | toasts, keyboard |
| CollabStatusPill, PresenceStack, PeerSelection, PeerCursor (`collab.tsx`) | collab presence. | tokens, tactile | collab, a11y |
| CollabFieldLock | peers, field, children. | inline | none |
| Ring, WidgetBody, RedactedBody, WidgetCard (`widgets.tsx`) | widget chrome. | widgets, tokens | widgets |
| WidgetSummary, WidgetDetail, GlanceBody, HiddenBody, WidgetStateLine, WidgetSkeleton | widget bodies. | widgets | none |
| ConnectionPill, CodeInput, Stepper, StatePanel | `connection.tsx`, `codeInput.tsx`, `stepper.tsx`, `statePanel.tsx`; StatePanel kinds loading\|empty\|error\|offline. | flow (+ tokens, tactile, widgets) | flow |
| IconSwapButton, ModelEffortSelector, MetricExplainer, RewindScrubber, ProgressRing, SetupChecklistCard (`tactile.tsx`) | specialised. | tactile, widgets | tactile |
| LiveBar, LivePeople (`live.tsx`) | live sessions. | tokens, widgets | live |
| BotAvatar (`botAvatar.tsx`) | states idle\|thinking\|working\|needs-you\|trouble\|paused; sizes. | widgets, tokens | botAvatar |
| Thinking, Breath, Shimmer, NeedsRing, ProgressLine, AgentStatus (`presence.tsx`) | agent presence indicators. | tokens / inline | none |

Non-component modules: hooks and helpers (`useOverlayHold`, `useOverlayReady`, `useFocusScope`, `createPopupManager`, `createTypeahead`, `useIndicator`, roving grid, `formatShortcut`, `contrastRatio`, text-scale and density helpers). All of the 22 tests are listed above. **44 of the 80 components have no test that renders or names them.**

## 2. Bypass counts (per package)

Columns: raw `<button>`, kit `<Button>`, kit `<IconButton>`, raw `<input>`, raw `<select>`, raw `<textarea>`, hand-written `role="dialog"`, hand-written `role="listbox"`.

| Package | button | Button | IconButton | input | select | textarea | dialog | listbox |
|---|---|---|---|---|---|---|---|---|
| shell | 230 | 352 | 44 | 35 | 5 | 2 | 14 | 6 |
| apps/agent | 107 | 359 | 54 | 61 | 8 | 20 | 3 | 3 |
| apps/remote | 72 | 15 | 0 | 8 | 6 | 2 | 3 | 2 |
| apps/portal | 54 | 594 | 20 | 57 | 18 | 9 | 1 | 2 |
| apps/reader | 51 | 13 | 0 | 8 | 2 | 1 | 2 | 1 |
| apps/builder | 44 | 0 | 3 | 13 | 6 | 6 | 0 | 0 |
| apps/teamboard | 30 | 123 | 20 | 31 | 17 | 7 | 0 | 0 |
| apps/dashboard | 25 | 57 | 6 | 3 | 0 | 1 | 2 | 3 |
| apps/browser | 24 | 95 | 21 | 7 | 0 | 1 | 0 | 2 |
| apps/vault | 20 | 0 | 0 | 11 | 0 | 2 | 0 | 0 |
| apps/notes | 16 | 29 | 7 | 1 | 0 | 2 | 0 | 0 |
| apps/terminal | 16 | 7 | 11 | 8 | 1 | 2 | 2 | 2 |
| apps/capital | 15 | 0 | 0 | 17 | 7 | 3 | 0 | 0 |
| apps/island | 13 | 1 | 0 | 0 | 0 | 0 | 1 | 0 |
| apps/sysmon | 9 | 0 | 0 | 0 | 0 | 1 | 0 | 0 |
| apps/moldable | 8 | 39 | 7 | 1 | 0 | 2 | 0 | 4 |
| apps/schedule | 8 | 10 | 4 | 0 | 0 | 0 | 0 | 0 |
| apps/focus | 7 | 0 | 0 | 3 | 0 | 0 | 0 | 0 |
| apps/editor | 5 | 20 | 6 | 2 | 0 | 0 | 2 | 2 |
| apps/files | 5 | 14 | 8 | 2 | 1 | 1 | 0 | 1 |
| apps/recipes | 4 | 24 | 8 | 2 | 1 | 0 | 0 | 0 |
| apps/voice | 4 | 29 | 2 | 6 | 2 | 1 | 0 | 0 |
| apps/canvas | 2 | 45 | 11 | 6 | 1 | 12 | 0 | 1 |
| apps/creative | 2 | 6 | 9 | 0 | 0 | 0 | 0 | 0 |
| apps/browser-chromium, apps/checkin | 0 | 12, 16 | 0 | 0 | 0 | 0 | 0 | 0 |
| **Total** | **771** | **1860** | **241** | **282** | **75** | **75** | **30** | **29** |

Context from the same scan: kit `<Field>` 228, `<Select>` 174, `<TextArea>` 68, `<Dialog>` 136, `<Sheet>` 31, `<Listbox>` 3. Totals match the earlier grep audit exactly. The raw/kit ratio is worst in apps/remote (72 raw vs 15 kit), apps/reader (51 vs 13), apps/builder (44 vs 0), apps/vault (20 vs 0), apps/capital (15 vs 0) and apps/focus (7 vs 0). Those apps barely use the kit's buttons at all. Shell and agent are both heavy raw and heavy kit users.

## 3. Raw `<button>`: why (all 771 classified by script, about 145 spot-read)

Reasons, as a partition of the 771:

| Reason | Count | Share | What it is |
|---|---|---|---|
| A. Kit equivalent exists; plain swap would work (no attribute the kit forbids) | 212 | 27% | 54 use the kit's own `.btn` class on a raw `<button>`; 49 are `role="menuitem*"` rows in bespoke menus (kit `MenuItem` exists); 44 icon-only buttons (all carry a label/title; kit `IconButton` exists); 42 plain toggles with `aria-pressed/checked` (kit `Button pressed`); 18 segmented options (kit `Segmented`); 5 tabs (kit `Tabs`) |
| B. Needs a variant the kit lacks | 306 | 40% | **toolbar/dense button** 120 (package-local classes such as `tb-btn`, `ed-btn`, `qs-btn`, `se-btn`, `vi-btn`, `al-btn`, `isl-btn`); **list-row button** 66 (`mrow`, `mb-row`, `sb-r`, `portal-rowbtn`, `row-open`) plus 6 tree/list items; **link-style** 49 (`lnk`, `link`, `linkbtn`); **chip/pill** 47; **listbox option** 18 (role=option in hand-written palettes and mention menus) |
| C. Kit-equivalent, but the tag carries props the kit forbids | 54 | 7% | `onKeyDown` 13, `id` 10, `ref` 9, `onFocus` 6, `onContextMenu` 5, `onPointerDown`/`onMouseDown` 8, `draggable`/`onDragStart` ~3, `onMouseEnter/Leave` 6, `data-*` (state, app, tbact). Split: 28 in A-type buckets, 26 in the long tail |
| D. Long tail, not classified | 199 | 26% | About 70 distinct local classes with 1–4 uses each: tile/card-as-button, window caption controls, close ×, record/mic, grab handles, ad-hoc primary buttons with inline `style`. 61 of the 225 tail buttons have no class at all (inline-styled). I could not split this by reason without reading each one |

Across all 771: 93 carry at least one attribute `Button`/`IconButton` cannot pass through (the A–D split counts them once, in their primary bucket); 100 carry a `role` (menuitem 49, radio 21, option 18, tab 6, other 6); 147 carry a pressed/checked/selected state; 75 carry haspopup/expanded; 67 carry an inline `style`.

Not a kit concern: only about 7 are clear candidates (`draggable`/`onDragStart` handles and canvas-like pointer targets). "Predates the kit": not determined. "Needs layout the kit forbids": the kit's `Button` accepts `style` and `class`, so layout alone rarely blocks it; the suspected cases (block, left-aligned, multi-line children) sit inside D and in list-row/card-button.

Extrapolation: the classification covers the whole population, so no extrapolation is needed for A–D. The spot-check sample (n ≈ 145, 19% of the population) agreed with the script on the bucket names; I did not measure a disagreement rate, so treat shares as ±5 points. For per-package shares use the population numbers above only for shell and agent, where the sample was largest.

## 4. input, select, textarea (briefer)

**input (282).** The static `type` is missing on 193 inputs (the default text input), so they're almost all plain text fields: 76 of these have no label attribute and no class. The rest: checkbox 21, text 16, file 11, search 10 (+1), range 8, number 7, date 5, time 3, radio 2, password 2, url 2, color 1. The kit has `Field` (text-like, typed by `type`), `Checkbox`, `Radio` and `Toggle`. It has **no** search field with clear, range/slider, number stepper, file picker, date/time or colour input. So at least 21 checkbox + 2 radio inputs are kit-equivalent not used; roughly 40 are inputs of a kind the kit lacks (file 11, range 8, number 7, date/time 8, colour 1, search 11); the text-like majority (~190) is blocked mainly by `Field` having no `onKeyDown`/`onFocus`/`onBlur`/`ref`, no uncontrolled mode and a single size.

**select (75).** 47 carry a label or id; 28 have neither. 44 have no class (styled inline or by element selector). The kit `Select` exists (174 uses) and is a plain native select with label/hint/error; the raw ones are mostly compact inline selects in toolbars and rows that `Select`'s label-above layout doesn't fit. I did not read each one.

**textarea (75).** 49 labelled; 26 carry no label/id; 19 of those have no class either. Kit `TextArea` exists (68 uses) but exposes only label/value/onInput/placeholder/rows/mono/maxLength/hint/error/disabled (no `onKeyDown`, `ref`, auto-grow or `onPaste`). Chat composers (agent 20, canvas 12) are where raw ones concentrate.

## 5. Patterns in 3+ places with no (or fragmented) kit component

"Impl" = distinct class names, a lower bound on separate implementations (some share CSS).

| Pattern | Raw sites (files, packages) | Distinct impls | Kit coverage |
|---|---|---|---|
| Generic list row (`*-row`) | 267 (112 files, 19) | 107 class names | none (`MenuItem`, `Tile`, `SettingRow` cover slices) |
| Card (`*card`) | 152 (47, 14) | 42 | `Card`, 36 uses |
| Empty state (`*empty`) | 74 (36, 15) | 26 | `Empty`/`EmptyState`/`StatePanel`, 59 uses |
| Chip/tag | 76 (34, 7) | 26 | none (`Pill` is read-only) |
| Link-style button | 49 (21, 9) | 6 | none |
| Badge / count | 45 (26, 11) | 22 | `Badge`/`Pill`, 352 uses |
| Segmented / radiogroup | 39 (27, 11) | 7 | `Segmented`, 93 uses |
| Banner / inline notice | 31 (21, 12) | 14 | `ErrorNote`/`StatePanel`, 181 uses |
| Context menu (`onContextMenu`) | 23 (12, 5) | 1 (each wires its own Popover) | none |
| Table | 22 (21, 10) | 1 (`<table>`) | `Table`, 34 uses |
| Section header / group title | 21 (13, 7) | 8 | `Section`, `SubNav` |
| Toolbar (`role="toolbar"`) | 20 (14, 6) | 1 role, many class sets | none |
| Search field | 17 (17, 8) | — | none |
| Resizable divider / gutter | 14 (9, 5) | 4 | none |
| Breadcrumb | 12 (6, 5) | 5 | none |
| Tree (`role="tree/treeitem"`) | 11 (4, 3) | 2 | none |
| Progress / meter | 11 (11, 5) | 2 | `ProgressLine`, `ProgressRing`, `StepsBar` |
| Key-value row | 7 (6, 5) | 5 | `KV`, 36 uses |
| Toast | 6 (5, 5) | 6 | `ToastStack`, 1 use |
| Avatar | 7 (7, 6) | 7 | `Avatar`/`BotAvatar`, 24 uses |
| Skeleton | 4 (4, 3) | 3 | `Skeleton`, 45 uses |

Not found: split button (0 sites). Tooltip: 1 custom, the rest rely on `title`. Spinner: 1 raw vs 87 kit. These regexes are class-name based, so patterns with unconventional names are under-counted.

## 6. Accessibility problems seen

Heuristic checks over the 30 hand-written dialogs and 29 listboxes (keyword search in a window around each site; manual confirmation of the specific worst cases was not done):

- **Dialogs (30):** 25 show an `aria-label`/`aria-labelledby` near the role (5 do not); only 14 set `aria-modal`; keyboard handling is present for 23; Escape handling for 19 (11 don't visibly close on Escape); a focus-trap signal for only 8; only 12 use the kit's overlay hooks (`useFocusScope`/`useOverlayHold`/`Portal`/`Dialog`). The palettes and pickers (shell `Palette`, agent `CommandPalette`, terminal `HistoryPicker`/`SnippetPicker`, editor `QuickOpen`/`FindInFiles`) are the most hand-rolled, with their own backdrop `onMouseDown` close and `onKeyDown`.
- **Listboxes (29):** all have a label and `aria-selected` on options; `aria-activedescendant` appears for 15 (14 appear to move focus differently or not at all); Escape for 12; kit overlay hooks for 7; a focus-trap signal for 4.
- **Unlabelled controls (upper bound; a wrapping `<label>` is not detected):** inputs 132/282 lack `aria-label`, `aria-labelledby` and `id`; selects 28/75; textareas 26/75. Checkboxes are the worst: 17 of 21 have none.
- **Icon-only raw buttons:** the 56 icon-only ones all carry `aria-label` or `title`, so that is fine.
- **Menus built by hand:** 49 `role="menuitem*"` buttons sit in bespoke menus without the kit's Popover focus handling, typeahead and Home/End/arrow support (the kit `MenuItem` plus `Popover` implement these).
- **Possible non-modal "dialog" roles (not confirmed by reading each):** `Lasso`, `Island`, `MenuBarPopover` and `Dock` look like floating non-modal surfaces that use `role="dialog"`. If so, screen readers announce a dialog without a focus move, and a kit "non-modal panel" would be the fix.

## 7. Kit additions and variants needed (prioritised)

Call-site counts are the raw sites each would absorb (from §3–§5, rounded; they overlap in places so don't sum them).

1. **Toolbar button + Toolbar container** (dense `Button` size/kind; `role="toolbar"` with roving focus): 120 raw buttons + 20 `role="toolbar"` sites ≈ **140**.
2. **Button/IconButton passthrough** (`ref`, `id`, `role`, `data-*`, key/focus/blur/pointer/mouse/drag/context handlers, `class` on IconButton, badge slot): **93** raw buttons now blocked, 54 of them otherwise an immediate swap.
3. **EmptyState consolidation** (one title/sub/icon/action with compact and inline sizes; retire per-feature variants): **74** sites, 26 implementations.
4. **ListRow** (lead, label, sub, trailing, selected/current, as button or link): **72** raw buttons; 267 `*-row` class uses across 107 class names.
5. **Link button** (`Button kind="link"`): **49** raw buttons.
6. **Chip / TagButton** (selectable, removable): **47** raw buttons; 76 chip class uses, 26 implementations.
7. **Listbox panel + Option** (shared listbox with `aria-activedescendant`, async/filtered items, for palettes and mention menus): **47** (18 option buttons + 29 hand-written listboxes).
8. **Banner / Notice** (inline status, dismissible, tones): **31** sites, 14 implementations.
9. Dialog variants (palette/non-modal/anchored panel, built on `useFocusScope`): 30 hand-written dialogs.
10. **SearchField** (`Field` with type search, clear, Escape): about 27 sites; plus Field passthrough of `onKeyDown`/`onFocus`/`onBlur`/`ref` for the ~190 plain text inputs.
11. Segmented extensions (per-option icon/badge/disabled, `data-*`): 26 raw options + 39 radiogroup sites.
12. Context menu helper (`onContextMenu` → Popover/MenuItem): 23 sites.
13. Form gaps: Slider (8), NumberField (7), FilePicker (11), date/time (8), colour (1).
14. Smaller: Breadcrumb (12), Tree (11), ResizeHandle (14), Table adoption (22 raw vs 34 kit), Toast adoption (6).

Adoption-only work, no kit change: the 212 reason-A buttons (including 54 `.btn` raw, 49 menu rows, 44 icon-only buttons), 21 raw checkboxes, 2 radios, and the zero-kit apps (builder, vault, capital, focus).

## 8. Could not determine

- Per-site "predates the kit" (needs git history).
- Reason split for the 199 long-tail raw buttons.
- Whether the 49 `menuitem` buttons are inside kit `Popover`s or bespoke menus; assumed bespoke because they are raw `<button>`.
- Per-component CSS mapping is by shared class-name literals, not hand-verified for every component.
- Accessibility flags for dialogs/listboxes are keyword heuristics.
