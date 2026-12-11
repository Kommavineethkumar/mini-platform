# Mini kit controls and overlays: visual spec, states, motion

Root: /Users/vineeth-14679-t/Documents/Vinny/projects/mini-platform-channels/ui/kit/src (abbrev. `K/`). Light theme values quoted (dark overrides exist at tokens.css ~L95-99; not audited).
Most base control CSS lives in `K/tokens.css`, not controls.css (controls.css is only range/number/date/color/file/select baseline).

## 0. Tokens that drive everything (tokens.css)
- Durations L312: fast 70ms, base 100ms, layout 140ms, enter 170ms, exit 100ms; slow 240ms (L315). The comment at L308-310 says "120/150/280/400ms" and is stale: real values are much shorter.
- Easing L316: `--ease` cubic-bezier(.2,.8,.2,1); `--ease-pop` (.3,1.2,.5,1) (only overshoot, used by checkbox tick); `--ease-exit` (.4,0,1,1). Press L320: `--t-press` 90ms, `--t-release` = base 100ms, `--e-press` = --ease.
- Radii L238: xs 4, sm 6, md 8, lg 10, xl 12, 2xl 14; round 50%, pill 999.
- Hit sizes (fine pointer) L246: --hit 28, --hit-sm 24, --hit-lg 34, --icon-hit 26, --field-h 30, --menu-row 24, --seg-h 24. Coarse/non-fine L265/267: 44/40/48/40/44/40/40, field font >=16px. Compact density L271: 24/24/28/24/26.
- Type L223-225: micro 10.5, meta 11, sm 12, body 13, title 14, lead 15, head 20 px x --text-scale. Weights 400/500/600/700.
- Washes L31: --hover .035, --press .065, --sel .06, --fill2 .055 (black alpha, light). Shadows L33-35: --pill-shadow `0 0 0 .5px .18, 0 1px 1.5px .07, inset 0 1px 0 highlight`; --hover-shadow `0 0 0 .5px .16, 0 2px 6px .07, inset highlight`; --pop-shadow `0 0 0 .5px .15, 0 2px 6px .05, 0 22px 56px -16px .26`.
- Motion levels: `data-motion=reduced` (L333) sets layout 1ms, enter/base 90ms (fast stays 70ms); `data-motion-off` (motion.css L15) sets every duration + --t-press to 1ms and kills all animation/transition durations (motion.css L17). Three levels: full / reduced / off (motion.ts L7-9). Reduced also stops loops, removes press scale (tokens.css L~725), turns dialog/sheet/menu/toast keyframes into plain fades (L~733).
- Focus ring: `--focus-ring` = system accent (AccentColor on macOS), 2px solid, offset 2px outside (tokens.css L777-779); inset (-1/-2px) for rows/tabs/segments.

## 1. Buttons (.btn) , tokens.css L362-368, 401-405, 514-518
- Spec: min-height 28 (sm 24, lg 34), padding 0 12 (sm 9, lg 16), radius 7px hard-coded (sm r-sm 6, lg r-md 8), 13px/500, gap 6. Fill `--pill` (white) + `--pill-shadow` (0.5px ring + 1.5px drop + inset top highlight). primary: `--accent-fill`, white ink, inset top highlight + .5px ring + 1/2px shadow. ghost: transparent, no shadow. danger: `--danger-wash` + `--danger-ink`.
- Hover: default gets `--hover-shadow` (lift, no fill change); primary `filter:brightness(1.07)` + 2/6px shadow; ghost `--hover` fill; danger 16% danger mix.
- Pressed: `transform:scale(.97)` (L405), primary brightness(.92), danger .96. Default/ghost have no color change on press, only scale. Reduced motion removes the scale.
- Focus-visible L777: 2px ring, offset 2. Disabled L368: opacity .45 (no cursor change).
- Transition L514: transform (release 100ms, press 90ms via L515), background-color / box-shadow / color / filter 70ms, all `--ease`. Good: nothing snaps.
- Loading: NO loading state on Button (no prop, no CSS); Spinner is separate (components.tsx L358).
- Sub-variants: LinkButton `.btn.mini-linkbtn` (parts/linkButton.css L7-70): transparent, underline, hover thickens underline (`--bw-md`), press = opacity `--op-strong`, transition 70ms color/underline/opacity (L26). Toolbar buttons (parts/toolbar.css) reuse .ib/.btn; on-state `--sel` (L44-45), aria-disabled keeps focus.

## 2. Icon buttons (.ib / IconButton) , tokens.css L356, 406, 411-415, 519
- Spec: 26x26 (--icon-hit), radius 6, transparent, ink2 -> `.mini-ib` muted (L411); icon 16px. Hover: `--fill2` (L519) wins over `--hover` (L406) so effective hover is the .055 fill and ink goes to --ink. Pressed: scale(.97) + same transition as .btn. Active/"on" (`data-active`): `--sel` fill + inset 1px hairline (L413); hover on top adds a --hover gradient (L414, background-image: not animatable, snaps). Disabled .4.
- IconSwapButton (tactile.css L11-22): hover --hover, active `--press` + scale(.96), icon swap = scale .25->1 + opacity + blur(4px->0) over `--mk-swap-dur` 160ms cubic-bezier(.2,0,0,1). Best-crafted control in the kit.
- Tooltip = native `title` attribute (components.tsx L60). No kit tooltip component (grep: none in kit). Native title has OS delay and no animation.

## 3. Inputs / fields (.inp), tokens.css L372-374, 419; controls.css L12-43
- Spec: height 30 (44 coarse), min-height from line-height, radius 8, bg `--field` white, no border: `0 0 0 .5px --hair3` + inset `0 1px 1px .03`; padding 0 10; 13px; placeholder --muted (controls.css L28; tokens L374 says --faint but is overridden).
- Hover L31: ring becomes `0 0 0 1px --hair3`. Focus L419: `0 0 0 2px --focus-ring` (ring replaces hairline; no outline). Invalid L33: 1.5px danger ring; invalid+focus L34: back to focus ring (error color lost while focused). Disabled L32: opacity .55, not-allowed.
- Transition L372: box-shadow 70ms --ease only. Fine. Note: the Field component sets invalid ring + opacity inline (components.tsx L226-227), which defeats the CSS hover/focus (inline box-shadow beats `.inp:focus`; the focus ring is therefore lost on an invalid Field, and disabled opacity is inline too). I read this, did not run it.
- Select: custom chevron from two gradients (controls.css L12-24), hover darkens chevron muted->ink with no transition (snap, L22-24).
- Textarea: no resize, thin themed scrollbar off-mac (L36-43). NumberField steppers (L82-85): 24px buttons, hover `--hover`, focus inset ring; background-color change has NO transition (snap, L82-83).
- Date/time (L88-126): native pickers re-skinned, field focus uses --accent-fill highlight (L108); picker icon hover color snaps (L125).
- CodeInput cell (flow.css L26-33): 52h, radius 8, inset 1px hair2; focus outline 2px offset 1; valid/invalid states change ring+wash with NO transition (snap, L32-33); shake keyframe 140ms (L38).

## 4. Segmented control (.mini-seg) , tokens.css L610-619; components.tsx L140-161
- Spec: track radius 8, padding 2, gap 2, fill `--fill2`; buttons min-height 24 (40 coarse), radius 6, 12px/500, muted -> ink on hover/selected. Sliding thumb: `--raised` + `--pill-shadow` (dark: #26262b, L618). Thumb animates transform+width 140ms --ease (L617); first render has transition off (L619). Label color transitions 70ms (L612).
- States: hover = color only (L613, no bg); pressed: only global `[role=tab]:active` which shortens the transition (L515) but has NO visual press (no scale/wash) , lacking pressed state. Focus: inset ring offset -1 (L615). Disabled: none defined for segments. Reduced/off: thumb transition none (L868/871).
- Tabs (.mini-tabs, L621-632): text tabs 13px/500, gap 18, padding 8px 1px; underline `.bar` 2px --ink slides transform/width 140ms (L631); color transition 70ms. Pressed: none. Focus inset ring offset -2. Overflow fade mask (L624-626).
- Another segmented flavor `.mk-effort-model` (tactile.css L11x): hover --hover, active scale(.98), selected raised + pill-shadow, transition includes transform (has pressed).

## 5. Switch / Toggle , components.tsx L84-91; tokens.css L525-532, 778, 868-871
- Spec: 30x18 (content-box), radius 9, thumb 14px white with `0 0 0 .5px + 0 1px 2px` shadow at left 2/top 2. Off: `--fill2` + inset 1px --hair. ON FILL IS `--ok` (green), not the accent (L87). Thumb travels translateX(12px).
- Transition (inline, L87-88): track background-color `--dur-base` 100ms, thumb transform 100ms --ease. Thumb has no overshoot/stretch and no squish on press.
- Hover L525: --sel wash via background-image (!important); on: brightness(.9) (L530). Pressed L527: --press + --sel layers; on: brightness(.8) (L532).
- FLAG: hover/press are `background-image` gradient swaps and `filter`, none transition-able in the inline `transition: background-color` , they snap. The inline shorthand also overrides the global `[role=switch]` transition list (tokens L514), so `filter`/`box-shadow` get no transition here. Disabled: opacity .45. Focus ring offset 2 (L778). Hit area grown by ::before to --hit-sm (controls.css L159), coarse -13/-8px (L160).

## 6. Checkbox / radio , components.tsx L93-116; motion.css L25-30
- Box 16x16, checkbox radius 4 (r-xs), radio round; unchecked inset 1.5px --hair3; checked checkbox bg --accent + --on-accent check icon 11px; radio inset 5px --accent ring (dot made via inset shadow). Transition: checkbox bg+shadow 70ms (L99), radio box-shadow 100ms (L111, inset 5px animates smoothly). Check pops mini-tick scale .5->1 100ms --ease-pop only after first user change (motion.css L25-28).
- FLAG no hover state and no pressed state for checkbox/radio (grep found no `.mini-check:hover/:active`, `.mini-radio:hover/:active`). Disabled via inline opacity .5 on checkbox (L97); Radio has no disabled prop at all (L107). Focus: ring on the box, offset 2 (tokens L779). Native range/checkbox baseline uses accent-color (controls.css L8).
- Checkbox has no indeterminate state.

## 7. Slider (.mini-range) , controls.css L45-70
- Track 4px radius 2, fill --accent to `--p`, rest --faint (webkit gradient; no transition so it follows pointer directly). Thumb 16px circle --accent with ring `0 0 0 2px --raised, 0 0 0 3px --faint, 0 1px 3px .25`. Hit height --hit-sm.
- Hover (webkit only, L65): thumb scale(1.12), transition box-shadow+transform 70ms. FLAG no :active/pressed style for the thumb. Firefox thumb has no transition/hover (L61-64). Focus-visible: ring thickens to `0 0 0 4.5px --focus-ring`. Disabled .45; invalid thumb --danger.
- Hardcoded px (4px/16px) and rgba(0,0,0,.25) marked style-ok.

## 8. Stepper
- Number stepper (NumberField): see section 3. Process Stepper (flow.css L52-95): marks 20px circles, done = --ok-wash + ok ink ring, current = --ink-fill; connectors 1px. NO transitions at all between states (flow.css has no `transition`): done/current changes snap.

## 9. List rows
- `.row` (tokens L357, 415, 533): min-height --row, radius 6, hover --hover, transition background-color 70ms; no pressed (only SubNav-like settings nav in shell/src/styles.css L424 adds `:active --press`). Selected SubNav row uses --info-wash + accent text inline (components.tsx L~495).
- ListRow (parts/listRow.css): radius 6, hover --hover (L55), active --press (L56), selected --sel, selected+hover --sel-strong (L58); transition background-color 70ms (L19); actions fade in on hover 70ms (L40). Focus inset ring --bw-strong. Disabled op-disabled. Best-covered states.
- Table rows (.tbl): hover --hover on td (L416), NO transition (snap); keyboard focus-visible inset ring + --sel (keyboard.css L6-7).
- Menu item `.mi` (tokens L557-577): 24px (40 coarse), radius 4, 8/10 padding, 13px. Hover/focus = solid --accent-fill with white ink (NSMenu style, L572) , instant, NO transition and NO pressed state (by design, mac-native). Disabled .4. data-keys hides hover highlight while keyboard navigating.

## 10. Menus / popovers
- `.mini-menu` L543-545: padding 5, radius 8, `--mat-thin` rgba(250,250,252,.94) + blur(14px) saturate(1.5), `--mat-rim` + `--pop-shadow`, z 70. Enter: `mini-menu-in` scale(.97) translateY(-2px) -> none, 70ms --ease (L545/L~558), transform-origin computed from click point (components.tsx L269). Exit: fade copy (exit.ts, motion.css L20). Reduced: fade only. Separator 1px --hair2 margin 4/10 (L580).
- Popover shares PopoverBody (components.tsx L170-270): focus in/out, arrow keys, backdrop, popup manager (popup.ts) closes on Esc/outside/blur/resize/navigation/other menu. Opacity 0 until measured (`data-ready`, L~560).
- MetricExplainer pop (tactile.css mk-pop 160ms, scale .96, radius 12, bg --pop). Listbox = Popover role=listbox (components.tsx L303).
- Materials turn opaque under reduced transparency/contrast (tokens L~740-760).

## 11. Dialogs and sheets , tokens.css L587-606; components.tsx L728-835
- Scrim `--scrim-dark`, fade 100ms (L587). Dialog: fixed, top max(12dvh, traffic-clear), radius 14, bg --sheet, --pop-shadow, max-height 76dvh, animation `mini-pop` translateX(-50%) scale(.97) -> 1 + fade 140ms --ease (L593; no translateY, grows from center-top). Exit shrinks to .97 (motion.css L19). Header 18/16/0/20 padding, title lead 15px/650; footer buttons right-aligned gap 8, top hairline, wash bg. Mobile uses mini-pop-c (L805).
- Sheet: right-docked inset 10px, radius 12, slides from `translateX(100%+16px)` over 140ms --ease (L601-602, keyframe L344); exits same edge (motion.css L22); bottom on <=560px. Scroll fade masks 28px (L603-605).
- Focus: auto-focuses first body field, else primary footer button (components.tsx L736); trap + Esc.

## 12. Toasts , tokens.css L664-713; toasts.tsx
- 44px min-height, padding 7/8/7/14, radius 12, --mat-thin material + rim + pop-shadow, 13px. Stack up to 3: each behind is 10px lower and 5% smaller (L683); fans out on hover/focus; transform 140ms, opacity 100ms --ease (L682). Enter `mini-rise` translateY(12px) scale(.98) 140ms (L689 area). Leave 100ms with --ease-exit (L708). Optional countdown bar 2px, linear (L717-724). Drag-dismiss (`.dragging` no transition). Stack yields to menus with 70ms fade.

## 13. Badges, chips, status
- `.chip` (tokens L369) 22px, radius 6, --fill2, 11.5px; NO transition on raw .chip.
- Kit Chip `.mini-chip` (parts/chip.css): min-height --hit-sm (24), radius 6, 12px/500; tones use wash/ink pairs (L24-29). Hover = --sel gradient overlay, press adds --press (L35-36); on = --ink-fill with check (L40). Transition lists `background-color` but hover/press use `background-image` gradients, which cannot interpolate: hover/press snap on chips (chip.css L12 vs L35-36; same pattern in tokens.css L523-524 for raw chips). Pressed-on: opacity. Focus inset ring. × target is full hit-sm.
- Pill (components.tsx L66): inline-styled, radius pill, 11px/600, `KIND` wash/ink; no states. Badge L77: 11px, radius 6. Toolbar badge (toolbar.css L53-63): pill, --badge-red, 10.5px/600, dot variant. ConnectionPill (flow.css L6-21): wash by state, spinner anim 1.1s linear; state changes snap (no transition).
- Kbd `.kbd` L370: 11px, inset 1px hair2, radius 4.

## 14. Progress / spinners / skeletons
- Spinner (components.tsx L358): 11px default, 1.6px ring --hair2, top --agent (orange), `mini-spin` 800ms linear (tokens L346-347). Reduced: stops and shows static hair2 ring (L~726).
- ProgressLine `.mini-pline` 2px (tokens L661-662): scaleX transition 140ms --ease; indeterminate 1.3s slide. StepsBar/SegBar/Bars are inline styled (components.tsx L373-412; not audited for transitions). Widget ring arc transition 100ms (widgets.css L135).
- Skeleton `.mini-skel` (tokens L636-641): --fill2 with 1.4s linear shimmer sweep, stops on reduced. Widget skeleton `wv-skel` 1.4s linear (widgets.css L189).
- Agent presence: Thinking dots 1.2s, Breath 2.2s, Shimmer text 2.4s, NeedsRing pulse 1.8s (tokens L646-660), all disabled under reduced.

## 15. Avatars
- Avatar (components.tsx L340): circle, default 24px, hashed color from 7-color palette (L318) with computed black/white ink (avatarInk), initials at 0.42*size/600. Static: no hover, no ring, no status dot, no presence ring in kit Avatar. Peer chips/Doorway (doorway.css) add bloom ring 900ms, count roll 320ms, "away" line 6s; ghost = hollow ring.

## 16. Widgets (widgets.css) and zoom (zoom.css)
- Widget slab: radius 20 (24 for l/xl), glass `--wg-fill` + backdrop filter, rim ::after; no hover/press on the card itself. Rows `button.wv-row:hover` --hover with no transition (L93); `.wv-act` hover --sel no transition (L110); `.wv-state button:hover` snaps (L187). Ring arc transitions 100ms (L135).
- Zoom (zoom.css): new words fade+accent tint 170ms; `.zoom-link` uses cursor:pointer (L14), the only pointer cursor spotted (rest of kit uses default cursor, native feel); underline hover snaps (L15).

## 17. Flags: snaps (no transition) and missing pressed states
Snaps on state change:
- tokens.css L22-24 select chevron color on hover; L416 `.tbl` row hover; L572 `.mi` hover (intentional NSMenu).
- chip.css L35-36 + tokens.css L523-524: chip hover/press via background-image.
- tokens.css L525-532 + components.tsx L87: switch hover/press (gradient + filter) under an inline transition that only lists background-color.
- tokens.css L413-414: IconButton active+hover gradient overlay.
- controls.css L82-83 NumberField step buttons; L125 picker icon hover.
- flow.css L32-33 CodeInput valid/invalid; whole Stepper (L57-63); ConnectionPill (L13-21).
- widgets.css L93, L110, L187.
- zoom.css L15 link underline.
Pressed state missing:
- Checkbox, Radio (no hover either), Segmented buttons, Tabs, .row, .tbl rows, .mi, .card (has transition L417 but no hover/active rule exists; clickable Card shows only selection ring inline, components.tsx L~430), range thumb (:active), Pill/Badge n/a, Avatar n/a, Card, widget rows, .wv-act, code cells, Field/Select (no press, expected).
Has strong pressed: .btn/.ib scale .97, IconSwap scale .96, mk-effort-model .98, ListRow --press, LinkButton opacity.

## 18. Inconsistencies worth noting for a "marked.dev-grade" pass
- Two press systems: scale(.97) on .btn/.ib vs scale .96/.98 on mk-* vs opacity on link/chip-on vs wash on list rows.
- Radii hard-coded 7px on .btn (tokens L362) between sm 6 and md 8; widgets 9px/15px/20px/24px.
- Toggle ON is green --ok, not accent; checkbox/radio use --accent; chip-on uses --ink-fill. Three "on" colors.
- Durations are short (70-140ms) and a single easing; the only spring/overshoot is the checkbox tick (--ease-pop). Dialog/sheet at 140ms is fast relative to desktop-native feel (macOS sheets ~250-350ms), unverified against marked.dev (not examined).
- Tooltips: only native `title`. Shell has custom update tooltip tokens (--upd-tip tokens L53, sidebar.css L512/532 comments) not read in detail.

## Not verified / limits
- Dark and named theme-pack overrides, shell-level CSS (styles.css, sidebar.css), tactile.tsx logic, widgets.tsx, collab/live/botAvatar, and Dialog/Sheet scroll-cue code were not read in full. No rendering was done; all measures are from source. Line numbers for tokens.css L557-577, L633-724 are approximate (+/-3).
