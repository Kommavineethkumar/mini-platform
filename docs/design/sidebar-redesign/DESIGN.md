# Sidebar redesign: one sidebar from Day, Stacks and Arc tabs

Status: exploration (the five directions in `mocks.html` are drawings, not code). The sidebar that ships today, and which layout is the default, is published in `docs/design/default-surface.md`; that page, not this one, says what the default is.

## Where we start

Today the shell (`ui/shell/src/frame/Sidebar.tsx`) has five separate layouts picked from the sidebar's ⋯ menu: Browser (Arc-style, `sidebar/Arc.tsx`), Day (`sidebar/Day.tsx`), Stacks (`sidebar/Stacks.tsx`), Tab Zero and Sites. All of them read the same entries (`SbEntry` in `state/sidebarModel.ts`), so the data already supports any grouping. The problem is the product: a person has to choose one way of seeing their work, and each layout hides what the others are good at (Day knows *when*, Stacks knows *what for*, Arc knows *where things live*).

The goal is one sidebar that has all three ideas at once, stays simple, and feels like a native Mac/Windows/Linux sidebar rather than a web page.

## Shared parts (every direction)

- **Header**: workspace switcher (mosaic + name), search / ask pill (⌘K). Unchanged in spirit.
- **Favourites**: Arc's square tiles for pinned sites and apps, at most two rows.
- **Agent presence**: an agent run is a row with a live line of text and a 2 px progress hairline under it. A stack the agent is working in shows a soft pulse on its edge. Anything waiting for approval gets a "Needs you" ring and floats to the top.
- **Loose tabs + Tidy**: tabs not in a stack collect in one tray; Tidy hands them to the Agent app to sort into stacks (exists today in Stacks).
- **Later**: snoozed items (from Day) wait in one place with their wake-up time.
- **Earlier**: tabs untouched since this part of the day began fold into one "Earlier today" / "Earlier" row that opens in place. Chats, tasks and sessions fold into the same row: each list shows about five: every row that is open, working, waiting on you, unread or badged stays, however many there are, the most recent from this part of the day fill what is left of the five, and the rest fold. This holds in the Browser layout's sections and in the Classic layout's stacks and Tabs view; an opened chat, task or session fold stays open on this device.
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

## Decision (Dec 3)

Vinny chose **Thread + Lens (E)**, and added: the sidebar should be unique, and it should adapt to the Mini app that is open and to split panes.

## Adaptive sidebar

What the shell already knows, and what this builds on:

- The layout is a list of view items (`state/layout.ts`): up to three `pane` columns left to right (`columnSlots`, `size` is each column's width weight), at most one `dock` and one `sidebar-panel`. `focused` (`state/store.ts`) is the focused item; `focused.appId` is the open app.
- Every sidebar entry carries its `appId`, and `ownerInstance` names the view item (pane) it belongs to. `state/sidebar.ts` already marks the active entry `selected` only when it belongs to the focused pane.

### 1. It follows the open app

- **Lens per app.** The Lens choice (Day, Stacks, Tabs) is remembered per app. A first-time app gets a default from what it publishes: mostly tabs → Day; mostly tasks or items → Stacks; mostly chats, runs or sessions → Tabs. Switching the lens while in an app keeps it for that app. A small "auto" dot on the Lens control shows the choice came from the app, not from you. Mini chooses once for a stay: while the app stays in front the view does not change by itself, whatever the app publishes (only in its first two seconds there, while it fills its list, may the choice still settle). It chooses afresh when the person comes back to the app.
- **The app comes forward, the rest steps back.** Rows from the focused app are full strength; rows from other apps stay in place but at lower contrast (never hidden, so nothing goes missing). In Tabs and Stacks the focused app's group moves to the top. The spine's Now marker and the bead of the focused app's stack take the app's accent.
- **App header.** Under the search pill, a slim row names the focused app (icon and name) with up to three of its own quick actions taken from the entries it publishes (for example New tab, New note, New chat). It is the only part that changes shape per app, so the rest of the sidebar stays familiar. With a browser in front and only its tabs in the list, the row holds the tabs' own buttons at the same height: the search, the pins and the app icons stay where they were.

### 2. It follows split panes

- **Pane map.** With two or three panes open, a small proportional map of the split sits above the list: one cell per column, sized by the column's weight, with the dock as a strip under the first column (or all of them). Each cell shows its app's icon and the pane's title; the focused cell is filled. Clicking a cell focuses that pane. Dragging a sidebar row onto a cell opens it in that pane (the existing sidebar drag and drop). With one pane the map is hidden.
- **Pane marks on rows.** A row that is on screen carries a small column glyph showing which pane holds it (left, middle, right, dock). The row in the focused pane is the selected row and, when that pane is the first column, its fill reaches the sidebar's edge and joins the pane (the continuous-sidebar design, D in `continuous-sidebar-and-modular-surfaces.md`).
- **Mixed apps.** When the panes hold different apps, the app header follows the focused pane, and rows of every app on screen keep full strength; only apps not on screen step back.

## Next

A pure model in `state/sidebarModel.ts` (thread, lens, app context, pane map) with unit tests, the component under `frame/sidebar/`, CSS on the existing sidebar tokens, and the old layouts kept behind the ⋯ menu until the new one has passed the existing sidebar UI tests.

## Round 2: bolder concepts (Dec 3)

Vinny on Thread + Lens: "It looks good, but not unique. I want something unique and should be better, and something that should surprise people." The built Thread sidebar stays on the branch untouched while these are explored. Each concept below has one idea that is not a restyled list, and each still covers the three things Day, Stacks and Tabs gave: a timeline, grouping, and a flat list of everything. All four adapt to the open app and to split panes.

| | Name | The idea | Timeline | Grouping | Flat list | Open app | Split panes |
|---|---|---|---|---|---|---|---|
| F | **Rooms** | The sidebar is a miniature of your screen. A stack is not a folder of tabs but a *room*: a saved arrangement of panes (Browser beside Editor, say). Each room is drawn as a tiny live diagram of its split; clicking one rebuilds the whole screen. The room you are in sits on top, drawn large, and is the pane map. | Rooms are ordered by when you were last in them, each with a small visit strip | Rooms are the groups; tabs live in the pane that showed them | Pull down past the top (or ⌘-click the room) to flatten every tab of every room into one list | The focused pane's cell is lit and its tabs list first under the miniature | The miniature *is* the split; drag a row onto a half to open it there, drag a cell edge to resize |
| G | **Lanes** | The sidebar splits the way the screen splits. One pane: one lane. Two panes: the sidebar divides into two narrow lanes, each sitting above its pane's side, listing that pane's own trail (back history plus tabs opened from it) as a thread. Merge panes and the lanes zip back together. | Each lane is a trail in time, newest at top | Lanes group by where things are on screen; stacks show as coloured lane segments | One lane (single pane) is the flat list; a tap on the header unzips/zips | The focused lane widens; its app's accent runs down it | This is the whole idea |
| H | **Journal** | The agent keeps the sidebar as a short running diary of your day, written as plain sentences with your tabs and notes as chips inside them: "Since 1:50 you've been on the sidebar redesign: PR #212 on the left, Sidebar.tsx on the right." Every chip opens the thing. You can talk back in the margin. | The diary is the timeline, a paragraph per stretch of work | Paragraphs are the groups | "Everything" toggle lists every chip as rows | The paragraph about the focused app is lit and reworded for that app | Chips show which pane they are in; the current paragraph names the split |
| I | **Tape** | Time as a physical scrubber. The sidebar is a vertical film strip of page snapshots, coloured in bands by stack. Scrolling the strip scrubs time; hovering a frame previews that page in the pane behind it, without opening it. Let go to go there. | The tape itself | Colour bands along the tape; a band's label folds it | Pinch (or the grid button) turns the tape into a contact sheet of all frames | The tape filters to frames of the focused app; others become thin slivers | Hover-preview goes to the pane under the pointer's row; each frame shows its pane mark |

Lead: **Rooms (F)**. It is the one people will not have seen: a click in the sidebar puts back a whole arrangement of panes, not one tab, and the sidebar looks like a small copy of the screen, so it explains itself. It makes split panes the centre rather than an add-on, which is where Mini differs from every other browser. Lanes is the most striking to watch but gets tight at three panes; Journal is the warmest but depends on the agent being right; Tape is the most fun to use but is heavy to build (live snapshots).
