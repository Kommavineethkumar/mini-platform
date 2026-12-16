# Simple first

Mini has a lot of power in it: layouts, agents, rules, labs, relays, portals, engines, recipes. None of that is a problem.
Showing all of it at once is. A person who opens Mini for the first time should see a calm screen, one obvious next step,
and words they would use themselves. Everything else stays one press, one search or one shortcut away.

This page is the rule for every change that a person can see, in the shell (`ui/`) and in every app (`apps/`). It sits
next to [CONVENTIONS](CONVENTIONS.md) (words, tokens, accessibility) and [`docs/design/default-surface.md`](../design/default-surface.md)
(the budget of default-on features). App authors get the same rule in [`developer/ui-guidelines.md`](../../developer/ui-guidelines.md#simple-first).
Coding agents load it as the `simple-ui` skill (`.claude/skills/simple-ui/SKILL.md`).

## Who we design for

Design for a busy person who is not technical, may not read English as a first language, and is using Mini between
other things. They do not know our codenames, they will not read a paragraph to learn a control, and they judge the whole
product by the first screen. Power users are real too, and they are well served when the extra controls are easy to find
again: in a "More" menu, under "Advanced", in the command bar (⌘K), in Settings search, or on a shortcut.

Mini is used in many places and cultures. Words, icons and colours do not mean the same thing everywhere, so:

* **Say it plainly instead of being clever.** No idioms, puns or metaphors in labels ("Leash", "Stain", "Tide", "Kin",
  "Cairn" are names for us, not for people). A label should survive a machine translation.
* **Pair icons with words** on anything that is not universal (play, close, search, back). A row of look-alike icons is a
  puzzle, not a toolbar.
* **Colour is never the only signal.** Red is luck in some places and danger in others; say the state in words too.
* **Respect the person's time and attention.** One banner at a time, no nagging, no badges for things that need nothing.
* **Be polite and neutral.** Calm sentences, no blame, no slang, no exclamation marks (see CONVENTIONS, Copy and UX writing).

## The rules

1. **One clear primary action per screen.** Use the kit's primary button for the thing most people came to do. Everything
   else is secondary, ghost, or in a menu. Two buttons that do the same thing is a bug: keep one.
2. **Budgets for what shows by default.**
   * A toolbar or header shows **at most about 6 controls** (plus the primary action). The rest go in one "More" menu.
   * A navigation list (sidebar, Settings, an app's side tabs) shows **at most about 10 rows** before a "More" group. The sidebar as a whole stays within about 10 rows; each chat, task or session list keeps about five of them in sight so several lists fit in that budget.
   * A row of tabs shows **at most about 5 tabs**. The rest go behind a "More" tab, select or menu.
   * A menu shows **at most about 10 rows**; longer lists open more rows in place with a "More…" row.
   * A settings card shows **at most about 6 rows**; the rest go under a "More options" disclosure.
   * A form shows the fields most people fill; optional fields go under "More details", opened automatically when any of
     them already has a value.
   * **One banner or notice at a time**, the most important one, with "N more" to see the rest.
3. **Show it when it applies, not before.**
   * Actions that need a selection appear when something is selected; they are not a row of greyed-out buttons.
   * A filter chip or tab whose count is 0 is hidden, unless it is the one selected.
   * A control for a feature the person has not set up (Relay, an organisation, a lab) is hidden until it is set up or in use.
   * A choice with only one option (one workspace, no organisation) is not shown as a choice.
   * A setting with a few values that most people flip between two of (1, 2 or 3 panes) shows **one toggle** for the common
     flip in the bar, and the full choice in the menu beside it. Keyboard shortcuts keep every value one key away.
4. **Plain words in front, exact words behind.** The visible label uses everyday words; the technical name can live in a
   `title`, a muted secondary line, a "Technical details" disclosure or the docs. Never show raw ids, JSON, manifest keys,
   token counts, command-line syntax or setting keys (`shell.startInStrip`) as the main text.
5. **Nothing is removed, only placed.** Progressive disclosure must keep every feature reachable:
   * Settings search finds every section and row, including the ones in a collapsed group (`searchSettings` runs over the
     full list, and `focusSetting` opens any closed `<details>` around the row it jumps to).
   * A deep link or route to a collapsed item opens it and shows where it is.
   * Keyboard shortcuts and command-bar entries keep working for everything that moved into a menu.
   * A disclosure remembers that the person opened it when that helps (localStorage, per device), and opens itself when
     what it hides already has a value or needs attention (a badge, an error, a non-default setting).
6. **Defaults do the work.** Pick the safe, common choice so most people never open "Advanced". If a step in a flow can be
   skipped by most people, it is not a step: offer it at the end or in Settings.
7. **Empty screens offer plain starters**, not commands. "Summarise my notes", not `/summarize-notes`.

## How to do it in this repo

Use what is already here before inventing a pattern.

| You want to | Use |
| --- | --- |
| Hide extra rows in a settings page | `<details class="set-disc">` with a `<summary>` that names what is inside ("More privacy options"), as in `pages/relay/index.tsx`. Rows inside stay in the DOM, so search jumps still find them. |
| Hide extra Settings sections | The `MORE_SECTIONS` set in `ui/shell/src/pages/settings/index.tsx`: they show under a "More settings" toggle and whenever one of them is open. Keep `GROUPS` as it is so links and tests still hold. |
| Extra rows in a shell menu | A "More…" row inside the same `<Popover>` that flips a `useState` flag and shows the rows in place (the kit has no submenu, and `frame/popups.audit.test.ts` refuses hand-made menus). |
| Extra rows in a sidebar list | The shared `EarlierFold` row in `frame/sidebar/rows.tsx`. Chats, tasks and sessions keep about five rows in sight: every row that is open, working, waiting on you, unread or badged stays, however many there are, and the most recent from this part of the day fill what is left of the five (`splitEarlierNodes` / `splitEarlierEntries` in `state/sidebarModel.ts`); the rest sit in an "Earlier today" / "Earlier" row that opens in place and remembers being opened on this device. |
| An overflow menu in an app | The kit's `Popover` + `MenuItem` (+ `MenuSep`) opened by an `IconButton icon="more" label="More"` with `haspopup`. |
| A technical detail | A muted secondary line, a `title`, or `<details><summary>Technical details</summary>`. |
| A new default-on feature | Add it to `docs/design/default-surface.md` and keep that budget at ten. |

**Change labels, not ids.** Routes, section ids, action ids, `data-setting` keys and aliases stay the same so links,
shortcuts and the agent's actions keep working. When an old name is retired from the screen, keep it as a search keyword or
an alias so people who learned it still find the thing.

**Grep the tests before you rename.** Many UI tests find controls by their visible text or `aria-label`. Update them in the
same change, and add a test that the moved control is still reachable (behind its "More" toggle, by search, or by route).

## Words to retire from the screen

These are names we use while building. Show the plain words instead; the old word can stay in search keywords and docs.

| Internal word | Say instead |
| --- | --- |
| Kin | Related tabs |
| Lasso | Select part of the page / Selection shortcuts |
| Rail | Icons only |
| Launcher strip | Sidebar only |
| Tab Zero | Inbox |
| Relay, Mini Relay (in menus) | Use Mini from another device / Remote |
| Portal (as a verb or first word) | Organisation ("Join an organisation") |
| MCP, MCP session | Connected agent / Other AI assistants |
| Harness | Which assistant runs your chats |
| Engine (browser) | How Mini browses |
| Ensemble | Double-check |
| Worktree | Its own folder copy |
| Packet | Pack of pages |
| Reflow | Text only |
| Tokens (context) | Conversation memory |
| Run desk / Joint runs | Agent runs / Runs with partners |

## Before you open a pull request

- [ ] The screen has one obvious primary action.
- [ ] Toolbars, navs, tabs, menus and cards are inside the budgets above, or the PR says why not.
- [ ] Nothing that needs a selection, a setup or a non-zero count is shown before it applies.
- [ ] No codenames, ids, JSON, setting keys or command syntax in visible labels.
- [ ] Everything that moved is still reachable: by its "More" toggle, by search, by its route, by its shortcut.
- [ ] Tests that matched the old labels are updated, and one test shows the moved thing can still be reached.
- [ ] You looked at it in light and dark, narrow and wide, and with the keyboard (CONTRIBUTING).
