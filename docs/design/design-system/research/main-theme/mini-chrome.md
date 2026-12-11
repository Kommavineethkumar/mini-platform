# Mini default-theme shell chrome (MAIN checkout)

Root: /Users/vineeth-14679-t/Documents/Vinny/projects/mini-platform-channels/ui
Abbrev: S = shell/src/styles.css, SB = shell/src/sidebar.css, T = kit/src/tokens.css, N = shell/src/frame/native.css, AC = shell/src/frame/approvalCard.css, KAC = kit/src/parts/approvalCard.css.
"Default theme" = no pack / frame "classic" (frames/frames.css:1-3 says every frame rule is scoped `:not([data-frame="classic"])`). Light values shown first (T:24-), dark second (T:92-). Values are read from CSS, NOT measured in a browser (nothing was run).

## 0. Resolved tokens (T)
- Type: --fs-micro 10.5, meta 11, sm 12, body 13, title 14, lead 15, lg 16, head 20 px x --text-scale (T:223-228). Weights 400/500/600/700 (T:230). Font: -apple-system/Segoe UI/system-ui (T --sans, ~T:520s); tracking body -.004em, title -.011em, head -.022em. Many sites hard-code 11.5px, 12.5px, 13.5px, 650 weight (off-scale; see Inconsistencies).
- Radius: 2xs 2, xs 4, sm 6, md 8, lg 10, xl 12, 2xl 14, 3xl 16, round 50%, pill 999 (T:~300).
- Space: sp-05 2, 1 4, 15 6, 2 8, 25 10, 3 12, 35 14, 4 16, 5 20, 6 24 (T:324-327).
- Hit: --hit 28, --hit-sm 24, --hit-lg 34, --icon-hit 26, --row 28, --field-h 30, --menu-row 24; coarse pointer: 44/40/48/40/40/44/40 (T hit block). Compact density: 24 everywhere. data-targets=large: 44/40/48.
- Stroke: --bw 1, 1.5, 2, 3 px (T:301).
- Motion: --dur-fast 70ms, base 100, layout 140, enter 170, exit 100, slow 240 (T:312-315). --ease cubic-bezier(.2,.8,.2,1); --ease-pop (.3,1.2,.5,1); --ease-exit (.4,0,1,1); --e-glide (.45,0,.15,1); --t-glide 950ms; --t-press 90ms (T:316-320). The T:309 comment still says "fast 120ms, base 150, layout 280, entrance 400": stale vs the real values.
- Reduced motion: layout->1ms, enter/base->90ms (T:333-335).
- Light colour: --side #f2f2f3, --ground #fafafb, --raised #fff, --wash #f4f4f6, --ink #111216, --ink2 #24262d, --muted #545663, --faint #636572; hair .10/.16/.24 black; --hover .035, --sel .06, --press .065 black (T:24-30). --sel-strong .08, line .11.
- Dark: --side #111112, --ground #0c0c0e, --raised #18181b, --pop #1c1c20, --sheet #141417; hair .095/.145/.21 white; hover .045, sel .085, press .075 (T:92-101).
- Shadows light: --pill-shadow 0 0 0 .5px rgba(0,0,0,.18), 0 1px 1.5px rgba(0,0,0,.07), inset 0 1px 0 hl; --hover-shadow ...0 2px 6px .07; --card-shadow 0 0 0 .5px .16 + 0 1px 2px .06; --canvas-shadow 0 0 0 .5px .16 + 0 1px 3px .06; --pop-shadow 0 0 0 .5px .15, 0 2px 6px .05, 0 22px 56px -16px .26; --win-shadow ...0 4px 12px .05, 0 30px 70px -20px .28 (T:28-37). Dark swaps the .5px ring for a 1px white ring + deeper drops (T:99-105).
- Materials: --mat-thin rgba(250,250,252,.94) blur(14px) sat 1.5; --mat-regular .96 blur(16px) sat 1.6; --mat-chrome .97 blur(12px) sat 1.3; --mat-rim inset 0 1px 0 hl + inset 0 0 0 .5px rgba(255,255,255,.4) (T:38-45). Dark: rgba(20,20,23,.94/.96/.97).
- Accent: --sys-accent AccentColor / -apple-system-control-accent, fallback #007aff light / #0a84ff dark (T:429-454); --focus-ring = accent (T:432), clamped to oklch L<=.59 light / >=.6 dark (T:461-462). Focus is always a 2px solid ring (S uses `outline: 2px solid var(--focus-ring)` repeatedly).
- Agent colour #db660f (dark #ff7a45), agent-wash .10/.12 alpha; progress #2f6fe4.

## 1. Window / plane (S:15-16, S:531-552, N:24-50)
- .shell: fixed inset 0, --sbw 252px (rail 68, nosb 0), --band-h 48px, --seam-fade 24px (S:15-18). Background = linear-gradient(--shell-tint) over --shell-glass = color-mix(--side 64%, transparent) (S:536-537). Sidebar, top band and gutter are ONE plane; sidebar background transparent (SB:32).
- On macOS desktop (html.mini-vibrant, N:29-35) plane = --side at --vibrant-floor (88% light / 90% dark, T:27/94) over NSVisualEffectView; user transparency slider overrides (N:37-39). Reduce-transparency/Increase-contrast = solid --side (N:49-59).
- Stage (.main) = absolute, left --sbw, top --band-h; corner radius `--stage-r` 16px on top-left only (S:551). --pane-r 14px (S:536).
- Traffic-light room: 80x40 (S:9); rail/nosb top band pads left 80px (S:34).
- Tint washes (orange/green/blue .13-.16 alpha) apply to the whole plane (S:538-540).

## 2. Sidebar (SB)
- Width 252 (detents 212/252/300, SB:240), rail 68, safe-area padded (SB:28). Font 13px*scale, line-height 1.32, tracking --track-body, antialiased (SB:34-42). Drag band min-height max(48, hit+8) (SB:77).
- Item row .sb-item: min-height max(32, --row 28) = 32; margin 0 8px 1px; radius 7px (hard-coded, not on scale; SB:117). Title weight 450, selected 550 (SB:128-129). Icon/favicon wrapper (.sb-fw) size set in TSX (not read).
- States: hover bg --sb-fill = var(--hover) .035/.045 (SB:118); selected bg --sb-sel = --sel-strong .08 (dark .115) + shadow inset 1px --sel-strong-line + 0 1px 2px ink 5% (light) / inset 1px + top highlight (dark) (SB:19-20, 56, 119); pressed = extra --sb-fill2 wash layer (7.5% ink light / 9% dark) via linear-gradient on the button (SB:124); focus = 2px --focus-ring outline-offset -2px (SB:73); dragging = .lifting opacity .45 (SB:395), drop target before/after = 2px --sys-accent line, "into" = --sb-sel + inset 1.5px accent (SB:396-403).
- Pinned tiles .sb-pin (grid 4 cols gap 4): min-height max(40, hit) = 40, radius --r-lg 10, fill --sb-fill; hover --sb-fill2; :active scale(.97); selected as row (SB:97-101). The 28x28 .app-btn is radius --r-md 8; selected same recipe (SB:106-108). .app-btn.sb-pin radius 10 + 1px hairline at 55% (SB:109).
- Search pill: min-height 32, radius 9px (hard-coded), fill --sb-fill2 + inset 1px --sb-sep, hover fill3 + glass border; label 13px/450; kbd 11px radius xs (SB:91-94).
- Section header .sb-sechead: min-height 30, 11px/600, color label3; padding 8 16 0 (SB:159).
- Icon buttons .sb-ib: 26x26 (--icon-hit), radius --r-sm 6, hover --sb-fill2 (SB:87-88). Footer min-height 44 (SB:222). .sb-x 24x24 radius 6.
- Badges: .sb-badge 16px high, radius --r-md, 10px/600 text (SB:102); dot 7px; update badge 16px with -4px hit extension (SB:315-318) -> 24px target.
- Sheet (narrow window slide-over): inset 8px, radius --r-2xl 14, blur(18px) saturate(1.5) over --sb-ring 70%/--pop mix, --pop-shadow, anim sb-in 140ms translateX(-16px) (SB:266-270). Going solid under lifted overlays (SB:386-391).
- Rail: app-btn max(44,--hit-lg 34)=44 wide x max(36,28)=36 tall, radius 9px (SB:285).
- Resize grip: 11px wide at right:-5px; 1px line -> 3px accent when active; detent tick 7x28 accent (SB:230-245).
- Motion: hover transitions --dur-fast 70ms --ease; glide of width --dur-layout 140ms --e-glide (SB:249). Disclosure chevron uses --dur-base.

## 3. Top bar (S:24-72)
- .topband: left --sbw, height 48 (--band-h), padding 0 10px 0 6px (S:27: 0 var(--sp-25) 0 var(--sp-15)), gap 6, z 5, -webkit-app-region drag; buttons no-drag. Background none (plane shows).
- Title .tb-title: .a 13px/600 line-height 1.2; .b 11.5px (off-scale) muted (S:36-37). Crumb .phead.tb-crumb: app name 600/ink, with a ttl -> app 500/ink2; sub separator "·" faint (S:48-54).
- Icon buttons (kit .ib): 26x26, radius --r-sm 6, color --ink2; hover --fill2 (.055) (T:356, T:~514); .tb-layouts buttons: selected bg --sel + inset 1px --hair (S:59); hover over selected adds --hover layer (S:61); disabled .35 (S:62; off the --op-disabled .4 token). Focus 2px ring.
- Chip: .tb-chip hover agent 18% (S:69). Dot indicator 6px agent with 1.5px --ground ring (S:67). .conn pill 11.5px warn-wash radius pill (S:71).
- .tb-mode (layout modes) pill: min-height --hit-sm, radius pill, bg --hover, hover --press, focus 2px ring via box-shadow (S:388-390).

## 4. Island (S:74-116)
- .island: min-height --isl-h = max(30, --hit) (S:27), padding 0 13px (hard-coded), radius pill, bg --raised, shadow --pill-shadow, 12px (--fs-sm) text; hover --hover-shadow; transition shadow/bg --dur-fast (S:75, 78).
- .island-wrap (Mini + Voice split pill): same raised + pill-shadow + radius pill; hover hover-shadow (S:80-84). Voice half: padding 0 11px 0 10px, 12px/500 text, divider 1px --hair2 inset 8px (S:90-92). Mic live: 8px --danger dot pulsing mic-rec 1.4s (S:94-100).
- Idle ("rest"): transparent, inset 1px --hair2; hover/focus -> raised + pill-shadow; label grows max-width 0->96px over --dur-layout (S:102-106); whole centre .66 opacity idle (S:41).
- Expanded .island-card: width min(470, 100vw-24), radius --r-2xl 14, bg --mat-regular + blur(16px) sat 1.6, shadow --mat-rim + --pop-shadow, padding 12/12/12/14, z 31, animation isl-in --dur-layout 140ms --ease-pop scale .94->1 (S:107-108). Reduced motion -> fade (S:285).
- Run rows .isl-run min-height max(30,hit), radius --r-md, hover --hover with !important (S:113-114); .isl-need radius --r-lg agent-wash (S:115).

## 5. Panes and seams (S:118-212, S:554-579, kit T:359-360)
- Pane: bg --ground, radius --pane-r 14 (overrides the 11px at S:145 / T:359; S:556), shadow --canvas-shadow (0 0 0 .5px .16 + 0 1px 3px .06). Multi-pane: only focused keeps a shadow; others none (S:569); focused = 0 0 0 1px --hair3 + 0 1px 3px ink 6% (S:146). Corner rules: first/last get outer radii only, mid 0 (S:561-563), dock flattens (S:564-568); narrow (<=720) radius --r-lg 10 (S:478).
- Pane head .phead: min-height max(36,--hit) = 36, padding 0 6 0 12, gap 8, bottom 1px --hair, 12.5px (off-scale) (T:360); bg color-mix(--side 78%, --raised) (S:573); vibrant: --raised 38% transparent, no blur (N:42-46). .app 500/ink2, .ttl 600 (S:150-152). Icon colour ink2.
- Pane state: .lifting z50 --win-shadow, no transition; during drag siblings opacity .55 (S:156-157). Focus ring: ::after inset 0 box-shadow inset 2px --focus-ring (S:144), appears only on :focus-visible.
- Seam (.grip): 1px --line (.10 black) centred in an 11px track (margin -5), hit strip extended 7px each side (25px target, S:175-177); hover/focus/on -> --sys-accent and scaled 3x (transform scaleX(3) on 1px), 70ms ease; snapped -> --progress + 10px glow of 45% (S:178-181). Focus ring 2px inset (S:165).
- Pane switcher (narrow): height max(34, hit+4)=34 (44+4 touch), bg ink 6%, radius --r-lg 10, buttons radius 8px (lg - 2), selected = --raised + pill-shadow (S:129-140).
- Empty slot: dashed? NO - solid 1.5px --hair2 ring drawn with four inset shadows, radius --pane-r 14, centered content (S:194-202, 574-578). Drop zone .zone: 14->11px radius? (S:192 hard-codes 11px; not updated to --pane-r), progress wash + 1.5px progress ring, opacity .5/1 hot (S:192-193).

## 6. Command palette (S:214-250; shell/src/frame/palette.css)
- Scrim --scrim-dark rgba(20,20,22,.24) light / .5 dark, fade --dur-base (S:217). Palette: width min(740, 100vw-32), max-height min(520, 76dvh...), top max(14dvh, safe+12, traffic+8), radius --r-3xl 16, bg --sheet (#fff / #141417), shadow --pop-shadow, NO backdrop blur (unlike the island card which uses --mat-regular); animation pal-in --dur-layout 140ms --ease translateY(-6)+scale .98 (S:222-224).
- Head: padding 12 16, 1px --hair bottom; input 17px*scale (hard-coded 17px, not on the scale), letter-spacing -.012em (S:225-226). Item .pal-item min-height max(40, hit), radius --r-md 8, padding 6 10; title 13px, sub 11.5px mono muted; hover --hover; selected --sel (.06) (S:233-238). Section label 11px/600 muted (S:232). Footer 12px muted, 1px --hair top (S:239). Detail pane 320px, border-left --hair; hidden <=760 (S:231, 250).
- Hover is excluded on the selected row; no accent fill (unlike menus .mi:hover = accent fill).

## 7. Menus, dialogs, sheets (T:540-610 kit)
- Menu .mini-menu: padding 5, radius --r-md 8, bg --menu-bg = --mat-thin + blur(14px) sat 1.5, shadow --mat-rim + --pop-shadow, z70, anim mini-menu-in 70ms scale .97 (T:540-546, 433-434). Row .mi: min-height 24, padding 0 10 0 8, radius --r-xs 4, 13px; hover/focus = FULL accent fill + white text (T ~.mi:hover rule) -- NSMenu style; sep 1px --hair2 margin 4 10.
- Dialog .mini-dialog: radius --r-2xl 14, bg --sheet, --pop-shadow, top max(12dvh, traffic-clear), anim mini-pop 140ms; header title 15px/650, footer 1px --hair top on --wash 55%, buttons right; paddings hard-coded 18/16/20 and 12/16/20 px (T:593-603). Scrim --scrim-dark.
- Side sheet .mini-sheet: right 10 top 10 bottom 10, radius --r-xl 12 (differs from dialog 14), bg --sheet, --pop-shadow, anim 140ms.
- Seg control .mini-seg: radius --r-md, thumb radius --r-sm raised + pill-shadow, glides 140ms --ease; tabs .mini-tabs: 13px/500 muted->ink, 2px ink underline bar glides 140ms, hairline inset -1px --hair (T:608-631). Buttons .btn: min-height 28, radius 7px (hard-coded), pill bg + pill-shadow, 13px/500; primary = accent fill + inset top highlight; sm radius 6, lg radius 8, 34px (T:361-366).

## 8. Toasts (T:663-720)
- Stack bottom-right: right/bottom 16px (--toast-right/-bottom), width min(420, ...), z80; max 3, folded ones 10px lower & 5% smaller each (transform translateY(i*-10px) scale(1-i*.05)); fan out on hover; enter mini-rise --dur-layout; leave --dur-base --ease-exit.
- .mini-toast: min-height 44, padding 7 8 7 14, gap 10, radius --r-xl 12, bg --mat-thin + blur(14px), shadow --mat-rim + --pop-shadow, 13px text, lh 1.35, 2 line clamp; title 600 when detail present. Icon colour by kind: agent/needs --agent, ok --ok, warn/danger --danger (note: warn uses --danger, not --warn). Dismiss .tx 24x24.
- Plain toasts are pointer-transparent except their dismiss (S:258-259).

## 9. Approval cards
- Two implementations: shell-local .approval-card (AC:2, used by frame/ApprovalCard.tsx:175) and kit .mini-approval (KAC:10-). The shell one is the one rendered in Overlays.
- Shell card (AC:2-6): padding 12 12 12 15, gap 10, radius --r-lg 10, bg --raised, shadow --card-shadow, 3px risk bar absolutely at left (top/bottom 8, radius 2px) green --ok / --warn / --danger. 4 cells in a row, 2x2 under 520. Guest = 1.5px --private ring. Risk pill radius pill, 11px.
- Kit card (KAC:11-24): padding 12, radius --r-xl 12, risk edge = inset 2px left shadow in -ink colour (ok-ink/warn-ink/danger-ink), border-radius not clipped so the edge follows the curve; 2x2 cell grid inside a 1px --hair border radius --r-lg; badge/risk chips min-height 20, 10.5px/600 pill; title 14px/600; "because" has left 2px --accent border; verb buttons min-height --hit.
- No hover/press/selected state defined on the cards themselves; buttons use .btn states.

## 10. Lock screen (frame/LockScreen.tsx:19-27)
- All inline style. Full-screen fixed z1000, bg --ground-solid (#fafafb / #0c0c0e), padding 24, column width min(440,100%), gap 16; lock icon 30px muted; panel = kit .card with padding 18 (card = --raised + --card-shadow, radius from .card: --r-xl?, not read); widgets in LockWidgets (lockWidgets.css, not read). No blur/material and no entrance animation was found in this file.

## 11. Onboarding card, library, misc (S:289-385)
- .onb-card width 600, radius --r-2xl 14, --win-shadow, enter mini-rise 170ms; .onb-foot hairline top, wash 55%. .onb-mark 52px radius 14 with accent gradient + 6px 16px -6px accent shadow (S:311). .onb-app radius --r-xl, --card-shadow/--hover-shadow, selected 1.5px accent ring + 5% accent tint (S:318-320).
- .kind-chip pill, min-height --hit-sm; pressed = --ink-fill (black/white) (S:364-368). Lightbox hard-codes rgba(8,10,14,.78), #fff, rgba(255,255,255,.16) (S:374-385).

## Inconsistencies (file:line)
1. Radii off the token scale: 11px (S:145, S:192, T:359 pane base; overridden by 14px at S:556 but zone still 11); 7px for sidebar rows, sb-pilerow 9px, search pill 9px, rail buttons 9px, .btn 7px, sheet 7px upd-tip (SB:117,127,91,189,285,327; T:361). Sidebar row 7 vs pin 10 vs app-btn 8 vs .set nav row 7 (S:419) vs palette item 8 (S:233) vs menu row 4 (T:.mi) -- six radii for "a selectable row".
2. Sibling overlays differ: palette radius 16 solid --sheet no blur (S:223) vs island card radius 14 --mat-regular + blur (S:107) vs dialog 14 --sheet (T:593) vs side sheet 12 (T:602) vs toast 12 mat-thin. Same pop-shadow though.
3. Two approval cards with different radius (10 vs 12), edge treatment (3px bar vs 2px inset edge) and typography (AC:2 vs KAC:15-20).
4. Pane base 11px in kit tokens.css:359 and S:145 vs shell override 14px (S:556); zone/slot still reading 11 (S:192).
5. Off-scale font sizes: 11.5px (S:37,53,71,238,282,324,359,...), 12.5px (S:113,115,315,359; T:360), 13.5px (T:366), 17px palette input (S:226), 21px/10.5/9.5 in sidebar (SB:169,172,309); weight 650 (S:353,426; T dialog) and 450/550 in the sidebar (SB:93,128,129) are not in the 400/500/600/700 scale despite the token comment at T:229.
6. Hard-coded colours: lightbox rgba/#fff (S:374-385), win-close #c42b1c (S:593), upd-tip #1d1e24 fallback + rgba shadow (SB:327), dark .sb-th #2a2a2e (SB:196), .dark .mini-seg .thumb #26262b (T:~617), onb-mark rgba(255,255,255,.3) (S:311), box-shadows with rgba(0,0,0,..) at S:377, SB:327.
7. Ad-hoc shadows outside the token set: pane focus (S:146), grip snapped glow (S:179), sb-selshadow (SB:20), .sb-th (SB:195), .onb-mark (S:311), lightbox (S:377). The tokenised levels are pill, hover, card, canvas, pop, win only.
8. Hit sizes: topband icon 26 (--icon-hit) vs pin 40 vs sidebar row 32 vs app-btn 28 vs sb-x/.sb-ib 24/26 vs island 30 vs palette item 40 vs menu row 24 vs rail 44x36; .tb-layouts disabled .35 vs --op-disabled .4 (S:62) and .mi:disabled .4/ .btn:disabled .45 (T) -- three different disabled opacities.
9. Hover grammar differs by surface: menus = full accent fill + white text (T .mi:hover), palette/sidebar/pane-switch = neutral --hover wash, toolbar = --fill2. Selected: --sel (.06) vs --sel-strong (.08) + rim (sidebar) vs --raised + pill-shadow (seg, pane switch).
10. Motion: hover transitions are 70ms (--dur-fast) and panel enters 140ms; the stale comment at T:309 says 120/150/280/400. Sidebar and panes glide at --dur-layout 140ms --e-glide (S:184, SB:249) while --t-glide is 950ms (unused here). Several literals: .grip::before background .2s (frames.css, frame only), mic-rec 1.4s, mini-breathe 2.2s, mini-sweep 1.4s are literal, not tokens.
11. Toast .warn uses --danger not --warn (T:~694-696). z-index literals 30/31/44/45/60/61/70/80/1000/3000/2147483000 (no scale); lightbox z 3000 over lock screen 1000.
12. .island padding 13px, .voice 11px, tb-layouts etc. hard-code non-token paddings (S:75, 90).
13. Palette has no backdrop blur while the island card and toasts do; on a vibrancy macOS window the palette is solid --sheet over scrim (S:223).

## Not verified / not read
- Exact font sizing of sidebar icons (set in TSX), LockWidgets css, .card class, browserBand tab strip details (bb-pill 28px high, radius --r-md, inset 1px --hair; browserBand.css:8-12 only), launcher.css, liquid.css, native pack frames. No rendering or measurement done; all values are CSS declarations. Only the first part of T (1-330, 355-372, 505-720) was read; the .card definition and ~T:720-1068 (menu/popover variants, forms) were not.
