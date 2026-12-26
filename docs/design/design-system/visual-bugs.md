# Visual bugs and regressions found during the design-system work

Running register. Each entry is fixed on the `design-system/foundation` branch in the phase named, or marked as needing an owner decision.

Evidence: **read** = a research agent read the code; **inferred** = follows from what was read but was not checked in a running app. Line numbers come from agent reports and must be re-checked before editing.

| # | Bug | Evidence | Where | Fix in |
|---|---|---|---|---|
| 1 | A theme pack does not set `--sheet`, `--pop`, `--mat-*`, `--hair`, `--sel` or `--scrim`, so the palette, dialogs, launcher, menu-bar popover, menus and toasts keep Mini's default colours under any pack. | inferred. **Fixed**: `packTokens` writes `--sheet`, `--pop`, `--mat-*`, `--hair`, `--sel` and `--scrim` from the pack (`themePack.ts`, `themePack.test.ts`). | `ui/shell/src/state/themePack.ts:207-249` | Theme format |
| 2 | Pane radius (`--pane-r` 14px) and the palette radius (16px) are literals, so panes and the palette ignore a pack's radius while menus, toasts and dialogs scale. | inferred. **Fixed**: `--pane-r` and `--stage-r` are `var(--r-2xl)` and `var(--r-3xl)`, and the pack scales `--r-3xl` with the rest (`paneRadiusToken.test.ts`). | `ui/shell/src/styles.css:539` | Scales |
| 3 | Pane radius is defined twice: literal 11px, then `var(--pane-r)` 14px overrides it. | read. **Fixed**: one declaration remains. | `ui/shell/src/styles.css:539` | Scales |
| 4 | No z-index scale. `.sl-modal` 10050, `.lightbox` 3000 and `.upd-tip` 2000 sit above toasts (80) and every other overlay. | read. **Fixed**: the scrims, lightbox and modal use the `--z-*` scale in `ui/kit/src/tokens.css`; `--z-tooltip` (100) now places both `.mini-tooltip` and `.upd-tip`, so the update tip no longer sits over dialogs, the lightbox or the modal. | `frame/shareLayout.css:2`, `styles.css:306`, `sidebar.css:292` | Scales |
| 5 | Share-layout modal uses a literal scrim (`#000 28%`), literal shadow and radius 12 instead of the kit Dialog and tokens. | read. **Fixed**: the dialog shadow is `var(--pop-shadow)`; scrim, radius and z-index already used tokens. | `ui/shell/src/frame/shareLayout.css:2-3` | Kit adoption |
| 6 | Top-bar height 48px is a variable and also a literal in four places (`.main` top, `voice/geometry.ts`, `sidebar.css`, `voice.css`). | read. **Fixed**: `sidebar.css` and `voice/voice.css` read `var(--band-h)` with no fallback; `BAND_H` in `state/island.ts` notes it must match `--band-h`. | `ui/shell/src/styles.css:11` and callers | Scales |
| 7 | Rail width 68px is written in both `Frame.tsx` and `styles.css`. | read. **Fixed**: `--rail-w: 68px` in `styles.css` drives `.shell.rail` and `Frame.tsx`; `RAIL_W` in `frame/sidebarSlide.ts` (used by `AppFrame.tsx`) notes it must match. | `ui/shell/src/frame/Frame.tsx`, `styles.css` | Scales |
| 8 | `tools/relay-web` carries a 647-line copy of the tokens that has drifted from `ui/kit/src/tokens.css`. | read. **Fixed**: re-synced with `tools/relay-web/scripts/sync-kit.mjs`; the copy is now identical. | `tools/relay-web/public/vendor/mini-tokens.css` | Scales |
| 9 | Main ships seven built-in packs; Tint and Matte from `ui/mock` are missing (the `theme-frames` branch has all nine). | read. **Fixed**: Tint and Matte are built in (with Mist, ten packs) in `BUILTIN_FILES`. | `ui/shell/src/state/themePack.ts` | Theme frames |
| 10 | `layer/geometry.ts:72-76` comment says menus are z35; the kit's menu is z70. | read. **Fixed**: the comment now says 70. | `ui/shell/src/frame/layer/geometry.ts` | Scales |

## Owner decisions

- A `solid` pack paints opaque surfaces over Liquid Glass. **Decided: intended.** A solid pack stays opaque; packs that want glass set `material: "any"`.
- The notch island background is a literal `#000`. **Decided: intended.** It matches the hardware notch, so it stays black in every theme (`ui/shell/src/pages/island/island.css`, marked `style-ok`).
