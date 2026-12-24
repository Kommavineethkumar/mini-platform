# Labs promotion sheet: Answers you can press, Talk and point, Live board

Date: 2026-12-18. Status: decision sheet, nothing switched. Read-only survey; no lab's default was changed.

## The budget

`docs/design/default-surface.md` caps default-on labs at **ten**. Nine are taken today (`defaultOn: true` in
`ui/shell/src/state/labs.ts`): Kin, Change it by pointing, What it can touch, The bar knows the pane, Pre-mended, Gravity,
Tide, The data receipt, Accessibility that previews. **One place is free.** Promoting more than one means retiring or
demoting one of the nine first (rule in default-surface.md, "Adding to the list").

The rule a default-on lab must meet: fully working, waits on nothing from the host, and never lets the Agent do more
without asking.

## The three candidates

| Lab | Id / switch | Where | Rule check | Risk if on by default |
|---|---|---|---|---|
| Answers you can press | `genui`, app switch `labsGenUi` (Agent), `labs.ts:1420` | Agent chat | Built from Mini's own parts only, nothing loads or runs; end-to-end test landed 2026-12-10 | Low: new chat content only appears when the Agent chooses `show_ui` |
| Talk and point | `talkpoint`, core switch `labs.talkpoint`, `labs.ts:287` | Voice, while it listens | Never seen in a running Mini (design survey, 2026-12-18) | Medium: touches Voice and pointer capture; untested in real use |
| Live board | `liveboard`, app switch `labsLiveBoard` (Agent), `labs.ts:1632` | Agent chats, with Canvas installed | Depends on Canvas being installed; phase 5 (separate boards) not built; two-person test not confirmed | Medium-high: opens a pane beside chat on Automatic, which adds to the first screen |

Related: `rapid` (Several takes at once, Builder, `labs.ts:1427`) shipped with the same generative-UI work and is a
Builder-only surface; it can stay in Labs without affecting the decision.

## What to verify in a running Mini before promoting

**Answers you can press (`genui`)**
1. Turn it on in Settings › Labs. In Agent chat, ask for something that needs a choice ("help me pick a theme").
2. A form or choice set appears; pressing a choice sends it back as the answer; keyboard-only works (Tab, Enter, Esc).
3. Screen reader announces the form and the sent answer.
4. Turn it off: the Agent falls back to plain text, no empty boxes.

**Talk and point (`talkpoint`)**
1. Turn it on; start Voice; while talking, click to pin two things and draw around one.
2. The Agent's message carries the words and the marks; marks clear afterward.
3. Stop Voice mid-sentence: no pins left on screen, pointer returns to normal.
4. Works with Voice local speech off and on.

**Live board (`liveboard`)**
1. With Canvas installed, run an Agent task on Automatic: the board opens beside the chat and fills as steps run.
2. Move or delete a card: the Agent's next step reflects it.
3. Uninstall Canvas: no board, no broken pane, no controls shown.
4. Two people on one board (the planned test) behaves.

## Defaults chosen (instead of questions)

- **Promote `genui` into the free place** once its four checks pass. It meets the rule most clearly and adds the most
  Agent capability per pixel.
- **Keep `talkpoint` and `liveboard` in Labs** until each passes its checks in a running Mini; revisit Live board after
  its phase 5 and the two-person test.
- The promotion change itself is: `defaultOn: true` on the `genui` entry, add "Answers you can press" as item 10 in
  `docs/design/default-surface.md`, in the same commit.

## Evidence from code and tests (2026-12-18)

Read-only check of code and tests, no running Mini. Runs today: `ui/genui` 85 passed (3 files); `apps/agent` tests matching
"surface" 34 passed (4 files: surface 14, surface-card 9, background-surface 6, surface-button-reachability 5).

| # | Check | Verdict | Code | Tests |
|---|---|---|---|---|
| 1 | Form or choice set appears; pressing sends it back | Covered | `apps/agent/src/ui/SurfaceCard.tsx:50-56` (press goes to `surfaceActed`), `:62` draws the surface; `ui/genui/src/surface.tsx:68` (Button) | `surface-card.test.tsx:119` "hands a press and what was typed to the run that waits", `:141` "an open surface sends the action once...", `:171` "says so when the message did not go out"; `surface.test.ts:111` "show_ui: wait true"; `surface.test.tsx:97` "writes what is typed ... an action pressed afterwards carries it"; end-to-end `tools/e2e/genui.e2e.mjs:273` (not re-run) |
| 2 | Keyboard only (Tab, Enter, Esc) | Partly | Controls are Mini kit parts (real buttons, `surface.tsx:3`), so Tab and Enter come from the kit. No Esc handler anywhere in `SurfaceCard.tsx` or `surface.tsx`; "Skip" (`SurfaceCard.tsx:72-76`) is the only dismiss | No test presses a key. `surface.test.tsx:160` only covers a disabled button |
| 3 | Screen reader announces form and sent answer | Partly | `SurfaceCard.tsx:59` `<section aria-label="The agent shows: ...">`, `:62` `<fieldset disabled>`, `:69` `role="alert"` for a failed send. No `aria-live` for the new surface or the sent answer | No test asserts any aria attribute or announcement |
| 4 | Switch off: plain text, no empty boxes | Covered for the model; partly for old cards | Gate: `apps/agent/src/core/loop.ts:1504` (`surfaceUi = opts.labsGenUi === true && view && not sub/bot/work/trigger/dry-run`), `:2276` refuses a stray call; prompt line `core/surface.ts:65` only added when on; setting read strictly `types.ts:2138` | `surface.test.ts:38` "is absent, with its prompt text, while the switch is off" (no tool, no prompt, no catalog), `:63-78` headless and unknown-tool cases; e2e `genui.e2e.mjs:253` (not re-run). Not tested: an old surface in a chat after the switch is turned off (`SurfaceCard.tsx:64` shows "This can no longer be shown" only when not drawn) |

Gaps to close or check by hand before promoting: Esc (not built), an announcement when the card appears and when the
answer is sent (not built), a test for each, and the off-after-on chat history case.

**Update (2026-12-18, later):** Esc and the announcements are now built and tested. Checks 2 and 3 are covered by code
and tests. Esc on a card that the run waits on does the same as Skip, and a field that used Esc first keeps it. A polite
`role="status"` region says "The agent asks: <title>", then "Sent." or "Skipped." The code is in `SurfaceCard.tsx`;
the new tests in `surface-card.test.tsx` are "Esc skips a card the run waits on, the same as Skip", "Esc does nothing on
a card no run waits on" and "tells a screen reader the card arrived and that the answer was sent". Still open: the
off-after-on chat history case, and the run in a live Mini (including a real screen reader).

**A run in a live Mini is still needed** for all four checks in the section above; none of this replaces it.

**Update (2026-12-24):** the off-after-on case is covered: `surface-card.test.tsx` "a card from before the switch went off
still reads in the chat, with what was answered". An answered card stays readable and can't be pressed again. What is left
before Answers you can press can take the free place is the run in a live Mini, with a keyboard and a real screen reader.
Some labs were renamed in plain words since this sheet was written; the names on by default are in
`docs/design/default-surface.md`.
