# Mini motion system map (MAIN checkout, read-only)

Root: /Users/vineeth-14679-t/Documents/Vinny/projects/mini-platform-channels. Paths below are relative to `ui/` unless they start with `docs/` or `tools/`.
Raw grep evidence: `scratchpad/out/raw_dur.txt` (199 lines) and `raw_ease.txt` (48 lines), same directory as this file.

## 1. Tokens (kit/src/tokens.css 308-323 unless noted)

| Token | Value | Purpose / evidence |
|---|---|---|
| --dur-fast | 70ms | hover, colour, menu open (`.mini-menu` anim, tokens.css:545) |
| --dur-base | 100ms | scrim fade, tick, small fades |
| --dur-layout | 140ms | dialog/sheet arrival, indicator slide, FLIP, pane grid, sidebar width |
| --dur-enter | 170ms | onboarding steps, `.line-in`, `.mini-empty` |
| --dur-exit | 100ms | exit ghosts (default `--exit-dur`) |
| --dur-slow | 240ms | crossfade (shell/src/motion.css:10), count pop (bump.ts) |
| --dur-loop-fast/loop/loop-slow | 1200 / 1600 / 2400ms | spinners, pulses, shimmer (tokens.css:315) |
| --ease | cubic-bezier(.2,.8,.2,1) | arrive/move |
| --ease-exit | cubic-bezier(.4,0,1,1) | leave |
| --ease-in-out | cubic-bezier(.45,0,.2,1) | crossfade; also code-input shake (flow.css:38), deskHour loops. Declared in a comment as "flow components" only (tokens.css:321) |
| --ease-pop | cubic-bezier(.3,1.2,.5,1) | tick, bump, sb-pending-in. 13 CSS uses |
| --ease-linear | linear | |
| --t-press / --t-release / --e-press | 90ms / var(--dur-base) / var(--ease) | press dip (tokens.css:320, 514-515) |
| --t-stagger | 14ms | defined; only consumer found is onboarding `.onb-hello` with a 40ms fallback (shell/src/pages/onboarding/onboarding.css:38). Doc says 14ms; fallback differs but token wins |
| legacy --t-swap 0, --t-quick, --t-move, --t-exit, --t-glide 950ms, --t-settle, --e-quick/move/exit/glide/settle | aliases | tokens.css:318-319; `--e-glide` = cubic-bezier(.45,0,.15,1); used for sidebar width and pane grid |
| --motion-pop / --motion-shift | .97 / 6px | kit/src/motion.css:9 (deliberately not in tokens.css so bundles do not depend on host copy) |
| --exit, --exit-dur, --exit-ease, --exit-x, --exit-y, --exit-scale | registered `@property`, non-inheriting | kit/src/motion.css:22-27 |
| --mk-swap-dur / --mk-swap-ease | 160ms / cubic-bezier(.2,0,0,1) | tactile.css:3-6, a SECOND easing family for tactile primitives; set to 1ms under off (motion.css:15) |
| Hard-coded in code | spring configs, BUMP_SCALE 1.22, FLIP FALLBACK 280ms, exit MAX_MS 400 / TIDY_MS 120, CROSSFADE_GUARD_MS 300 | spring.ts:24-35, bump.ts:9-11, flip.ts:10, exit.ts:18-22, crossfade.ts |

Doc matches code for every token value in motion.md section 3 (checked). Stale: the comment above the block (tokens.css:308-310) still says "fast 120 ms, base 150, layout 280, entrance 400". Fallbacks inside var() (e.g. `var(--dur-layout, 280ms)`) also use the old scale.

Springs (kit/src/spring.ts:24-35; physics, no duration): glide {k240,d25}, settle {k300, critical}, gentle {k120,d20}, pop {k520,d28}, follow {k420,d38}. Stepped by `springAnimator`; reducedMotion() jumps to target.

## 2. Three levels and enforcement

- Pref `system|full|reduced|off` (kit/src/motion.ts:7), stored in localStorage `mini.motion`. `applyMotion` sets `<html data-motion="full|reduced">`; off = `data-motion="reduced"` plus `data-motion-off` (motion.ts:27-28). System = no attribute.
- Reduced (tokens.css:333-336, both `[data-motion=reduced]` and `@media (prefers-reduced-motion) :root:not([data-motion=full])`): --dur-layout 1ms, --dur-enter 90ms, --dur-base 90ms, --t-glide 1ms, --t-stagger 0. NOTE --dur-layout 1ms means every `--dur-layout` fade (dialogs, sheets after name swap to mini-fade) is effectively instant at Reduced, not a visible fade. --dur-fast, --dur-exit, --dur-slow stay. Per-selector overrides swap keyframes to `mini-fade`/`mini-fade-c`, kill transforms, stop loops (tokens.css:731-740, 878-890; tactile.css:118-128).
- Off (kit/src/motion.css:15-17): sets all --dur-* and --t-press and --mk-swap-dur to 1ms, plus `*{animation-duration:1ms!important; transition-duration:1ms!important; delays 0}`. 1ms so transitionend fires.
- JS: `motionLevel()` (motion.ts:46) and `reducedMotion()` (:35). bump returns null on off, opacity dip on reduced; useExit leaves no ghost on off; flip and springs skip on reduced; crossfade skips on off/hidden.
- Apps: shell posts `{type:"motion", motion, off}`; kit listens (motion.ts:72-76). `data-frame-hidden` stops loops for parked frames (motion.ts:56-83).
- Test enforcement: `kitMotion.test.ts` reads tokens.css and fails for any moving transition lacking a reduced entry (tokens.css:877 comment). I did not run it.

## 3. Building blocks and users

| Block | Impl | Used by (verified by grep) |
|---|---|---|
| Enter keyframes | tokens.css:552-562: mini-fade, mini-pop (translateX(-50%) scale .97), mini-pop-c, mini-menu (translateY -4), mini-menu-in (scale .97 + -2px, line 555), mini-sheet (X +100%+16), mini-sheet-up (810), mini-rise (Y12 scale .98), mini-line-in (Y3), mini-spin 800ms; mini-fade-c in shell styles.css:287; mk-pop in tactile.css:67 | `.mini-menu` mini-menu-in --dur-fast (545); `.mini-scrim` mini-fade --dur-base (587); `.mini-dialog` mini-pop --dur-layout (593); `.mini-sheet` mini-sheet --dur-layout (602); toasts mini-rise --dur-layout (692); `.mini-empty` line-in (635); onboarding steps/hello; palette/launcher/island-card/qs use mini-pop-c variants |
| Exit (ghost copy) | `useExit` kit/src/exit.ts | kit: Scrim (components.tsx:730), Dialog (747), Sheet + sheet scrim (809-810), PopoverBody (906). shell: Launcher.tsx:61-62, Palette.tsx:373-374, Island.tsx:102, QuickStyle.tsx:243, Sidebar.tsx:204 (floating sheet only), Frame.tsx:323. Opt-ins: kit/src/motion.css:32-38, shell/src/motion.css:16-27 |
| Popover origin | inline `transformOrigin` on `.mini-menu` (components.tsx:996) | all Popover menus |
| Pop (count) | `useBump` / `bump()` 1.22 scale, --dur-slow, --ease-pop (bump.ts) | Inbox.tsx:41, Sidebar.tsx:140, Arc.tsx:114 (only three call sites) |
| Pop (check tick) | mini-tick, kit/src/motion.css:42-43 | Checkbox `.touched` |
| FLIP | `useFlip` (flip.ts), --dur-layout, --ease, skipped on reduced | sidebar/Thread.tsx:349, sidebar/Lanes.tsx:41, sidebar/DriftOrder.tsx:185, launcher/useLocalFlip.ts, shell Launcher; toasts restack separately in CSS |
| Spring | `springAnimator` + SPRINGS | Glide.tsx:245 (camera), Rehearse.tsx:210 (gentle), kit/doorway.tsx:169 (pop) and :350 (follow). NOT used by any core overlay/menu/dialog |
| Press | tokens.css:405 `.btn,.ib:active{transform:scale(.97)}`, transition 90ms in / 100ms out (514-515); tactile adds scale(.96/.98) (tactile.css:13,32,54) | all buttons, icon buttons, tabs, switches |
| Indicator slide | `.mini-seg .thumb` and `.mini-tabs .bar` transform+width --dur-layout (tokens.css:617,631) | Segmented, Tabs |
| Stagger | `--t-stagger` only in `.onb-hello` (onboarding.css:38); rehearse uses `--i*80ms` (rehearse.css:79), dial `--i*28ms` | first-run |
| Cross-fade | `crossfade()` View Transitions, --dur-slow, --ease-in-out (shell/src/motion.css:9-10) | state/store.ts:228 (light/dark), looks.ts:46, packLayout.ts:28 |
| Tactile primitives | IconSwapButton scale .25 + blur(4px) 160ms (tactile.css:19-22), MetricExplainer, RewindScrubber, SetupChecklistCard | only RewindScrubber found in shell (DeskTape.tsx:7); others not found in shell/src |
| Pane layout | `.panes` transitions grid-template-columns/rows --dur-layout --e-glide (styles.css:184); sidebar/topband/main width/left (sidebar.css:249-250) | pane split/close, sidebar resize |
| Theme wipe (Labs) | clip-path View Transition (styles.css:672-721), state/themeWipe.ts | not in motion.md at all |

## 4. motion.md section 6 (docs/design/design-system/motion.md:153-187)

Taken:
1. Exit animations (AnimatePresence) -> `useExit` ghost copy, not holding mount.
2. Origin-aware popovers -> Popover transform origin.
3. Shared-element indicator (layoutId tabs) -> already in Segmented/Tabs, kept.
4. Layout animation for reorder -> already `useFlip`, kept.
5. Number/count changes (AnimateNumber) -> `useBump`, one pop, no rolling digits (1-2 digit counts, announced as text).
6. Press feedback (whileTap scale) -> already in press dip, kept. Doc says "dips by 1px and darkens instead of scaling"; CODE DOES scale: `.btn:active{transform:scale(.97)}` tokens.css:405 (and `filter:brightness(.92)` on primary). Doc is wrong or stale.
7. Theme switch as one transition -> `crossfade()` 240ms.
8. Checkbox tick -> `mini-tick`.

Left out (do not re-propose without a new reason):
1. Runtime animation library (own code ~7.5 kB min / 3.5 kB gz; springs/gesture velocity/layout projection not needed).
2. Page transitions (curtains, blinds, iris, route slides).
3. Text effects (split text, scramble, typewriter, per-char stagger).
4. Shaders, motion blur, lens blur, flares.
5. Blur on enter/exit (`filter: blur`), repaints per frame.
6. Height:auto accordions (FLIP covers pushed rows).
7. Scroll-linked / parallax.
8. Staggered search results, animated result reordering.
9. Gliding selection highlight in lists (sidebar 60 mixed-height rows).
10. Hold-to-confirm, swipe-action springs, confetti, ripples.
11. Fade/slide when a page opens (Library, Themes, Settings, Requests).
12. Rolling digits.
13. Skeleton shimmer handover as view transition.
Also explicitly left alone (section 7): springier arrival/overshoot for Pearl and Matte packs (overshoot under 1px at shipped durations; blocked on the open duration question). Section 3 line 84: shipped scale is quicker than vision mocks (SPEC section 8 q1); retuning is "the owner's call", one edit in tokens.css.

Contradictions between the doc's rejections and code (verify before citing the doc as law):
- "Blur on enter/exit rejected" but `.mk-swap-icon` animates `filter: blur(4px)` (tactile.css:22). 69 `backdrop-filter|filter: blur` lines exist (mostly static materials).
- "Page transitions rejected" but a Labs clip-path Theme Wipe exists (styles.css:672-721).
- "Height accordions rejected / transform+opacity only" but `grid-template-rows .4s` (island frame, island.css:134), `max-width .34s` (tint.css:187), `grid-template-columns` (styles.css:184), `width` (sheet.css:249, ruler.css:32), `.mini-menu` etc. Section 1 admits only width exceptions.
- "Pages open at once" while `.ed-insp.floating`, `.desktab`, Look panel etc animate; consistent for pages only.
- Doc section 6 claims no overshoot library need, yet cubic-bezier overshoot curves are used in non-main frames and magnet.css (below).

## 5. Surfaces with no or minimal motion (CSS evidence, MAIN/classic frame in mind)

Intentional per doc: palette results, pages, text under the cursor.
Found snapping (no transition/animation in their own CSS; not checked against inherited `.btn/.row` rules):
- Approval cards: shell/src/frame/approvalCard.css (69 lines): 0 transition, 0 animation, 0 hover rules. Arrival, decide, and resolve all snap (the component may be wrapped by a surface that animates; not checked).
- Widgets: shell/src/frame/widgetView.css (75 lines) 0 transition/animation; hover swaps colours instantly (e.g. `.sw-more` opacity toggled at :35 with no transition, `.sw-add:hover` :19). kit/src/widgets.css has only 5 transition/animation lines (ring dasharray at :135 uses `var(--dur-base, 200ms) var(--ease, ease)`).
- Lock screen: frame/LockScreen.tsx renders a bare `.card` (line 23, inline padding); no lock-specific CSS found; lockWidgets.css (13 lines) 0 motion. No unlock/lock transition found (z-index 1000 per tokens.css:541).
- Inbox rows (shell/src/frame/inbox.css 25 lines, 0 motion); native.css (89 lines, 0); topbarActions.css (22, 0); leashProposal.css (16, 0).
- Palette: item hover/selection (`.pal-item:hover/aria-selected`, styles.css:233-235) has no transition (consistent with 'gliding highlight rejected'). palette.css only has `animation: none` (:13). Palette ghost layers fade only when not reduced (palette/preview.css:31,72).
- Pane focus/active state, pane close/add: only the grid-template transition (styles.css:184); `.pane.lifting` transition none (:156).
- Tabs strip: `.mini-tabs` kit component slides; the shell top-bar tab chrome not located in a dedicated file; I did not find per-tab open/close animation. Unverified.
- Settings pages, toggles inside settings rows (`.set-hit`, styles.css:433 has a transition; `.set-row.set-flash` animates 1.8s on deep link only).
- Sidebar: group disclosure rotates chevron (`.sb-disc svg` sidebar.css:153) but rows below do not slide except via FLIP; `.sb-item` hover = background/box-shadow `--dur-fast` (sidebar.css:117).
- `useBump` only on 3 badges; other counts (tab badges, toast counts, inbox rows) change silently.
- Exit missing by design: docked sidebar, palette in standalone window (`.palette.standalone{--exit:none}` motion.css:18), pages, in-flow elements.
- Toast leave uses `.leaving` class transition (tokens.css:711), not useExit.
- Menus: no stagger, no sub-menu transition checked (unverified).

## 6. Raw durations/easings bypassing tokens

Claim in motion.md:81-82: "a literal duration or easing in a stylesheet is a bug (`tools/lint-style.mjs` counts them)". FALSE: lint-style.mjs rules are colour, fontSize, radius, spacing, shadow, zIndex, optOut (tools/lint-style.mjs:23-52). No duration/easing rule. No other lint found. And tokens.css:314 says "No hard-coded durations outside this file".

Counts (`--include=*.css` under kit/src and shell/src, 138 css files; 136 @keyframes, 424 `transition`, 405 `animation`, 20 `cubic-bezier`; also 75 transition and 50 animation mentions in .ts/.tsx): 199 lines with a literal time unit in transition/animation/delay/duration, excluding tokens.css 310-319; 48 of them are `infinite` loops. Largest offenders (lines with literals): tokens.css 17 (loops 1.4s/1.2s/2.2s, 800ms spin, toast 4500ms), frames/wall 14, sheet 13, ruler 13, island 13, tint 12, lamp 12, dial 11, leaf 10, rehearse 9, poster 9, palette/reel 8, sidebar.css 6, doorway.css 6, themes.css 5.

Main-theme-relevant literals (not under frames/*):
- kit/src/doorway.css:15,21-24,32: 900ms, 320ms, 6s.
- kit/src/zoom.css:5,10 (fallbacks 170/280ms, `ease-out` fallback).
- kit/src/widgets.css:135 (fallback 200ms, `ease`).
- kit/src/tokens.css:641-662 loops 1.4s, 1.2s, 2.2s, 2.4s, 1.8s, 1.3s; 718 toast countdown `var(--toast-ms,4500ms) linear`; 648-649 think delay .16s/.32s.
- shell/src/frame/magnet.css:97,103: `260ms cubic-bezier(0.22,1.28,0.36,1)` (overshoot) and 420ms `ease-out`.
- shell/src/frame/palette/reel.css:35,36,75,106: 240ms `cubic-bezier(0.2,0.9,0.25,1.15)`, 200ms ease-out, 320ms `cubic-bezier(0.2,0.9,0.25,1.1)`.
- shell/src/frame/seam.css:13,55,79,95: 1.2s, .6s, .9s, .2s.
- shell/src/frame/rehearse.css:14,34,57,70-84: fallbacks 320/180ms, .35s delays, .5s, 80ms stagger.
- shell/src/pages/themes/themes.css:9: `.55s` and `.35s` with `var(--ease, ease)` (slow vs 240ms cap in doc).
- shell/src/pages/island/island.css:60: `140ms ease-out`.
- shell/src/frame/cairn.css:14: `ease`.
- shell/src/frame/pop.css:33-34: fallback 220ms.
- shell/src/frame/layoutEdit/layoutEdit.css:151: fallback 280ms.
- shell/src/frame/pastedHand.css:7: `1.2s ease-in-out 3`.
- shell/src/pages/settings/agentIds.css:7,13: `1s linear`; library.css:52 / settingsUi.css:31: 1.8s flash.
- shell/src/styles.css:298: `animation-delay: 30ms !important`; styles.css:95 mic rec 1.4s.
- shell/src/pages/onboarding/onboarding.css:10: `--onb-swap-ease: cubic-bezier(0.2,0,0,1)` duplicates tactile's `--mk-swap-ease`.
- shell/src/frame/layer/layer.css:14: 140ms delay with token fallback `ease-out`.
- shell/src/frame/deskHour.css:25,33: `transition: transform 60s linear`.
Frames (non-default packs; each declares its own ease): lamp `--lamp-spring cubic-bezier(.34,1.56,.64,1)` lamp.css:16; tint `--tint-spring (.3,1.4,.5,1)` tint.css:30; wall `--wall-spring (.34,1.56,.64,1)` wall.css:14; island `--is-ease (.3,1.3,.5,1)` island.css:14; sheet `--mt-spring (.3,1.35,.5,1)` sheet.css:9 with `.45s`/`.55s`; dial, ruler, leaf, lamp, tint, sheet re-declare `cubic-bezier(.2,.8,.2,1)` under their own names. Frame durations of .15 .2 .26 .28 .34 .35 .4 .5 .55s are literals. Frames bypass the motion.md section 7 rule that frames retune only via tokens. Which frame is MAIN default: tests treat "classic" as the default frame (state/appLooks.test.ts:102); I did not trace the default pack in source, so unverified that classic is the shipped main theme.
Other:
- tactile.css 160ms and `.2,0,0,1` are a custom family (tokens in tactile.css, not tokens.css).
- JS literals: flip.ts:44 inline `var(--ease, cubic-bezier(.2,.8,.2,1))`, exit.ts:19 `cubic-bezier(.4,0,1,1)` fallback, bump.ts reduced path `linear`, spring configs.
- Doc/kit mismatch: reduced collapses `--dur-layout` and `--dur-base`, but literals in frames stay full length under reduced unless the frame sets its own override (not audited per frame).

## Unverified / not done
- Did not run the app, the motion lab (shell/lab/motion/index.html exists) or any test.
- Did not read kit/src/popup.ts motion (grep shows no animation/transition in it; it only positions) or tactile.tsx beyond grep (swap logic only).
- Did not open marked.dev references; comparison to them is out of scope here.
