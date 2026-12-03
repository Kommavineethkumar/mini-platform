# Sidebar redesign: one sidebar from Day, Stacks and Arc tabs

Status: exploration. Five directions are drawn in `mocks.html` (open it in a browser). Nothing in `ui/shell` has changed yet.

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

## The five directions

| | Name | One-line idea | Day | Stacks | Arc tabs |
|---|---|---|---|---|---|
| A | **Thread** | Stacks hang on a time spine, newest at the top | The spine and Now marker, earlier hours fade and fold | Each stack is one bead on the spine; the focused one opens | Rows, folders, favourites grid |
| B | **Deck** | Each stack is a card you swipe between, like Arc spaces | A small "active today" strip in each card's header | The deck itself; neighbouring cards peek at the edges | Tabs inside the card, pinned favourites above the deck |
| C | **Ribbon** | A 24-hour ribbon on top drives the list | The ribbon: activity per hour, coloured by stack; drag back in time to see and restore what was open | Stacks under the ribbon as coloured groups | Folder rows |
| D | **Lens** | One list, three groupings, one tap apart | "Day" lens | "Stacks" lens | "Tabs" lens; rows morph between groupings instead of the page swapping |
| E | **Thread + Lens** | Thread's timeline is home; one tap re-sorts the same rows by stack or as a flat list | Day lens (default) is Thread: spine, Now marker, Later, earlier hours folded | Stacks lens: foldable groups in your own order, loose tabs last with Tidy | Tabs lens: flat list by recency with a stack-colour dot |

## Recommendation

Build **Thread + Lens (E)**: Thread (A) as the home view, with the **ribbon from C** as its expandable header (tap the Now marker to open the 24-hour ribbon and scrub back in time), plus Lens's three-way control (Day, Stacks, Tabs) under the search pill. Day is selected by default and is exactly Thread. Switching lens re-sorts the same rows and they slide to their new place (stable key per tab), so nobody loses a tab. The cost is one more control than plain Thread. Plain Thread (A) stays the simpler fallback if the control is not wanted. Deck (B) is the most physical and fun, but it hides every stack but one; its swipe gesture is already used for workspaces. Lens (D) alone keeps the "pick a mode" problem.

## Next

Pick a direction (or parts from several). Then: a pure model for it in `state/sidebarModel.ts` with tests, the component under `frame/sidebar/`, CSS on the existing sidebar tokens, and the old layouts kept behind the ⋯ menu until the new one has passed the existing sidebar UI tests.
