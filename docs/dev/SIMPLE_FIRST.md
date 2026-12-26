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
8. **One thing has one name and one place.** The same action reads the same in a button, a menu, the command bar and a
   toast ("Open in new window", never also "Pop out", "Detach" and "Pop pane out"). Draw it once on a screen: if the header
   has it, the menu beside it does not. Two different things never share a name ("recipe" is a Recipes recipe, not a layout).
9. **Say what it does for the person, then stop.** A helper line is one short sentence (about 15 words). Say what they get or
   what changes, not how it works inside. If a control needs a paragraph, the control is wrong: split it, rename it or put it
   under "Technical details". Do not write lines that praise Mini or explain why we built it.
10. **Ask once.** A flow asks only what it cannot work out, on as few screens as it can: a person alone on their computer is
    not asked "Who is this for?", and a screen that only says what the next screen will say goes. A question for permission
    leads with what will happen in plain words, offers one yes and one no, and keeps the wider yeses under "More ways to
    allow". Never fold away a risk: anything that sends, pays, deletes or reaches further than before stays in sight.
11. **Nothing typed, little shown.** A search or command bar with an empty box shows what this person used last and a few
    good places to start, not everything it can find.

## How to do it in this repo

Use what is already here before inventing a pattern.

| You want to | Use |
| --- | --- |
| Hide extra rows in a settings page | `<MoreOptions summary="More privacy options">` from `pages/settings/SettingsUi.tsx`. Its rows stay in the DOM, so search jumps still find them. Pass `open` when what it hides has a value or needs attention. |
| Add a Settings section | A tab under one of the ten items of `SETTINGS_NAV` (`ui/shell/src/pages/settings/nav.ts`), with everyday `keywords`; `advanced: true` draws it last. The side list stays at ten, so do not add an item. |
| A long list in a card | `LongList` (six rows, then "Show all"), or the shared list it already uses. |
| Extra rows in a shell menu | `MoreFold` (`frame/MoreFold.tsx`, rules in `frame/menuFold.ts`): a "More…" row that shows the rest in place (the kit has no submenu, and `frame/popups.audit.test.ts` refuses hand-made menus). |
| More extra rows than one list can hold | `MenuGroup` + `useMenuGroups` from the kit: named groups that open in place, one at a time, the last one open again next time. A group of one row is that row. The Browser's More menu is the example ([browser-menus](../design/browser-menus.md)). |
| Extra rows in a sidebar list | The shared `EarlierFold` row in `frame/sidebar/rows.tsx`. Chats, tasks and sessions keep about five rows in sight: every row that is open, working, waiting on you, unread or badged stays, however many there are, and the most recent from this part of the day fill what is left of the five (`splitEarlierNodes` / `splitEarlierEntries` in `state/sidebarModel.ts`); the rest sit in an "Earlier today" / "Earlier" row that opens in place and remembers being opened on this device. |
| An overflow menu in an app | The kit's `Popover` + `MenuItem` (+ `MenuSep`) opened by an `IconButton icon="more" label="More"` with `haspopup`. |
| A list of a person's own things (bills, chores, trips) | The home look: `mini-home` on the body, `mini-home-list` and `KindTile` from the kit ([kit-parts](../design/design-system/kit-parts.md)). One large line on top says how things stand, and each row starts with a picture of what it is. |
| A technical detail | A muted secondary line, a `title`, or `<details><summary>Technical details</summary>`. |
| Help people find something the Agent can do | One line in `sdk/types/agentIdeas.ts`. Home, a new chat, the side panel and the Agent's list all draw from it, so do not add a banner, a tip or a card of your own ([agent-ideas](../design/agent-ideas.md)). |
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
| Launcher, command palette, palette, search bar (⌘K) | Command bar |
| Ask, Full and Read mode; Full access | Ask first, Make changes in Mini, Look only (a recipe that also sends and deletes: Run every step) |
| Always allow (when it ends) | Allow for a while |
| Denied | Not allowed |
| organization, summarize, customize | organisation, summarise, customise |
| Kin | Related tabs |
| Lasso | Select part of the page / Selection shortcuts |
| Rail | Icons only |
| Launcher strip | Sidebar only |
| Tab Zero | To do |
| Relay, Mini Relay (in menus) | Use Mini from another device / Remote |
| Portal (as a verb or first word) | Organisation ("Join an organisation") |
| MCP, MCP session | Connected agent / Other AI assistants |
| Harness | Which assistant runs your chats |
| Sub-agent, sub-task, fan-out | Helper; "3 helpers", each named by what it does ("Check the prices") |
| Engine (browser) | How Mini browses |
| Ensemble | Double-check |
| Worktree | Its own folder copy |
| Packet | Pack of pages |
| Reflow | Text only |
| Tokens (context) | Conversation memory |
| Run desk / Joint runs | Agent runs / Runs with partners |
| Trust ledger, a yes, strike a yes | What you've allowed, permission, remove |
| Runtime (a window) | Window |
| Detach, pop out, pop pane out | Open in new window |
| Environment (where Mini runs) | Computer |
| Tunnel, quick tunnel, named tunnel | Temporary address, your own address |
| Pair, paired session | Connect, connected device |
| Connect a portal | Join an organisation |
| Provider (models) | AI service |
| Skin, chrome, strip | Look, window bars, sidebar |
| Sunk, receipt, molt | Say the thing itself: "Tabs in Later", "What Mini keeps on this device" |
| Stones, Cairn | Pane notes |
| Tape | Desk history |
| Fork (of the desk) | Copy, opened as a new room |
| Cable, plug, unplug | Connection, connect, disconnect |
| Seam | What moved between panes |
| The Commons | Panes standing around you |
| Cue sheet, cue | Meeting plan, step |
| Chord | Shortcut |
| Show calls | Show commands |
| Wipe (a theme) | Sweep |
| Ambient rim | Light on busy panes |
| Stain | Web text (kept, or about to be sent) |

`ui/shell/src/oneName.test.ts` fails when one of the first names in this table comes back, and
`ui/shell/src/pages/settings/settingsPaths.test.ts` when a message names a place in Settings that is not there. Write the whole
path, as Settings shows it ("Settings › Advanced › Labs").

## Before and after

| Before | After | Why |
| --- | --- | --- |
| "Quick tunnel. It does not carry Server-Sent Events (SSE)." | "Temporary address (easiest)" | Say what they get; the rest is a technical detail. |
| "Every lasting yes, where it applies and when it ends. Strike one and the agent asks again next time." | "What the agent may do without asking. Remove one and it asks again." | Everyday words, two short sentences. |
| "Who is this for?", "Install Notes?", "Review install", "Notes is ready" | One screen: what Notes can reach, and Install | A person alone has one answer to the first two. |
| 18 controls in the layout menu | 1, 2 or 3 panes, saved layouts, "More layouts…" | Most people want one of three things. |

## Before you open a pull request

- [ ] The screen has one obvious primary action.
- [ ] Toolbars, navs, tabs, menus and cards are inside the budgets above, or the PR says why not.
- [ ] Nothing that needs a selection, a setup or a non-zero count is shown before it applies.
- [ ] No codenames, ids, JSON, setting keys or command syntax in visible labels.
- [ ] The action has one name everywhere, and is drawn once on the screen.
- [ ] Helper lines are one short sentence. Read them aloud to somebody who has never seen Mini.
- [ ] Anything that sends, pays, deletes or reaches further is still in sight, not folded away.
- [ ] Everything that moved is still reachable: by its "More" toggle, by search, by its route, by its shortcut.
- [ ] Tests that matched the old labels are updated, and one test shows the moved thing can still be reached.
- [ ] You looked at it in light and dark, narrow and wide, and with the keyboard (CONTRIBUTING).
