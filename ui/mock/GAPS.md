# Gaps to close before the nine designs become real themes

Status: findings from a read-only audit of `ui/mock/` and of the real shell (`ui/shell`, `ui/kit`, `apps/`).
Most items come from reading the code and were not re-checked in a browser; the ones that were measured say so.
Line references in the audit notes were not all verified, so none are repeated here.

## A. Gaps between the mock and the real app (these decide the implementation)

1. **Apps are separate sandboxed frames.** The shell only sends an app `theme`, `accent` and `contrast`
   messages. A theme can rearrange the shell (sidebar, pane top band, palette, launcher) and can change
   tokens the apps read from the kit. It cannot restyle an app's inside.
2. **The mock draws tabs and chats as shell chrome.** In the real app, browser tabs and Agent chats are
   drawn by the Browser and Agent apps. Every design (rail, strip, dial card, shelf, leaf) lists them in
   the chrome. Open question: does the shell sidebar already receive these lists from the apps, or does
   the bridge need a new "publish my list" message? This was not checked and is the first thing to find out.
3. **Six apps in the mock, 25 in the app.** Poster gives each app its own colour and number; Dial lays six
   on an arc; Night's rail is six icons. Each design needs a rule for many apps (scroll, overflow, pinned set).
4. **States the real shell has and no core design draws:** failed page, offline, zero tabs, permission and
   change-set cards from the Agent, onboarding, lock screen, inbox, resume strip, the layout editor's own
   chrome, and the narrow-window sidebar modes (rail under 1100px, hidden under 800px).
5. **Axes the real app has and the mock ignores:** accent colour, density, text size, contrast, transparency,
   the Liquid Glass material, and the in-app reduced-motion switch. A theme has to say what it does with each.
6. **Window top edge and drag region.** The desktop wrapper requires the shell's `y = 0` to be the window's
   top edge, and each pane's top band is the drag region. Dial, Pearl and Night have no top band to drag by,
   and no design leaves room for the macOS window buttons.
7. **Dark mode is keyed three ways.** Real app: class `dark` on `<html>`. Core designs and Matte:
   `data-theme="dark"`. Tint: class `dark` inside its own preferences. Pick the real app's.
8. **Token names differ.** The core uses 15 or so `--m-*` names; the kit has 133 tokens with other names
   (`--ground`, `--ink`, `--hair`, `--raised`, `--r-*`, `--fs-*`, `--dur-*`). A mapping table is needed,
   and each design's invented tokens (`--lamp`, `--leaf`, `--pearl`, `--c`/`--k`) need a home.

## B. Faults in the designs themselves

| Design | Fault | How known |
|---|---|---|
| Night | Resting icon colour on the dark ground is 2.57:1 (needs 3:1); 3.02:1 in light | Measured in the browser |
| Night | Hit targets: tab close 20px, rows 30px, rail buttons 32px; nothing grows for touch | Read |
| Night | A clicked tab loses keyboard focus when the strip redraws | Read |
| Night | In Notes, Files, Terminal or Editor the strip hides browser tabs entirely | Read |
| Poster | Tab close buttons invisible on touch until focused | Read |
| Poster | At phone width the "Agent is working" bar is hidden unless the lists are open | Read |
| Poster | Replaces the app font with a Helvetica stack | Read |
| Pencil | Reduced motion stops animations but not the drawer slide or colour transitions | Read |
| Pencil | Hand-drawn marks are CSS masks; they would vanish in forced-colours mode | Inferred |
| Dial | Tick ring stops at 36 tabs and chats; fan has no arrow-key movement | Read |
| Dial | Open fan sits over page text with no scrim | Seen in the browser |
| Shapes | A tab cannot be closed at phone width (close button hidden under 861px) | Read |
| Spine | Collapsed ruler labels are invisible but still clickable; hover can stick on touch | Read |
| Pearl, Dial | Address field has no accessible name | Read |
| Matte | Breaks its own rules: `--ink-3` on `--raised` is 4.05:1 in dark (rule says 4.5:1); white on the accent is 3.23:1; gradients and pure white are used | Computed from the CSS values |
| All seven core designs | Split seam has no `aria-valuenow`; in Spine, Dial and Poster it cannot be moved at 720px and below | Read |
| All seven core designs | Most hit targets under 44px at phone width | Read |
| All seven core designs | No forced-colours rule, no right-to-left handling, nothing for zero tabs | Read |
| All seven core designs | The model button is labelled "Model", hiding the model's name from screen readers | Read |

## C. Gaps in how the designs were checked

- `designs/check.js` does not resize the window or switch theme; both were done by hand around it.
- It does not test keyboard use, tab order, contrast, hit-target size, reduced motion, forced colours,
  bookmarks, the toast, the model menu or attach.
- It counts `aria-current` without checking that it sits on the right item.
- The real app already has contrast tests (`ui/kit/src/contrast.ts`) and a target-size audit
  (`tools/ui-audit.mjs`). Real themes should be run through those, not through `check.js`.

## D. Tint and Matte are not on the shared core

- **Matte** has its own model that maps almost one to one onto the core's. Moving it over is small.
- **Tint** has a far richer model than the core (downloads, tab groups, permissions, find, settings, runs).
  Moving it onto the core means either dropping most of that or widening the core. It is also the mock
  closest to the real app's feature set, so it is the better reference for the states listed in A4.

## E. Suggested order

1. Answer A2 (who owns tabs and chats) and A6 (drag region). Both can rule a layout in or out.
2. Fix the faults in B for the designs that go first.
3. Write the token mapping in A8, then implement one design end to end before touching the rest.

## Answered since the audit (read from the real shell's code, not run)

- **Tabs in the shell chrome: possible today.** The Browser already publishes its tabs to the shell as `shell.sidebar` entries, and the shell can switch to one and close one (`sidebar.activate`, `sidebar.close`). A new tab is the action `browser.tab.new.v1`.
- **Chats and the "Agent is working" state: possible today.** The Agent publishes chats and runs with `state.agent`, `unread` and `loading`. A new chat is the action `agent.chat.new.v1`. The working state is a flag on a row, so an app-level signal has to be derived from the rows.
- **Bookmarks: a small bridge addition is needed.** They live only in the Browser's own storage and the shell never receives them.
- **A layout with no top band: possible, with two conditions.** Some element must still start the window drag (`windowDrag` is not tied to the top of the window), and on macOS the top-left corner, about 80 px wide, must stay clear for the window buttons.
- **The apps' own lists.** The Browser hides its tab strip when the shell shows tabs (`tabStrip: "auto"`). The Agent has no shell-driven way to hide its chat list yet.

## Fixed in the mock after the audit

- Night: resting icon colour raised to 5.28:1 on dark and 5.32:1 on light; a clicked tab keeps keyboard focus; larger targets on touch.
- Poster: close buttons show on touch; at phone width the Agent's block blinks while the Agent works.
- Pencil: reduced motion also stops the drawer slide and the colour transitions.
- Left as designed: Shapes closes a tab at phone width through More, "Close this tab".
