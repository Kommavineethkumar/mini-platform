# Prompt 20 — Mini default layout, customization, and collaboration: decision brief

Checkout: `main @ 246fbc1`, 2026-11-21. Research only; no interface changes.
Evidence labels: **[CODE]** read in source · **[TEST]** covered by a passing test · **[W3C]/[DOC]** checked public source · **[U]** unverified (from memory or a page that wouldn't load) · **[J]** my judgement.
**Read this first:** no participant research has been run. The accessibility pass was a static expert review (reading code and tests). It did not use real users, a screen reader, zoom, or high contrast. Every recommendation below is a hypothesis to test, not a decision backed by user evidence.

## 1. What actually ships today

- **Landing:** On first run, or when the layout is empty, Mini opens the first launchable app in `APP_ORDER` (`store.ts:1011-1015`) [CODE]. Panes, sidebar state and browser tabs are restored from localStorage. **Editor tabs are not restored** (in-memory only; `apps/editor/src/App.tsx:34`) [CODE].
- **Home Desk, Focus Stack and Resume are design concepts only.** None of them exist in code (status doc line 56) [CODE].
- **Navigation:** The sidebar is on by default (252px). It can be hidden, collapsed to a 68px rail, or snapped to preset widths. A hidden sidebar reveals on hover. The command palette is the only full alternative way to navigate [CODE][TEST].
- **Arranging panes:** Pane resize works from the keyboard, with ARIA and an Escape cancel (Ctrl+Alt+arrows) [CODE][TEST]. Moving, docking and popping out panes have no proven non-drag path [CODE].
- **Customization:** Mini has a layout editor (spacing, sizes, order, visibility), "Customize actions…" for the top bar per app (with "Reset to default"), sidebar pins and folds, and saved layouts kept in localStorage.
- **Reset and undo:** These two findings looked like they conflicted. Both are correct:
  - `layoutEdit.revert` ("Revert layout to original", `commands.ts:160`) only turns off *My layout*, meaning the cosmetic edits from the layout editor.
  - **Nothing resets the pane arrangement, and pane moves can't be undone** [CODE].

## 2. Recommended default layout [J, informed by the evidence]

**Default: the sidebar shell that ships now, plus one new Resume entry. No Home Desk overview page and no Focus Stack mode.**

1. **Open where the person left off.** Restore panes as today, and also restore editor tabs. Show a small, dismissable **Resume strip** (in the top bar or at the head of the sidebar) listing what was open and what changed since last time. It must not take keyboard focus by itself. Announce it once through the existing live region. Supporting evidence: VS Code `window.restoreWindows` defaults to restoring [DOC]; NN/g found people rarely customize, so defaults carry most of the experience [DOC].
2. **Keep the sidebar visible by default, and make "hidden" an opt-in Focus mode.** Visible navigation with landmarks is easier to find and better for screen readers (ARIA APG landmarks) [W3C]. A hover reveal can't be found from the keyboard, so Focus mode needs a keyboard shortcut and a palette command.
3. **First run only:** start with a three-item launcher (Browser / Editor / Agent) instead of an arbitrary first app.
4. **Don't build Home Desk as the default.** It adds a click before the work. If people want an overview, reach it from Resume ("see everything") rather than as the landing page.

## 3. What users can customize: promote / simplify / hide / defer

| Promote | Simplify | Hide by default | Defer |
|---|---|---|---|
| A **Restore default layout** palette command that also resets pane arrangement, with one-step undo | Combine "Revert to original" and "Use my layout" into one toggle labelled *My layout: on/off* | Layout & Runtime Lab, magnet overlay | Adaptive or automatic rearranging (Findlater & McGrenere: users prefer layouts they control; adaptive layouts are unpredictable [DOC]) |
| Saved layouts as **named presets** (Recipes) | One home for the sidebar width detents (instead of grip, editor and settings) | Per-app top bar action editing (keep it, but out of first-run sight) | Free-form floating windows |
| Keyboard **Move pane to… / Swap / Dock** commands (WCAG 2.5.7 [W3C]) | | | |

## 4. Accessibility gaps, by priority (static review)

1. **F-5:** Sidebar and pane grips use `outline: none` and rely on an `::after` indicator. This is a possible blocker under 2.4.7, 2.4.11 and 1.4.11. Check it visually on screen.
2. **F-2:** Moving, docking and popping out panes have no single-pointer or keyboard alternative (2.5.7).
3. **F-9:** Restore and resume give no announcement and leave focus unmanaged (4.1.3, 2.4.3).
4. **F-7:** Text at 200% and reflow at 320px have not been tested (1.4.4, 1.4.10). Panes should collapse to tabs when narrow.
5. Token contrast passes in the light theme. The dark theme hasn't been checked.

## 5. Collaboration: shipped, partial, missing

**Shipped [CODE][TEST]:**
- Portal: orgs and roles, audit, presence over SSE, messaging with mentions, notifications, read-only snapshots, approvals, task dependencies and blockers (cycle check `tasks.rs:1371`), federation.
- Team Board: presence, mentions, a blocked-move dialog, and a "run with Agent" handoff.
- Shared rooms for Canvas and Notes, with live cursors and selection.
- Approval and changes-requested review for agent tasks.

**Partial:**
- Notes are last-writer-wins, not CRDT.
- Canvas has cursors but no anchored comments (Prompt 19).
- The shell's `IncomingReview` component installs packages. It is not a teammate review inbox.
- Skill versions are published, but agent runs don't record which version they used (Prompt 18).

**Missing:** a unified inbox in the shell, comments anchored to frames or lines, version history and restore for Notes and Canvas, follow mode, huddles or voice, and a "share this view" link from Browser or Editor.

## 6. Parity: what users bring with them from Figma, Notion, Linear, Slack, GitHub, Zed and VS Code

| Expectation | Status in Mini | Class |
|---|---|---|
| See who's here (presence/avatars) | Canvas, Notes, Board ✓; shell ◐ | Table stakes |
| @mention → one inbox | Mentions ✓; inbox split across Portal/Board | **Table stakes, gap** |
| Comment on a specific thing | ✗ | **Table stakes, gap** |
| Edit without losing work (conflict-free) | Notes is last-writer-wins | **Table stakes, gap** |
| Version history / restore | ✗ (Notes/Canvas) | Table stakes |
| Share a link with view/edit permission | Snapshots read-only ✓ | Mostly met |
| Review agent output like a PR (Copilot / GitHub [DOC]) | Approvals ✓ | **Differentiator, mostly built** |
| Follow mode (Figma, Zed) | ✗ | Nice-to-have |
| Huddles / voice | ✗ | Defer (Slack/Teams cover it) |
| SSO/SCIM, enterprise admin | ✗ | Defer for small teams |

Live Share's status is unclear: a Visual Studio 2026 note may say it is deprecated. Treat it as [U], not as a market signal.

## 7. Improving the collaboration that already exists (ranked)

1. **One shell inbox.** Collect mentions, review requests, task assignments and blocker changes in one place, with read state and keyboard navigation. Build it on Portal notifications, which already exist.
2. **Anchored comments.** Pin comments to a Canvas frame (Prompt 19) or an editor line, and reuse Portal messaging threads.
3. **Notes conflict safety.** Start by detecting conflicts and showing them, so an edit is never silently overwritten. Move to CRDT later.
4. **Agent result → teammate review** in the shell. Prompt 14 already exists in Board, so expose it where people work.
5. **"Share this view"** for Browser, Editor and Canvas, using Portal snapshots.
6. **Presence in the shell.** Show who's in this project or file, using the existing SSE presence.

## 8. Research plan (needs approval before any participant contact)

- **Participants:** 6–8 solo users and small-team members. Include at least 2 keyboard-only users, 1–2 screen reader users (VoiceOver/NVDA) and 1 user of enlarged text.
- **Arrangements to compare:** A (today's sidebar shell + Resume strip, the recommendation), B (Focus mode / hidden sidebar), C (Home Desk overview mock).
- **Tasks:**
  - pick up yesterday's work
  - arrange Browser, Editor and Agent without the mouse
  - find and review a teammate's shared item
  - restore the default layout
- **Measures:** completion, time, errors, wrong turns, which layout people want as default and why. Separate first-time use from daily use.
- **Success:** A is at least as good as B and C on completion, with no blocker for assistive-tech users.

## 9. Decision

**Recommend now:** the sidebar shell as default, plus Resume, editor tab restore, Restore default layout with undo, and keyboard pane moves.
**Defer:** Home Desk as the landing page, adaptive layout, huddles, enterprise admin.
**Not tested:** everything above with real users; the dark theme; zoom and reflow; screen-reader behaviour; matrix cells marked [U].
