# Kit parts

Thirteen composed parts in `ui/kit/src/parts`, exported from `ui/kit/src/index.ts`. Each part has its CSS next to it
(`parts/<name>.css`) and a test (`parts/<name>.test.tsx`). All of them except Disclosure (not in the gallery yet) are
shown, with their main variants and states, in the kit gallery (`ui/shell/lab/kit/main.tsx`, sections `parts-*`).

Shared rules for every part:

- Tone is never colour alone: each tone has its own glyph shape, and warn/danger/error also say their tone in words to
  a screen reader (WCAG 1.4.1).
- Values come from tokens (`ui/kit/src/tokens.css`); no literal colours, sizes or radii.
- Extra DOM attributes go through `attrs` (or `class`), never by forking the part.

---

## Banner

**Purpose.** One line (or a short block) of page- or region-level news: info, success, warning, error.

**Props.** `tone` (`info` default · `ok` · `warn` · `danger`), `title`, `children`, `action`, `onDismiss`,
`returnFocus`, `dismissLabel` (default "Dismiss"), `layout` (`inline` · `bleed`), `icon`, `role`
(`status` · `alert` · `note`; default follows the tone: danger is `alert`, the rest `status`), `attrs`.

**Variants.** Four tones; `inline` (rounded box inside content) or `bleed` (edge-to-edge strip at the top of a pane).
Danger draws the kit's `danger` octagon icon, warn the triangle.

**When to use.** Any hand-written notice/alert strip. Not for a failure with a recovery story (use FailureCard) or an
empty region (use EmptyState).

## FailureCard

**Purpose.** Explains one failure in a fixed order: what happened, what is safe, the one thing to do; optionally what
is already staged, details and a staged diff.

**Props.** `title`, `happened`, `safe`, `todo`, `staged`, `details`, `diff` (`FailureDiffLine[]`), `tone`
(`error` · `warn` · `info` · `ok` · `blocked`), `icon`, `toneLabel`, `action` / `secondary` (`FailureAction`),
`attrs`.

**Variants.** Five tones; error and blocked are `alert`, the rest `status`. Error uses the shared `danger` icon.

**When to use.** A failed run, sync, install or request where the user must know what survived and what to do next.

## EmptyState (`EmptyPanel`)

**Purpose.** A region with nothing to show yet, still loading, failed or offline.

**Props.** `kind` (`StateKind`: `empty` · `loading` · `error` · `offline`), `size` (`full` · `compact` · `inline`),
`title`, `body`, `icon` (`null` hides it), `action` (`EmptyAction`), `announce`, `attrs`.

**Variants.** Four kinds × three sizes. Icon and live-region role per kind come from `STATE_ICON` / `STATE_ROLE`,
exported by `statePanel.tsx` and shared with `StatePanel`.

**When to use.** Every hand-written "No items", "Nothing matches", "Couldn't load" block.

## Chip / ChipGroup

**Purpose.** A short label or tag: status, owner, category.

**Props.** `Chip`: `children`, `tone` (`neutral` · `ok` · `agent` · `warn` · `danger` · `progress` · `private`),
`size` (`sm` · `md`), `icon`, `lead`. `ChipGroup`: `children`, `label` or `labelledBy`, `id`.

**When to use.** Hand-rolled tag/pill spans. Not for buttons (chips are not interactive) or filter toggles.

## Disclosure

**Purpose.** One row that shows or hides the content under it ("More options"), so advanced controls stay out of the
way until asked for.

**Props.** `title`, `sub` (one muted line under the title), `defaultOpen` (default `false`), `open` (controlled),
`onToggle(open)`, `id` (the button is `<id>-btn`, the body `<id>-body`), `class`, `children`.

**Variants.** Uncontrolled (`defaultOpen`) or controlled (`open` + `onToggle`). The header is a `<button>` with
`aria-expanded` / `aria-controls`; the body is a labelled region that is `hidden` while closed (out of the tab order
and find-in-page) but stays mounted, so fields keep their values. The chevron turns when open, without a transition
under Reduce Motion.

**When to use.** Advanced or rarely needed controls in a form or settings pane. Not for a failure's technical details
(FailureCard has its own) or the "Why?" of a BecauseLine.

## LinkButton / ButtonLink

**Purpose.** An action that should read as a link inside text or a dense row ("Show details", "Open docs").

**Props.** `children`, `onClick`, `tone` (`accent` · `muted` · `danger` · `inherit`), `size` (`sm` · `md` ·
`inline`), `underline` (`always` · `hover`; muted defaults to hover), `icon`, `trailingIcon`, `label`, `disabled`,
`type`, `pressed`, `current`, `busy`, `expanded`, `haspopup`. `ButtonLink` is the `<a href>` twin (`href`, `target`,
`rel`; `noopener noreferrer` is added for `_blank`). `linkButtonClass()` gives the classes for custom elements.

**When to use.** `<button class="link">`-style call sites. Navigation to a URL uses `ButtonLink`, actions use
`LinkButton`.

## Toolbar / ToolbarButton / ToolbarGroup / ToolbarSeparator

**Purpose.** A row (or column) of commands with roving focus (one tab stop, arrow keys move).

**Props.** `Toolbar`: `children`, `label` or `labelledBy`, `orientation` (`horizontal` · `vertical`), `loop`,
`surface`, `toolbarRef`, `onKeyDown`. `ToolbarButton`: `label`, `icon`, `glyph`, `kind` (`ghost` · `plain` ·
`primary` · `danger`), `size`, `iconSize`, `pressed`, `checked`, `expanded`, `haspopup`, `badge`, `badgeLabel`.
`ToolbarGroup`: `label`. Helpers: `useToolbarItem`, `useToolbarOverflow`, `toolbarFit`.

**When to use.** Raw `<div class="toolbar">` rows of buttons. One Toolbar per command row; groups split related
commands.

## ListRow

**Purpose.** One row of a list: lead icon, title, sub-line, meta and trailing content.

**Props.** `title`, `sub`, `lead` or `icon`, `meta`, `trail`, `actions`, `size` (`ListRowSize`), `selected`,
`current`, `active`, `disabled`, `danger`, `wrap`, `level`, `tip`, and one of `href` (link row, with `target`/`rel`),
`onClick` (button row) or neither (static row); `role` for listbox/menu use; `rowRef`, `onKeyDown`, `onMouseDown`.

**When to use.** Hand-built list items in sidebars, pickers and results.

## ApprovalCard

**Purpose.** Asks the user to approve one agent or guest action, with risk, scope and undo told up front.

**Props.** `who` (`agent` · `guest`), `kind` (`read` · `change` · `send` · `pay` · `delete`), `risk` (`low` ·
`medium` · `high`; derived from kind if omitted), `undoState` (`undoable` · `partly` · `no`), `title`, `source`, the four cells `what` / `where` / `cost` / `undo`, `because`, `riskLabel`, `alwaysScope`, `taskScope`,
`taskLabel`, `decisions`, `onDecide(decision)`, `decided`, `busy`, `error`, `expires` / `expiresAt`, `variant`,
`note`, `onReview` + `reviewLabel`.

**Variants.** `full` and `compact`. Decisions offered depend on risk: high-risk or irreversible actions never offer
"always" (`approvalDecisions`). Decisions are guarded by `GUARD_MS` against double clicks.

**When to use.** Every permission prompt raised by an agent or a guest.

## RemindMeDialog

**Purpose.** "Remind me" about one item of an app: a reminder of Mini's own that opens the item again from its notice and from
the Reminders page.

**Props.** `what` (`text`: what the reminder says; `about`: `{ app, params }`, the view params that open the item), `invoke`
(the app's own `mini.invoke`), `onClose`, `onSet(said, made)` (a line to say, such as "Reminder set for tomorrow at 9:00 AM"),
`evening` / `morning` (the person's own times, in minutes of the day).

**When to use.** From an item's "More" menu, as "Remind me about it…". It offers the few times that make sense now (in 1 hour,
this evening, tomorrow morning, next week), a day and time of one's own, and "Keep reminding until done". The app declares
`actions.invoke` for `platform.reminder.set.v1`. The times and the asking are pure, in `@mini/types/remindMe`. Keep names and
amounts that others must not see out of `text`: a notice can be read over a shoulder.

## BecauseLine

**Purpose.** One line that says why something is shown or happened ("Because you opened Atlas 3 times").

**Props.** `children`, `source` (`you` · `work` · `agent` · `org`), `variant` (`inline` · `rule` · `block`),
`lead`, `mark`, `detail` (expandable; `open` / `defaultOpen` / `onOpenChange`), `onNotThis` + `notThisLabel`, `rule`,
`locked` / `lockedBy`.

**When to use.** Under suggestions, automatic actions and ranked results.

## PaneMark / PanePositionMark

**Purpose.** Shows who owns a pane and its state; `PanePositionMark` shows where a pane sits in a split.

**Props.** `PaneMark`: `label`, `owner` (`PANE_MARK_OWNERS`: `you` · `agent` · `guest` · `private`), `state`
(`PANE_MARK_STATES`: `lit` · `dim` · `held` · `wait`), `detail`, `count`, `dot`, `onClick` (makes it a button; with `expanded`, `haspopup`). `PanePositionMark`: `position`
(`left` · `middle` · `right` · `dock`), `panes`, `focused`.

**When to use.** Pane headers and tabs in the shell's split layout.

## PermissionMark

**Purpose.** A compact mark of a permission's state.

**Props.** `state` (`granted` · `once` · `limited` · `denied` · `expiring`), `label`, `icon`, `detail`, `variant`
(`pill` · `mark`), `compact`, `onClick`, `expanded`, `haspopup`, `describedBy`. Glyph and word per state come from
`PERMISSION_GLYPH` / `PERMISSION_WORD`; `permissionText()` gives the spoken text.

**When to use.** Settings and app-detail rows that show what an app or agent may do.

## The home look (`mini-home`, `KindTile`, `pictureOf`)

Where: `ui/kit/src/parts/homeApp.tsx`, `homeApp.css`, `homePictures.ts`, `homeGlyphs.ts`. Bills, Habits, Chores, Countdowns, Cookbook,
Trips and the other home and money apps use it, so that they read as one family. An app that is a list of a person's own things takes it too.

1. In the app's `index.html`: `<body class="mini-home" data-tone="violet">`. The tone is one of `HOME_TONES`. It washes the top of the page,
   and dialogs and sheets know it too, because it stands on the body.
2. On the app's own elements: `mini-home-figure` for the one large line that says how things stand, `mini-home-label` for the name of a
   group of rows, `mini-home-list` for a list of rows (a kit `ListRow`, or rows of the app's own), and `mini-home-card` for anything else
   on a card. Rows have no rules between them. Do not set a card's corners, ground or shadow, or a label's type, in the app's stylesheet.
3. At the start of a row, a `KindTile`: a picture (`glyph`, from `homeGlyphs.ts`), a kit `icon`, or a letter (`text`), in a `tone`. Without a
   tone it is grey: for what is over, paused or put away. It is hidden from a screen reader, so the row's words must say the same.

Where the app knows the kind of a thing, it holds one table of glyph and tone for its kinds. Where it only has a name the person typed,
`pictureOf(name, other)` finds a picture from everyday words, and `toneOf(name)` gives a name a colour that stays with it. A new picture is
one line in `tools/icons/home-glyphs.json`, then `node tools/icons/generate.mjs`; a new word goes in `homePictures.ts`.

## SideHead

**Purpose.** The small heading over a group of rows in an app's side list: "Pinned", "Today", a project's name.

**Props.** `title`, `icon`, `count`, `tone` (`attention`), `open` + `onToggle(open)` (makes it a button that folds the
group), `attrs` (`data-*`, such as `useListMotion`'s key).

**Variants.** Plain words, or a fold with a chevron that shows on hover, on focus and while folded. The count shows while
folded, and always with `tone="attention"`. It stands beside its rows, not around them, so the rows stay in one container.

**When to use.** Hand-written `list-head`, `sec` or `cap` headings in a side list. `Disclosure` is for a form's or a
settings page's "More options". The Agent's list is the example ([agent-side-list](../agent-side-list.md)).
