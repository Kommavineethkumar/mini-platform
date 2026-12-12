# Vision design language vs shipped tokens

Sources: `docs/design/mini-vision/canvas/project/system/Tokens.dc.html` and `Components.dc.html` (canvas), `hub.css` (the `:root` that `language.html` renders with, and the only place vision dark values exist), `language.html`, `screens/mini-ui.css` + `screens.css` + `frame.js`, `CRITIQUE.md`, and `ui/kit/src/tokens.css` (shipped).
Owner direction: the shipped product must replicate the vision, so vision values win. Rows marked **UNCONFIRMED** I could not verify. See "Coverage" at the end.

## 1. Which token set is authoritative

There are **three** vision-side value sets, not two:

| Set | Where | What it holds |
|---|---|---|
| A. Canvas | `Tokens.dc.html` | Light values only, a type scale, radii, spacing and one motion curve at 360ms. It says "Dark values are the same names, redefined", but defines no dark values itself. |
| B. Hub CSS | `hub.css` `:root` (used by `language.html` and the hub pages) | The same light values as A, written with `light-dark(light, dark)`, so it is the only source of vision **dark** values. |
| C. Screens copy | `screens/mini-ui.css` (copy of the shipped CSS at commit 24589caa, 2026-12-04) | Shipped-style tokens. |

**What the 99 screens render with: C.**
- All 100 files in `screens/` (99 numbered screens plus `_template.html`) link `mini-ui.css` and `screens.css` and load `frame.js`.
- No screen file contains the canvas hexes `#141418`, `#f6f6f7`, `#b4480a`, `#5d5f6c`, `#3a3b44`, `#ececef`, `#b3261e` or `#6a45c9` (0 files each).
- `#2f6fe4` appears in 2 files and `#146c37` in 1. These are shipped values: `--progress` is `#2f6fe4` and `--ok-ink` is `#146c37`.
- The shipped hexes `#111216`, `#007aff`, `#545663`, `#db660f`, `#fafafb` and `#cc292e` appear in 1 to 3 files each, mostly inside `mini-ui.css`.
- `mini-ui.css` sets body to `font-size: var(--fs-body)`, which is 13px. The 14px body size from the canvas appears in no screen.
- Almost every screen is light. Only `33-quick-style.html` sets `theme: "dark"`. `frame.js` defaults to light, and `?theme=dark` toggles the `.dark` class.
- `data-material="liquid"` appears in 0 screens. `88-materials`, `17-settings-look` and `89-access` use inline `data-mat` / `data-look` previews.
- Inline `:root` / `.dark` custom properties appear in 17 screens. They are local layout vars, except `89-access`, which sets `--ink`, `--ground`, `--muted` and `--hair` to `#000` / `#fff` to simulate high contrast.

**What the owner has actually seen.** Screens show set C (shipped colours, 13px type, a 120/150/280/400/160ms motion copy). The hub pages (`language.html`, `index.html` and the others) and the canvas show sets A/B (14–15px type, 360ms motion, bluer greys). Both are "the vision" to the owner.

**Recommendation.** Treat B (`hub.css`, which equals A in light) as the token authority for colour, because it is the only one with both light and dark values. Treat `language.html` as the authority for motion and materials. Treat the screens as authority for layout only, since their values are the old shipped ones. Owner decision D1 below.

### Every value where A/B and the screens' copy C differ
C equals the current shipped `tokens.css` for every colour, type, radius and shadow value that exists in both, so every row in section 2 marked "different" is also a difference between the screens and the vision. The screens' copy differs from shipped tokens only in the 9 values listed in section 1b.

## 1b. Exact diff: `screens/mini-ui.css` custom properties vs current `tokens.css`

Method: a parsed diff of every custom property, keyed by selector path plus name. The copy declares 623 properties and `tokens.css` declares 470.

**Changed (9). The screens' copy is on the left, shipped on the right.**

| Token | Screens copy | Shipped |
|---|---|---|
| `--mat-thin-filter` | blur(26px) saturate(1.7) | blur(14px) saturate(1.5) |
| `--mat-regular-filter` | blur(30px) saturate(1.8) | blur(16px) saturate(1.6) |
| `--mat-chrome-filter` | blur(20px) saturate(1.4) | blur(12px) saturate(1.3) |
| `--ns-glass-filter` | blur(28px) saturate(1.5) | blur(16px) saturate(1.4) |
| `--dur-fast` | 120ms | 70ms |
| `--dur-base` | 150ms | 100ms |
| `--dur-layout` | 280ms | 140ms |
| `--dur-enter` | 400ms | 170ms |
| `--dur-exit` | 160ms | 100ms |

(Shipped `--blur` is `blur(26px) saturate(1.7)`; this value is not in the changed set, and the copy's value for it was not checked.)

**Added in shipped (not in the copy), 19 distinct names (32 declarations):**
`--warn`, `--info`, `--info-ink`, `--info-wash`, `--conn-live`, `--conn-wait`, `--conn-down`, `--conn-idle`, `--ease-in-out`, `--sp-1/2/3/4/5/6/8/10/12`, `--code-cell-w`, `--code-cell-h`.
So the copy has no spacing scale and no `--warn`, which makes the screens' amber/orange rely on `--agent` or hard-coded values.

**In the copy only (185 declarations in 71 selector blocks).** They come from the full shell CSS in `mini-ui.css`, not from `tokens.css`. They are shell-scoped (`.wg`/`.wg-themed` widget tokens, `--sb-*` sidebar, `--shell-*`, `--lg-*`, `--stage-r`, `--pane-r`, `--isl-h`, `--band-h`, `--dock-h`, `--canvas-recess` and others), so they are not removals from the token file.

## 2. Target scales (vision value / shipped / status)

Shipped colour names are the nearest equivalents. The vision uses different names, so "different" often means "different value under a different name".

### 2a. Colour, light (A/B) and dark (B)

| Vision token | Light | Dark | Shipped token | Shipped light / dark | Status |
|---|---|---|---|---|---|
| bg | #f6f6f7 | #111114 | `--ground` | #fafafb / #0c0c0e | different |
| surface | #ffffff | #1a1a1e | `--raised` | #ffffff / #18181b | light same, dark different |
| surface-2 | #f0f0f2 | #222227 | `--wash` | #f4f4f6 / #121215 | different |
| win-bg | #fbfbfc | #1e1f24 | `--raised2` | #fbfbfc / #1d1d21 | light same, dark different |
| win-bar | #ececef | #2a2b31 | `--desk` / `--side` | #e9e9ea, #f2f2f3 / #050505, #111112 | different |
| ink | #141418 | #ededf0 | `--ink` | #111216 / #f5f5f7 | different |
| ink-2 | #3a3b44 | #c4c5cd | `--ink2` | #24262d / #e4e4ea | different |
| muted | #5d5f6c (5.9:1 on bg) | #9496a3 | `--muted` | #545663 / #b0b0bc | different |
| (none) | – | – | `--faint` | #636572 / #868693 | missing in vision |
| hair | rgba(0,0,0,.10) | rgba(255,255,255,.11) | `--hair` | rgba(0,0,0,.10) / rgba(255,255,255,.095) | light same, dark different |
| hair-2 | rgba(0,0,0,.18) | rgba(255,255,255,.2) | `--hair2` | rgba(0,0,0,.16) / rgba(255,255,255,.145) | different |
| accent | #2f6fe4 (white text 4.6:1) | #6ea0ff | `--accent` = `--sys-accent` | #007aff / #0a84ff (or the OS accent) | different (see note) |
| on-accent | #fff | #0b1020 | `--on-accent` | #ffffff / #ffffff | dark different |
| accent-wash | rgba(47,111,228,.10) | rgba(110,160,255,.14) | `--progress-wash` | rgba(47,111,228,.10) / rgba(108,152,248,.13) | light same, dark different |
| wild / agent hand | #b4480a | #ffa766 | `--agent` | #db660f / #ff7a45 | different |
| wild-wash | rgba(219,102,15,.12) | rgba(255,167,102,.14) | `--agent-wash` | rgba(219,102,15,.10) / rgba(255,122,69,.12) | different |
| wild-tag (magenta) | #a3157a | #ff8fd6 | – | – | missing |
| wild-tag-wash | rgba(190,30,150,.12) | rgba(255,120,210,.16) | – | – | missing |
| ground (grounded) | #2b6cb0 | #6aa8ff | – | – | missing, and the name collides with shipped `--ground` (page background) |
| ground-ink (ok) | #146c37 | #6fd9a0 | `--ok-ink` | #146c37 / #6ee79a | light same, dark different |
| ground-wash | rgba(23,133,66,.11) | rgba(80,200,130,.14) | `--ok-wash` | rgba(23,133,66,.10) / rgba(74,222,128,.11) | different |
| sensitive | #b45309 (on #fdf1d8) | – | `--warn-ink` / `--warn` | #7f5300, #a87000 / #f2c14e | different |
| guest agent | #6a45c9 (Tokens.dc) | – | `--private` | #7047d6 / #a98bff | different |
| guest (language.html) | #6d4fd6 | #b9a2ff | `--private` | as above | different, and conflicts with the vision's own Tokens.dc value |
| guest-wash | rgba(109,79,214,.12) | rgba(185,162,255,.16) | `--private-wash` | rgba(112,71,214,.10) / rgba(169,139,255,.13) | different |
| amber (waiting for you) | #9a5b00 | #f2b84b | `--warn` | #a87000 / #f2c14e | different |
| amber-wash | rgba(200,130,0,.14) | rgba(242,184,75,.16) | `--warn-wash` | rgba(196,140,0,.14) / rgba(242,193,78,.11) | different |
| danger | #b3261e (Tokens.dc) | – | `--danger` | #cc292e / #ff706b | different |
| bad (language.html) | #c4302b | #ff8a80 | `--danger` | as above | different, and conflicts with the vision's own Tokens.dc value |
| bad-wash | rgba(196,48,43,.10) | rgba(255,138,128,.14) | `--danger-wash` | rgba(204,41,46,.09) / rgba(255,112,107,.11) | different |
| pane well | #e6e7ec | – | – (nearest `--wash`) | – | missing |
| stage-a / b / c | #cfd9f2 / #f3d9e6 / #d9eee4 | #1c2440 / #3a2340 / #17352f | – | – | missing (hub-page stage backdrops, probably not product tokens; UNCONFIRMED) |

Notes:
- Vision accent `#2f6fe4` is shipped `--progress`. The shipped `--accent` follows the OS accent (`#007aff` default). The vision has one fixed blue and has no OS-accent mechanism, so "accent" and "progress" are the same colour in the vision.
- The vision has no `--sel`, `--hover`, `--press`, `--fill`, `--highlight`, `--scrim`, `--term-*`, `--peer-*`, `--mark`, `--bot-*` or `--conn-*` tokens in the files I read. UNCONFIRMED for `Components.dc.html`.
- The vision defines internal conflicts for guest and danger (Tokens.dc vs language.html). `CRITIQUE.md` §6 item 1 adds a third: `command.html` uses `--c-agent` violet `#6a45e8`.

### 2b. Type

| Vision | Value | Shipped | Status |
|---|---|---|---|
| Display | 56 / 1.2, -.035em, 700 | – | missing |
| Title | 32px, -.03em, 700 | `--fs-head` 20px / 650 | different |
| Heading | 20px, -.02em, 700 | `--fs-head` 20px, tracking -.022em, weight 650 | size same, weight and tracking different |
| Body strong | 15 / 1.5, 600 | `--fs-lead` 15px (lh 1.25 `--lh-tight`) | size same, lh different |
| Body | 14 / 1.5, 400 | `--fs-body` 13px, `--lh` 1.45 | different |
| Small | 12.5 / 1.4, never below 11 | `--fs-sm` 12px, `--fs-meta` 11px, `--fs-micro` 10.5px | different |
| Label | mono 11, uppercase, .08em | no equivalent token | missing |
| Mono | 13px | `--mono` (family only; no size) | different |
| Family, sans | -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI Variable", "Segoe UI", system-ui, sans-serif | `--sans`: "Google Sans", "Product Sans", -apple-system, … | different |
| Family, mono | ui-monospace, "SF Mono", "Cascadia Code", Menlo, monospace | "Google Sans Code", ui-monospace, "SF Mono", … | different |
| Hub page body | 15px / 1.55 | – | – (hub chrome, not product) |
| Shipped-only | – | `--fs-title` 14px, `--text-scale`, `--font-features`, `--track-*` | missing in vision |

Vision Tokens.dc type sizes do not scale with an in-app text-scale setting. Shipped scales them all with `--text-scale`.

### 2c. Spacing

| Vision | Value | Shipped | Status |
|---|---|---|---|
| icon gap | 4 | `--sp-1` 4 | same |
| between pills and rows | 8 | `--sp-2` 8 | same |
| between panes | 12 | `--sp-3` 12 | same |
| card padding | 16 | `--sp-4` 16 | same |
| section gap | 24 | `--sp-6` 24 | same |
| page padding | 36 | none (20/32/40 exist) | different |
| smallest touch target | 44 | `--hit` 28 fine / 44 coarse | different on desktop, same on coarse pointers |
| (none) | – | `--sp-5` 20, `--sp-8` 32, `--sp-10` 40, `--sp-12` 48 | missing in vision |

### 2d. Radii

| Vision | Value | Shipped | Status |
|---|---|---|---|
| chips | 6 | `--r-sm` 6 | same |
| panes | 8 | `--r-md` 8 | same |
| buttons | 10 | `--r-lg` 10 | same |
| window | 12 | `--r-xl` 12 | same |
| cards | 14 | `--r-2xl` 14 | same |
| sheets | 18 | none | missing |
| tags | pill | none (hard-coded 999px) | missing |
| (none) | – | `--r-xs` 4 | missing in vision |

Radius values in `language.html` use 6/8/9/10/12px and 50%; 9px is unnamed.

### 2e. Elevation, borders

| Vision | Value | Shipped | Status |
|---|---|---|---|
| window shadow (light) | `0 0 0 .5px rgba(0,0,0,.18), 0 4px 12px rgba(0,0,0,.06), 0 30px 70px -20px rgba(0,0,0,.35)` | `--win-shadow` rings .5px at .15, 4px 12px at .05, 30px third layer (UNCONFIRMED) | different |
| window shadow (dark) | hub.css gives the same `light-dark()` pair as a single declaration, which is invalid CSS for shadows. UNCONFIRMED what dark intended | `--win-shadow` dark: 1px ring .11 + 1.5px ring rgba(0,0,0,.6) + inset highlight | different |
| card / pill / popover / canvas / hover shadows | not defined in A/B | `--card-shadow`, `--pill-shadow`, `--pop-shadow`, `--canvas-shadow`, `--hover-shadow` | missing in vision |
| borders | 1px solid hair for tiles; 1.5px solid ink for sample boxes; hair swatches use inset 1px at .10 and .18 | .5px light / 1px dark ring in box-shadow | different (thicknesses) |
| focus | not defined in A/B | `--focus-ring` (2px, 3:1) | missing in vision |

### 2f. Motion

| Vision | Value | Shipped | Status |
|---|---|---|---|
| Canvas Tokens.dc | single duration 360ms "room changes, card growth, toasts" | – | different |
| language.html press, hover, tick | 150ms | `--dur-fast` 70ms (screens copy 120ms) | different |
| language.html state change (chip, highlight, card opening in place) | 200ms | `--dur-base` 100ms (copy 150ms) | different |
| language.html morph / rearrange (island, panes) | 350ms | `--dur-layout` 140ms (copy 280ms) | different |
| language.html travel (agent hand, tide) | 600ms | none (`--t-glide` 950ms is the nearest) | different |
| curve | cubic-bezier(.2,.8,.2,1), "everywhere" | `--ease` cubic-bezier(.2,.8,.2,1) | same |
| shipped-only | – | `--dur-enter` 170 / `--dur-exit` 100, `--ease-pop`, `--ease-exit`, `--e-glide`, `--ease-in-out`, `--t-*` aliases | missing in vision |
| reduced motion | `animation-duration`/`transition-duration: .01ms !important`; rooms snap, trails stay as static marks | collapses layout to 1ms and enter/base to 90ms (fades), stops loops | different |

Tokens.dc says 360ms while `language.html` says 150/200/350/600. The vision contradicts itself; `language.html` is the more detailed source. Owner decision D2.
Shipped (70/100/140/170) is below the vision's lowest value, so values drift in both directions: shipped is faster than both the vision (150) and the screens' copy (120).

### 2g. Materials and looks

| Vision | Value | Shipped | Status |
|---|---|---|---|
| Paper | `--mb #fbf8f1; --ms #f1ecdf; --mi #2a2620; --mm #6a6252; --mh rgba(60,45,20,.2); --ma #a04b1d; --mo #fff`, 3px horizontal hairline texture | none | missing |
| Glass | bg `rgba(255,255,255,.35)`, surface `rgba(255,255,255,.3)`, ink #14213a, muted #33425f, hair rgba(255,255,255,.7), accent #2f6fe4, over gradient #7aa7ff → #e59bd0 55% → #ffd48a | `[data-material="liquid"]` (translucent material tokens `--mat-*`, `--ns-glass-*`) | different (unmapped) |
| Slate | `--mb #242932; --ms #1b1f26; --mi #e8ecf3; --mm #9aa5b8; --mh rgba(255,255,255,.12); --ma #6fb1ff; --mo #0b1020` | none | missing |
| Linen | `--mb #efebe3; --ms #e4dfd3; --mi #2b2a27; --mm #625f57; --mh rgba(70,60,40,.22); --ma #5b6b3a; --mo #fff`, cross-hatch texture | none | missing |
| Looks: Classic / Dusk / Glass | Classic is the default; Dusk is warm plum and amber with a sidebar replaced by a rail of the active stack; Glass is parked and appears only where supported | none found by name (UNCONFIRMED) | missing |
| blur | Glass blur is chosen by the machine (macOS vibrancy, Windows Mica, Linux solid); no px values in the files I read | `--mat-*-filter` 14/16/12px; screens copy 26/30/20px | different |

The shipped `--mat-*` tokens are translucent-tint materials of one theme. The vision's "materials" are four whole themes (surface, ink, accent and texture each). They are different concepts, so the shipped system has no equivalent, and that is the main structural gap for the nine themes.

## 3. Conflicts and which source the screens render

| # | Conflict | Vision value | Shipped value | Screens render |
|---|---|---|---|---|
| 1 | Ink | #141418 | #111216 | shipped (#111216) |
| 2 | Accent | #2f6fe4 | #007aff (OS accent) | shipped (#007aff) |
| 3 | Body text | 14px | 13px | 13px |
| 4 | Spacing steps | 36, 44 | 20/32/40/48 | the copy has no `--sp-*`; screens use literal px |
| 5 | Durations | 150/200/350/600 (or 360) | 70/100/140/170/100 | copy's 120/150/280/400/160 |
| 6 | Blur | not specified | 14/16/12 | copy's 26/30/20/28 |
| 7 | Agent orange | #b4480a light, #ffa766 dark | #db660f / #ff7a45 | shipped (#db660f) |
| 8 | Guest violet | #6a45c9 or #6d4fd6 | #7047d6 | shipped |
| 9 | Danger | #b3261e or #c4302b | #cc292e | shipped |

## 4. Components (Components.dc.html) vs kit exports

I confirmed these exist in the canvas file. Per-component pixel specs I only partly extracted; sizes below are the ones I saw.

| Component | What the canvas shows | Kit match |
|---|---|---|
| Four-cell approval card | What / Where / Cost / Undo cells plus Allow once, Don't allow; buttons min-height 44, radius 10, card radius 14, padding 16 | NOT CHECKED against the ~96 exports |
| Because line | one sentence explaining why the agent asks ("Because Dana asked twice and your calendar is free") | NOT CHECKED |
| Failure card | role=alert; "What happened", "What is safe", "One thing to do"; a Retry action | NOT CHECKED |
| Toast | text plus Undo for 10 seconds | NOT CHECKED |
| Island | idle / listening / working / needs-you / done shapes; pill radius | NOT CHECKED |
| Pane mark | position marks Left / Middle / Right / Dock | NOT CHECKED |
| Permission mark | Camera asked / Allowed / Blocked, with a shape per state | NOT CHECKED |
| Buttons and controls | Primary, Secondary, Ghost, Disabled, segmented control ("Rooms / Day / Tabs"), grounded-wild variant | NOT CHECKED |

`ui/kit/src/index.ts` has 22 `export` lines (the barrel); I did not count the ~96 exports or map names. This part is **UNCONFIRMED** and needs a follow-up.

## 5. Shared parts in language.html

Confirmed in the extracts I read:
- The language is "eight principles", "three decisions", "six shared parts" (four-cell card, because line, pane mark, failure card, permission mark, status shape/island).
- Colour meaning: blue is you, orange is the agent, violet is a guest, amber means waiting for you, red means "can't be undone".
- Undo horizons are named per kind: a 10-second unsend, 10 minutes (a run), 1 hour, 1 day and 30 days (Trash).
- One curve for everything; four durations (section 2f).
- Reduced motion: movement collapses; every state is also in text.
- Island pill is 28px high with a card under it.

Not read in full: the per-part layout specs and the 8 principles' wording. **UNCONFIRMED.**

## 6. What CRITIQUE.md says is wrong (§6 consistency list)

1. Agent colour: `command.html` uses violet `#6a45e8` for the agent, contradicting the language's orange.
2. Two focus modes with different dials.
3. Two audience-redaction concepts built on one model.
4. "Room" means both a saved pane arrangement and a shared space.
5. Undo horizons differ across pages (30 days, 4 hours, 10 minutes, 30 seconds) despite "one undo".
6. Approval cards fragment: browse uses Allow once / Always / Don't allow with no cost or undo cell, and button labels differ per page (Approve/Deny, Send it/Not now, Allow/Don't allow, Not now/Add).
7. Silent vs asking automation.
8. Cut ideas are still on live pages.
9. Glass is "parked" in language.html but offered as a swatch and a Look.
10. Sidebar identity differs (Rooms vs old list vs Dusk rail).
11. Colour meaning vs looks: Dusk's amber must not repurpose the signal colours.
12. Scoring honesty in the index.

Items 1, 6, 9 and 11 affect the design system directly. Overall verdict: polished but familiar, with mean Surprise 2.6; the recommendation is to pair each grounded idea with a bolder one.

## 7. Decisions only the owner can make

- **D1.** Which wins when the vision contradicts itself: `Tokens.dc.html` (guest #6a45c9, danger #b3261e) or `language.html` (guest #6d4fd6, danger #c4302b, plus dark values)?
- **D2.** Durations: 360ms (canvas) or 150/200/350/600 (language.html)? Either is slower than the shipped 70–170ms.
- **D3.** Fixed accent `#2f6fe4`, or keep following the OS accent? The vision has no OS-accent mechanism.
- **D4.** Keep the OS-system font stack and drop Google Sans, or keep Google Sans? The vision names SF Pro / Segoe UI.
- **D5.** Does body move 13 → 14px (every screen was drawn at 13px)? Does the text-scale setting stay?
- **D6.** Treat the screens as layout truth only, or redraw them with the new values? They currently show the old look.
- **D7.** Are Paper / Glass / Slate / Linen four themes of the design system, mapped onto the nine themes?
- **D8.** Does `--ground` mean the page background (shipped) or the "grounded" blue (hub.css)? One name cannot mean both.
- **D9.** Which dark values count, given the canvas defines none? Take `hub.css` as the answer?

## Coverage and what I could not confirm

Done: `Tokens.dc.html` (extracted all swatches, type, radii, spacing and motion), the screens vs `tokens.css` diff, `hub.css` `:root`, the `language.html` motion and materials blocks, the `frame.js` header and theme handling, the CRITIQUE §1 and §6 text, and the screens' file-level usage counts.
Not done or partial:
- `Components.dc.html`: read through scripted extracts, not top to bottom. Component dimensions are partial.
- `PRODUCT.md`: not read.
- The 11 files in `canvas/project/concepts/`: not skimmed.
- `CRITIQUE.md`: §1 and §6 read; §2–5 and §7–8 not read.
- `language.html`: the six shared parts' internal specs and the 8 principles not read in full.
- Kit export mapping (section 4): not done.
- Shipped `--win-shadow` third layer, and whether any shipped theme defines Paper/Slate/Linen: not verified.
- The screens' value for `--blur`: not checked.
