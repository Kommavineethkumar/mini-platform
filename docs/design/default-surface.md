# Default surface

What a new person sees in Mini before they change anything. This list is a budget: it is capped at ten features, and
`ui/shell/src/state/defaultSurface.ui.test.ts` fails when the code and this page disagree, so a feature cannot become
default-on without someone editing this page and saying why.

Idea I63 from `docs/research/vibe-teardown-2026-12-11.md`. Only the published list and the cap are built. Nothing is
removed, hidden or turned off on its own: the usage counters are per app and per action, not per lab, so retiring a lab
from silence would act on a number that does not exist. That, and a release-note "what we removed" line, stay open.

## Sidebar layout

One layout is the default: **Classic (Thread + Lens)** (`DEFAULT_LAYOUT` in `state/sidebar.ts`). The other layouts
(Rooms, Browser, Day, Stacks, Tab Zero, Sites) are chosen in Settings › Appearance or from the sidebar menu. Journal and
Tape appear only while their lab is on.

## Labs that are on by default

These are the labs marked `defaultOn` in `state/labs.ts`. Each is fully working, waits on nothing from the host and never
lets the Agent do more without asking. Each can be turned off in Settings › Labs.

1. Kin
2. Change it by pointing
3. What it can touch
4. The bar knows the pane
5. Pre-mended
6. Gravity
7. Tide
8. The data receipt
9. Accessibility that previews

## Adding to the list

Mark a lab `defaultOn` only when it meets the rule above, add its name here in the same change, and keep the total at ten
or fewer. To go past ten, retire or demote one first.
