# Sidebar redesign: one sidebar from Day, Stacks and Arc tabs

Status: exploration. Four directions are drawn in `mocks.html` (open it in a browser). Nothing in `ui/shell` has changed yet.

## Where we start

Today the shell (`ui/shell/src/frame/Sidebar.tsx`) has five separate layouts picked from the sidebar's ⋯ menu: Browser (Arc-style, `sidebar/Arc.tsx`), Day (`sidebar/Day.tsx`), Stacks (`sidebar/Stacks.tsx`), Tab Zero and Sites. All of them read the same entries (`SbEntry` in `state/sidebarModel.ts`), so the data already supports any grouping. The problem is the product: a person has to choose one way of seeing their work, and each layout hides what the others are good at (Day knows *when*, Stacks knows *what for*, Arc knows *where things live*).

The goal is one sidebar that has all three ideas at once, stays simple, and feels like a native Mac/Windows/Linux sidebar rather than a web page.

## Shared parts (every direction)

- **Header**: workspace switcher (mosaic + name), search / ask pill (⌘K). Unchanged in spirit.
- **Favourites**: Arc's square tiles for pinned sites and apps, at most two rows.
- **Agent presence**: an agent run is a row with a live line of text and a 2 px progress hairline under it. A stack the agent is working in shows a soft pulse on its edge. Anything waiting for approval gets a "Needs you" ring and floats to the top.
- **Loose tabs + Tidy**: tabs not in a stack collect in one tray; Tidy hands them to the Agent app to sort into stacks (exists today in Stacks).
- **Later**: snoozed items (from Day) wait in one place with their wake-up time.
- **Footer**: Agent, Library, Settings, account.

## The four directions

| | Name | One-line idea | Day | Stacks | Arc tabs |
|---|---|---|---|---|---|
| A | **Thread** | Stacks hang on a time spine, newest at the top | The spine and Now marker, earlier hours fade and fold | Each stack is one bead on the spine; the focused one opens | Rows, folders, favourites grid |
| B | **Deck** | Each stack is a card you swipe between, like Arc spaces | A small "active today" strip in each card's header | The deck itself; neighbouring cards peek at the edges | Tabs inside the card, pinned favourites above the deck |
| C | **Ribbon** | A 24-hour ribbon on top drives the list | The ribbon: activity per hour, coloured by stack; drag back in time to see and restore what was open | Stacks under the ribbon as coloured groups | Folder rows |
| D | **Lens** | One list, three groupings, one tap apart | "Day" lens | "Stacks" lens | "Tabs" lens; rows morph between groupings instead of the page swapping |

## Recommendation

Build **Thread (A)** as the default, and take the **ribbon from C** as its expandable header (tap the Now marker to open the 24-hour ribbon and scrub back in time). Thread is the only direction where Day, Stacks and Arc are one structure instead of three modes, so there is no layout menu to learn. Deck (B) is the most physical and fun, but it hides every stack but one; its swipe gesture is already used for workspaces. Lens (D) is the safest change from today but keeps the "pick a mode" problem.

## Next

Pick a direction (or parts from several). Then: a pure model for it in `state/sidebarModel.ts` with tests, the component under `frame/sidebar/`, CSS on the existing sidebar tokens, and the old layouts kept behind the ⋯ menu until the new one has passed the existing sidebar UI tests.
