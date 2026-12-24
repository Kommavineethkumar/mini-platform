---
name: simple-ui
description: Keep Mini's screens simple for everyday people while every feature stays reachable. Use whenever you add or change anything a person sees in Mini, in the shell (ui/) or in an app (apps/): a toolbar, menu, nav, tab row, settings page, form, first-run step, empty state, banner or label.
---

# Simple first

Mini has many features. A person should still meet a calm screen with one obvious next step and words they would use
themselves. The full rule, with the repo's patterns and the list of words to retire, is `docs/dev/SIMPLE_FIRST.md`. Read it
before your first UI change in a session. This is the short version.

## While you build

1. **Ask who this is for.** A busy, non-technical person who may not read English first. If they would not need the
   control on most days, it does not belong on the first screen.
2. **Pick the one primary action** for the screen and make it the only primary button. Remove duplicates.
3. **Stay inside the budgets:** about 6 controls in a bar, 10 rows in a nav or menu, 5 tabs, 6 rows in a settings card,
   one banner at a time. Put the rest behind "More" or an "Advanced" / "More options" disclosure.
4. **Show it when it applies:** selection actions only with a selection, chips and tabs only with a count above 0, controls
   for a feature only once it is set up or in use, choices only when there is more than one option.
5. **Plain words in labels.** No codenames (Kin, Lasso, Rail, Tab Zero, Relay, MCP, harness, engine, ensemble, worktree,
   packet, reflow, tokens), ids, JSON, setting keys or command syntax as the main text. Put exact terms in a `title`, a
   muted line or "Technical details". Icons get words unless they are universal.
6. **Keep it reachable.** Nothing is removed, only placed:
   - Settings search must still find it (`searchSettings` runs over the full list; `focusSetting` opens closed `<details>`).
   - Its route or deep link opens it and reveals the group it sits in.
   - Its shortcut and command-bar entry still work.
   - A disclosure opens itself when what it hides has a value, a badge or an error.
   - Never fold away a risk: what sends, pays, deletes or reaches further than before stays in sight.
7. **Change labels, not ids.** Keep routes, section ids, action ids, `data-setting` keys and aliases. Keep a retired name as
   a search keyword or alias.

8. **One name, one place.** The same action reads the same in every button, menu, command and toast, and is drawn once on a
   screen. Look for the name already in use before you write a new one.
9. **Helper text is one short sentence** (about 15 words) about what the person gets. Inner workings go under "Technical
   details".
10. **Ask once.** No screen that only announces the next one, and no question with a single sensible answer.

## Patterns to reuse

- Settings rows: `<MoreOptions summary="More … options">` (`pages/settings/SettingsUi.tsx`).
- Settings sections: a tab under one of the ten items of `SETTINGS_NAV` (`pages/settings/nav.ts`); never an eleventh item.
- Shell menus: `MoreFold` (`frame/MoreFold.tsx`), a "More…" row that reveals rows in place (no submenus;
  `frame/popups.audit.test.ts`).
- App overflow: kit `Popover` + `MenuItem` opened by `IconButton icon="more" label="More"`.

## Before you finish

- Grep the tests for every label or `aria-label` you changed and update them in the same change.
- Add or keep a test that shows the moved control can still be reached.
- Check light and dark, narrow and wide, and the keyboard.
- In your report or PR, list what moved behind "More", what was renamed (old → new), and anything you left over budget and why.
