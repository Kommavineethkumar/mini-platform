# Main theme refinement: programme and Project 1 design

Status: approved by Vinny on 2026-12-11, with a kit tooltip and hold-to-confirm added to scope (V3 to V6).
Branch: `feat/main-theme-refinement` (worktree `mini-platform-main-theme`, cut from `main` at `6da1c5ced`).

## 1. Intent and why

Vinny asked for Mini's main theme to look and move "as right" as the UI and
motion references on https://marked.dev/explore while still feeling like a
native desktop app, and chose a combination of two approaches from the
research: make every control respond (B) and redesign the default theme's
surfaces (C).

The research (462 references classified, about 40 studied frame by frame,
Mini's tokens, motion, chrome and controls mapped on `main`) found that Mini is
already as fast as the references or faster. What the references have and Mini
lacks is:

- complete state feedback: every control eases between rest, hover, press,
  selected and disabled;
- one shape grammar: the same kind of thing has the same corner radius;
- continuous status: a surface changes state in place instead of snapping;
- calm layering: few surface levels, clearly separated, with one active item.

Research files (outside the repo, session scratchpad): `out/synthesis.md` is
the reviewed summary; `out/mini-controls.md`, `mini-tokens.md`,
`mini-motion.md`, `mini-chrome.md`, `mini-guardrails.md` hold the file:line
evidence; `out/watch-*.md` hold the reference studies. The plan step copies
the parts it relies on into `docs/design/design-system/research/`.

## 2. Goals, non-goals, anti-goals

Goals

- Every kit control has a full, eased state matrix.
- One radius, one disabled opacity and one press scale per kind of control.
- The main theme's sidebar, top band, palette, approvals and agent surfaces are
  redrawn one at a time, each approved from mockups before it is built.
- Mini keeps its native character on macOS, Windows and Linux.

Non-goals

- New durations. The 70/100/140/170/240 ms ladder stays (`tokens.css:312-315`).
- Changing the other theme packs' colours or layouts.
- Confetti, ripples, text effects (`motion.md` "left out").

Anti-goals (these would make the work a failure even if it shipped)

- Mini reads as a web page or a marketing demo: blur transitions, long
  durations, big radii, coloured glows, oversized controls.
- Motion on content the person is reading, or on anything they did not touch.
- A control that looks better but breaks Reduce Motion, Increase Contrast,
  forced colours or the phone shell's hit sizes.

## 3. Constraints

- Motion rules in `docs/design/design-system/motion.md`: animate transform and
  opacity only, FLIP for resizes, no blur, no `height: auto` accordions, exits
  faster than enters, nothing longer than `--dur-slow` (240 ms).
- Three motion levels (full, reduced, off) must keep working; every new moving
  rule needs its reduced form.
- Pinned tests: `tokens.test.ts`, `scales.test.ts`, `kitMotion.test.ts`,
  `contrastMatrix.test.ts`, `packTextContrast.test.ts`, the visual gate.
- The kit and the shell base CSS are shared. A change there reaches every
  theme pack, user-made pack and app. See decision D1.
- Repo rules: phases of at most 5 files, each verified before the next;
  `pnpm typecheck` and lint must pass before a phase is called done.
- `main` is being committed to by another session (channels work, Rust only so
  far). This work stays on its own branch and is merged when a project is
  approved.

## 4. Approaches

| | What the person sees | Size | Why / why not |
|---|---|---|---|
| A. Tune tokens | Radii, weights and sizes line up. Controls still snap. | Small | Safe, but leaves the main gap (state feedback) open. |
| B. A plus state feedback and motion on controls | Every control eases through its states; status changes in place. | Medium to large | Fixes what the references actually do better. Stays inside Mini's motion rules. |
| C. Redesign the default theme surface by surface | A visibly new main theme: layering, sidebar, top band, palette, approvals, agent timeline, settings, onboarding, lock screen, widgets. | Large, multi-month | Biggest visible change. Evidence for layering came from a browser lab without the native window, so each surface needs mockups and a look in the real app. |

Chosen by Vinny: B and C combined. Recommended by the research: B first, then
decide C surface by surface. These agree if B's control work goes first and C
follows as separate projects, which is the order in section 5.

## 5. The programme

This is several projects, not one. Each gets its own short design and, from
Project 3 on, mockups for approval, because the look is Vinny's to decide.

| # | Project | Scope | Reaches |
|---|---|---|---|
| 1 | Controls respond | State matrix, radius grammar, disabled and press tokens, motion guard, kit tooltip. Designed in full below. | All themes and apps (shared kit) |
| 2 | Status in place | One "same slot, new state" primitive for toasts, install/update buttons and activity rows; one approval card instead of two, with hold-to-confirm for risky approvals (V3); tabular figures on ticking numbers; entrance and hover for widgets, lock screen and inbox rows. | All themes and apps |
| 3 | Layering, tone and type | Side, ground and raised steps in light and dark. Changes base colours, so `SPEC.md` line 19 ("No redesign. Base colours and the 13px body stay") is revised here. Type weights and sizes move onto the documented scale here too (D8). | Main theme for colour; type reaches all themes |
| 4 | Sidebar | A quiet list with one active item; tile grid, chip rows and segmented control reorganised. | Main theme only |
| 5 | Top band and palette | Two or three actions plus overflow; palette with a suggestions-first empty state and a stronger scrim. | Main theme only |
| 6 | Agent surfaces | Arrival of new events, scroll anchoring, collapse to summary, append-only timeline. `apps/agent` has not been examined yet; that comes first. | Agent app and kit |
| 7 | Settings, onboarding, lock screen, widgets | Redrawn after 3 to 5 settle the language. | Main theme only |

Before each of 3 to 7: a focused study of at least two references for that
surface, a light-theme measurement of the references, and mockups.

## 6. Decisions

Vinny's

- V1. Go with B and C combined.
- V2. Work from `main`; target is the main ("Mini", no pack, Classic frame) theme.

- V3. A custom kit tooltip and hold-to-confirm are in scope. The tooltip is
  part of Project 1 (section 7.6). Hold-to-confirm belongs to the approval
  card and is designed in Project 2; `motion.md` line 184, which rules it
  out, is revised there, and it ships with a keyboard equivalent.
- V4. Every change is looked at in the running host before it counts as done.
- V5. Regenerating visual baselines per phase is fine.
- V6. Phases run back to back without waiting for approval between them.

Mine, accepted with the approval (each was an open owner question in the research)

- D1. Shared fixes are shared. Project 1 and 2 change the kit, so every theme
  and app gets the better controls. Scoping them to the main theme would mean
  a second copy of the state rules under a Classic-only selector, which would
  drift. Look changes (Projects 3, 4, 5, 7) are scoped to the main theme.
- D2. Durations stay. A slower sheet travel, if wanted later, is a new token,
  not an edit to `--dur-layout`.
- D3. Press scales. The code has scaled on press since the kit began
  (`.btn:active` and `.ib:active` at `scale(.97)`, `tokens.css:405`);
  `motion.md` line 167 says it "dips by 1 px and darkens instead of scaling".
  The doc is corrected to match the code. One value, `.97`, for every control
  that scales on press today: buttons, icon buttons, tiles and pills,
  including the `.96` and `.98` cases in `tactile.css`. Controls that do not
  scale today (rows, segments, tabs, checkboxes, switches) get a colour press,
  not a scale, so sliding indicators and `useFlip` are untouched. Label
  sharpness at 13 px on a Retina screen is checked in the real app (section 9).
- D4. Selection and "on" colours stay platform-flavoured: solid accent rows in
  menus and palette, neutral fills in sidebar and settings, `--ok` green
  switches. No colour change in Project 1. Revisited in Project 3.
- D5. Superseded by V3.
- D6. Radius grammar (values already on the token scale, `tokens.css:238-241`):

  | Kind | Today | Becomes |
  |---|---|---|
  | Button, input, search field | `.btn` 7 px, search pill 9 px | `--r-md` (8 px) |
  | Selectable row in a list (sidebar item, settings nav, palette row, widget row) | 7, 7, 8, 9 px | `--r-md` (8 px) |
  | Tile (sidebar pin, app button) | 10, 8 px | `--r-lg` (10 px) |
  | Menu row | 4 px | `--r-xs` (4 px), unchanged, matches native menus |
  | Cards, popovers, dialogs | on scale | unchanged |

  The rule: only literal radii move, each to the token above. Anything already
  on a token stays as it is, so chips, icon buttons and `.mk-swap-ib` stay
  `--r-sm` (6 px), and segmented controls, tabs and pills keep their tokens.
  The switch track's 9 px literal becomes `--r-pill` (same shape at its
  height).

  Consequence: these literals become tokens, so a pack's radius scale starts
  to apply to them. That is intended; pack baselines are regenerated (section 9).
- D7. Disabled is `--op-disabled` (0.4, `tokens.css:303`), replacing the
  .35/.4/.45/.5/.55/.7 literals.
- D8. Type is not in Project 1. The off-scale weights (450/550/650/800) and
  sizes (11.5/12.5/13.5 px) render as real in-between steps on the system
  font, so moving them changes how every label looks. That is a look decision
  and goes to Project 3, with mockups.
- D9. Reach of D3, D6 and D7 in Project 1: `ui/kit/src` and `ui/shell/src`,
  CSS and the inline styles in kit components (for example `Toggle`'s
  `opacity .45`). Apps and packages get the change through the kit classes
  they use. Their own literals are not swept in Project 1; the builder counts
  them and lists them as follow-up.

## 7. Project 1 design: controls respond

### 7.1 State matrix

Every control below ends with rest, hover, press, selected (where it has one),
focus-visible and disabled, each a colour or transform the browser can
interpolate, on existing tokens: hover and colour changes at `--dur-fast`
(70 ms), press at `--t-press` (90 ms), release at `--t-release` (100 ms).

| Control | Today (evidence) | Change |
|---|---|---|
| Switch | Inline styles in `components.tsx:84-90`; hover and press are `background-image` and `filter` swaps forced with `!important` (`tokens.css:519-534`), so they cannot ease. | Move to a class. Hover and press become colour mixes on the track. Thumb keeps its transform. Forced-colours and increased-contrast rules kept. |
| Chip | Hover and press via `background-image` gradients, which cannot ease: `parts/chip.css:35-36` for kit chips and `tokens.css:523-524` for raw `a.chip` / `button.chip`. | Solid colour mixes that ease, in both places. |
| Checkbox, radio | No hover or pressed state. | Add both. |
| Segmented, Tabs | No pressed visual. | A colour press on the segment or tab under the pointer. No scale (D3). |
| Icon button | Active-plus-hover is a gradient overlay (`tokens.css:413-414`). | Colour mix that eases. |
| Rows and small parts that snap | `.tbl` row hover (`tokens.css:416`); widget rows (`widgets.css:93, 110, 187`); select chevron colour (`tokens.css:22-24`); NumberField step buttons and picker icon (`controls.css:82-83, 125`); CodeInput valid/invalid, Stepper and ConnectionPill (`flow.css:32-33, 57-63, 13-21`); link underline (`zoom.css:15`). | The 70 ms background or colour transition `.row` already has (`tokens.css:533`). |
| Rows with no press | `.row`, `.tbl` rows, widget rows, `.wv-act`, clickable Card, range thumb. | A colour press using `--press`. |
| Menu row (`.mi`, `tokens.css:572`) | Snaps on hover. | Unchanged. Native menus highlight instantly. |
| Press scale | `.97` (`tokens.css:405`, `sidebar.css:100`), `.96` and `.98` (`tactile.css:13, 32, 54`). | One `.97` declared once and read everywhere a control scales (D3). |

Not changed: colours, layout, sizes, hit areas, focus rings, any duration.

### 7.2 Shape and type tokens

D6 and D7 applied within the reach set by D9.

### 7.3 Guard and docs

- `kitMotion.test.ts` reads only the top-level `ui/kit/src/*.css` (line 15).
  Extend it to recurse into `ui/kit/src/parts/` and to cover the shell CSS, so
  new moving rules there cannot skip their reduced form. This lands first.
  If the wider test flags rules that exist today: ones in files Project 1
  edits are fixed in the phase that edits the file; the rest go into a named
  allowlist inside the test, each with its file and line, and are listed as
  follow-up. The allowlist may only shrink.
- Fix the stale duration comment at `tokens.css:308-310` and `motion.md`
  line 167 (D3). Add the radius grammar (D6) to the design-system spec.

### 7.4 Order

1. Guard: motion test extended; it must pass on today's code or list what it
   newly catches.
2. Switch, checkbox, radio.
3. Chip, segmented, tabs, rows.
4. Press scale, disabled opacity, radius tokens.
5. Kit tooltip.
6. Docs.

Each step is one or more phases of at most 5 files. A phase is verified
(section 9) and committed on the branch, then the next one starts (V6).

### 7.5 Left to the builder

- Exact colour-mix percentages for hover and press, within the existing
  `--hover` / `--press` tokens where they fit.
- Class names, and whether the single press scale is a new token or reuses an
  existing one.
- How the motion test discovers shell CSS files.

### 7.6 Kit tooltip

For icon-only controls, which today rely on the OS `title` tooltip (OS delay,
no fade, shortcut text at about five call sites).

- Shows the control's label and, where one exists, its shortcut as keycaps.
- Opens after a short hover rest, or at once on keyboard focus-visible. Moving
  to a neighbouring control while one is open shows the next one without the
  wait. Closes on pointer leave, press, scroll, Escape and blur.
- Motion: opacity only, `--dur-fast` in, faster out, no travel, no scale, no
  blur. Under reduced and off it appears with no fade.
- Never the only source of a name: the control keeps its `aria-label`; the
  tooltip is described-by, not labelled-by. Not shown on touch.
- Replaces `title` where it is applied, so two tooltips never show at once.
- Built on the kit's existing popover layer and its occlusion handling, so it
  is visible over native web content; `popups.audit` is updated for it.
- Applied in Project 1 to the kit's `IconButton` and the shell's top-band and
  sidebar icon buttons. Other call sites are listed as follow-up.

## 8. What is not known

- How Mini's motion feels in a running desktop build. The research read the
  CSS; nobody watched it. The browser lab used for screenshots had no host, so
  the apps in it showed "could not start".
- Whether layering and vibrancy look as flat in the native window as in the
  lab. This only matters from Project 3.
- `pnpm lint:style` was reported as already failing on `main` for
  `apps/agent/src/ui/look.css`. To be confirmed at the start of the plan; if
  true it is fixed or recorded as a known failure before Project 1 starts, so
  a phase can be judged cleanly.
- The visual gate and browser suites are not in CI. They are run by hand per
  phase.

## 9. How each phase is verified

- `pnpm typecheck`, `pnpm lint`, `pnpm lint:style`, `pnpm test`.
- `pnpm test:browser` and `pnpm visual-gate`, including the reduced-motion,
  reduced-transparency and increased-contrast configurations. Each phase
  ends with the list of baselines that changed and before/after images.
  The baselines are then regenerated as part of that phase (V5), so the next
  phase starts from a clean gate.
- Kit gallery screenshots of forced states (hover, press, selected, disabled)
  in light and dark, before and after.
- The motion lab at motion levels reduced and off.
- A 60 fps recording of the changed controls in the motion lab.
- The change is looked at in the running host (V4): the desktop app is built
  and started from this branch, the changed controls are exercised in light
  and dark, and screenshots or a recording are kept with the phase, including
  small-label sharpness on press (D3). If the host cannot be run in this
  environment, the phase says so plainly and is marked "not confirmed in
  host" rather than done.
