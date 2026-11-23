# Feature evidence matrix

Baseline: commit 5ddc72ff61b835dc4a1f4e0be793b0d3f8c43c76, measured 2026-11-23 (docs/release/baseline-2026-11-23.md; failures in docs/release/open-items.md). Spec: docs/superpowers/specs/2026-11-23-release-hardening-design.md, lines 60-81.

Built from three sources: the apps/ directories and manifests, the per-prompt claims in the handoff, and the check() calls each tools/e2e script makes.

## How to read it

- **Proof**: the script and check that drove the real binary through the feature. `none` means no e2e script or test does.
- **Baseline**: pass, fail, inconclusive or not run, as recorded in the baseline. A GAP line printed by a script is recorded as inconclusive.
- **verified**: a tools/e2e script drove the real binary through the feature, or a Rust or vitest test drove the real code path (spec line 81), and it passed in the baseline. Not from reading source, a test against a stub of the thing being proven, or an app id mentioned in a script. Check the Kind column for which.
- **blocked**: the script failed and open-items.md gives the failure a blocker class (line cited).
- **unproven**: no passing script or test drives the feature in the baseline. It is a working status that must be empty before the release cut: each unproven row is fixed, proven or hidden by then.
- **hidden**: the feature has actually been removed from the user's reach through the policy or catalog mechanism (spec line 91), and the row names the entry that hides it. No row is hidden yet; the retired Voice Island is the one to check.
- **Kind**: `e2e` is a tools/e2e script driving the real binary; `test` is a Rust integration test or vitest test that drives the real code path (spec line 81), with its file and test names in the Script column; `none` is no proof. The release rehearsal weighs the two differently.
- **fixed**: unused. Nothing has been fixed in this phase.
- Rows credited to a collab.e2e.mjs scenario rely on a script that exits 1 and is not in the gate; the scenario's own ok line passed. Scenario meaning is from its name and comments, not the full body.
- phone-review.e2e.mjs passed 17 of 17 but drives the review_fixture example, not the shipping binary, so it is not credited as e2e; CO-12 is credited to the Portal's phone_review.rs test instead.
- Persistence across restart: no script or test restarts a host and reopens an app, so every app's persistence row is unproven.

## Shell and host

| ID | Feature | Script › check | Baseline | Kind | Status | Notes |
|---|---|---|---|---|---|---|
| SH-01 | Desktop app launches (native Wry window) and shows the shell | none | not run | none | unproven | Every script runs a headless host from the debug binary; none opens the desktop window. PUNCHLIST PL-30/PL-34 call macOS window and shortcut code done but not run on a Mac. |
| SH-02 | Headless host starts and serves the shell (`mini serve`) | none | not run | none | unproven | Started by tools/e2e/lib.mjs startRealHost in every real-binary script, but no check asserts it by name, so it is not credited. |
| SH-03 | Reopen Mini and land back in the right context (P2) | none | not run | none | unproven | merge-audit: merged (p2-reopen-parity). No script restarts the desktop or host and reopens. |
| SH-04 | First run and onboarding (first-run choice, workspace step, Portal setup in first run, P5) | none | not run | none | unproven | Code present: ui/shell/src/pages/onboarding, FirstRunChoice. No script. |
| SH-05 | Recovery key shown at onboarding (copy, download, print) and re-issued in Settings | none | not run | none | unproven | PUNCHLIST PL-59 marks it done. No script. |
| SH-06 | Saved layouts, layout picker and layout history | none | not run | none | unproven | Code present (savedLayouts, layoutHistory, LayoutPicker). No script. |
| SH-07 | Shared layouts: send to one person, team layout suggested or fixed, clone and propose back | none | not run | none | unproven | Merged as shareable-layouts-impl (merge-audit: fixed layouts applied once, not locked). No script. |
| SH-08 | Command palette and keyboard commands (P9) | none | not run | none | unproven | merge-audit: on main (1bdb3d14). No script. |
| SH-09 | Workspace search from the shell (P8) | none | not run | none | unproven | merge-audit: merged. Portal project search is a different feature (Portal area). No script. |
| SH-10 | Settings search | none | not run | none | unproven | Only a vitest file (ui/shell/src/pages/settings/search.test.ts); unit tests are not credited. |
| SH-11 | Settings: General, Appearance, Notifications, Background and window options | none | not run | none | unproven | Code present under ui/shell/src/pages/settings. PL-20 says general.motion is saved but not read. No script. |
| SH-12 | Settings: Models and providers, Agents and Agent access, Accounts | none | not run | none | unproven | No script. |
| SH-13 | Settings: Privacy, lock, widgets privacy and backup | none | not run | none | unproven | No script. |
| SH-14 | Vault (secrets) page and credential requests | none | not run | none | unproven | No script. The Vault app is a separate row. |
| SH-15 | Settings: MCP servers | none | not run | none | unproven | No script. PL-39 notes no end-to-end test for the MCP client round trip. |
| SH-16 | Settings: Developer mode | none | not run | none | unproven | Code present (Developer.tsx); PL-62 was still in progress when the punch list was written. No script. |
| SH-17 | Settings: Diagnostics and verbose logs | none | not run | none | unproven | No script. |
| SH-18 | About and licences screen | none | not run | none | unproven | PL-36 says not built when written (2026-11-08); ui/shell/src/pages/settings/About.tsx now exists. Not checked for content. No script. |
| SH-19 | Backup and restore of local data (`mini backup`, `mini restore`, `mini export`) | none | not run | none | unproven | Code present: crates/mini/src/datacmd.rs. No script (collab rollout-rehearsal covers a Portal backup, not this). |
| SH-20 | `mini doctor` diagnostics | none | not run | none | unproven | Code present: crates/mini/src/doctor.rs. No script. |
| SH-21 | Sidebar: rows, resize, detents, drag and drop | none | not run | none | unproven | tools/test-sidebar-rows.mjs and test-sidebar-transparency.mjs exist but are not in tools/e2e or the gate. No e2e. |
| SH-22 | Menu bar popover, tray and glance sections | none | not run | none | unproven | No script. |
| SH-23 | Global shortcuts and hotkey recorder | none | not run | none | unproven | PL-34/PL-52: verified on Linux under Xvfb per the punch list; macOS check written down, not run. No script. |
| SH-24 | Activity log and Requests pages | none | not run | none | unproven | No script. |
| SH-25 | Notifications and toasts | none | not run | none | unproven | No script. PL-9 says toast undo/view payloads have no host path. |
| SH-26 | Window state restore (size, position) | none | not run | none | unproven | Code present (window_state.rs). No script. |
| SH-27 | App update notice and update review in the shell (UpdateButton, UpdateReview) | none | not run | none | unproven | Partial credit only: test crates/mini-host/tests/updates.rs (7 tests, pass in the baseline `cargo test`) covers the host side of the update; the shell's UpdateButton and UpdateReview UI are not driven by it. Not verified. |
| SH-28 | Focus handling between shell and app frames (Focus zones, shell focus) | shell-focus.e2e.mjs | fail | e2e | unproven | Task 6: the script runs now; cold-open, full-shell, repeat, Find and Escape, rail and launcher-strip pass, then the system Chrome exits ~30 s after launch, logging "Handling shutdown for signal 15" (SIGTERM). The sender was not traced and the cause is unknown; a bare Playwright Chrome with no Mini host running ended the same way on this Mac. So sidebar-sheet never completes. In 1 of 4 round-1 runs the cold-open probe instead got HTTP 500 from terminal.output.v1; the response body was not captured, cause unknown. Partial evidence, not in the gate; docs/release/open-items.md (shell-focus.e2e.mjs row) |
| SH-29 | Pair a browser through the relay and load the full shell remotely | relay-efficiency.e2e.mjs › browser pairs through the pairing page; full shell loads through the relay | not run | e2e | unproven | opens a real Cloudflare quick tunnel; the baseline did not run it. Not in the gate. |
| SH-30 | Relay sessions: read-only session denies mutations; revoking a session closes it | relay-efficiency.e2e.mjs › read-only session; revoking a session closes its socket | not run | e2e | unproven | same: not run, needs a public network service |
| SH-31 | Sign out of a workspace from the sidebar | none | not run | none | unproven | Code present (ui/shell/src/frame/Sidebar.tsx). No script. |
| SH-32 | Switch between accounts and workspaces (Settings: Accounts) | none | not run | none | unproven | Code present (ui/shell/src/pages/settings/Accounts.tsx offers Open per workspace). No script. |

## Apps

| ID | Feature | Script › check | Baseline | Kind | Status | Notes |
|---|---|---|---|---|---|---|
| AP-01 | Agent: open a run view | change-set.e2e.mjs › the run view's card says Not atomic and sends the whole proposal to the Editor | pass | e2e | verified | Inferred from the check text that it opens the Agent run view; baseline Not-covered table says no script drives the Agent's own UI. |
| AP-02 | Agent: core task (chat with the agent, start a run with a model) | none | not run | none | unproven | change-set uses a headless dry run; no script starts a model-backed run. |
| AP-03 | Agent: persistence across restart | none | not run | none | unproven | No script restarts the host and reopens the app, so persistence across restart is unproven. change-set reads a run record in a reopened window, not after restart. |
| AP-04 | Browser: open | collab.e2e.mjs › browser-walkthrough | inconclusive | e2e | unproven | Skipped in both baseline runs (neither used --app dev.mini.browser), so it proved nothing. collab browser-walkthrough was inconclusive in both baseline runs; no other script opens it. |
| AP-05 | Browser: core task (browse a page, tabs, history) | collab.e2e.mjs › browser-walkthrough | inconclusive | e2e | unproven | Skipped in both baseline runs (neither used --app dev.mini.browser), so it proved nothing. Only the walkthrough (inconclusive) and relay-efficiency (not run) touch it. |
| AP-06 | Browser: persistence across restart (tabs, history, per-project profiles) | none | not run | none | unproven | No script restarts the host and reopens the app, so persistence across restart is unproven. |
| AP-07 | Chromium engine: open (dev.mini.engine.chromium) | none | not run | none | unproven | No script. No script exists for the app. |
| AP-08 | Chromium engine: core task (download the engine, run pages in it) | none | not run | none | unproven | No script. |
| AP-09 | Chromium engine: persistence across restart | none | not run | none | unproven | No script restarts the host and reopens the app, so persistence across restart is unproven. |
| AP-10 | Builder: open | none | not run | none | unproven | No script exists for the app. |
| AP-11 | Builder: core task (blueprint to a working app) | none | not run | none | unproven | No script. |
| AP-12 | Builder: persistence across restart | none | not run | none | unproven | No script restarts the host and reopens the app, so persistence across restart is unproven. |
| AP-13 | Canvas: open and live shared board | collab.e2e.mjs › canvas-ui-live | pass | e2e | verified | Baseline detail: pass (canvas run); inconclusive (notes run). Passed in the canvas run (--app dev.mini.canvas); inconclusive in the notes run because the scenario is skipped for other apps. Script exits 1 overall and is not in the gate. Baseline doc and log disagree by one ok (cause not investigated). Check-level credit; script failed overall. |
| AP-14 | Canvas: core task (draw and move shapes with a collaborator watching) | collab.e2e.mjs › canvas-ui-live; canvas-feedback | pass | e2e | verified | Baseline detail: pass (canvas run); inconclusive (notes run). same caveats as the row above Check-level credit; script failed overall. |
| AP-15 | Canvas: persistence across restart | none | not run | none | unproven | No script restarts the host and reopens the app, so persistence across restart is unproven. |
| AP-16 | Canvas: move 300 shapes at once stays in step for a collaborator | collab.e2e.mjs › canvas-big-move | fail | e2e | unproven | Baseline detail: pass in canvas run, fail in notes run ("B got 14 of 13 commits inline and refetched 0 times") and pass in re-run; 1 of 3 runs failed. docs/release/open-items.md line 32: unclassified, possible duplicated data; an intermittent pass does not clear it |
| AP-17 | Capital: open | capital.e2e.mjs › plans and closes an hour | pass | e2e | verified | Open is implied by the first check driving the view. Check-level credit; script failed overall. |
| AP-18 | Capital: core task (plan and close an hour) | capital.e2e.mjs › plans and closes an hour | pass | e2e | verified | Check-level credit; script failed overall. |
| AP-19 | Capital: backlog filter, import and export of a v1 backup | capital.e2e.mjs › filters backlog; imports and exports v1 backup | pass | e2e | verified | Check-level credit; script failed overall. |
| AP-20 | Capital: weekly patterns | capital.e2e.mjs › renders weekly patterns | fail | e2e | blocked | docs/release/open-items.md line 29 (core flow a user cannot complete, provisional): getByText('1 closed hours') timed out. May be a selector problem rather than an app defect; not investigated. |
| AP-21 | Capital: persistence across restart | none | not run | none | unproven | No script restarts the host and reopens the app, so persistence across restart is unproven. |
| AP-22 | Check-ins: open | none | not run | none | unproven | No script exists for the app. |
| AP-23 | Check-ins: core task (project check-in and readiness review) | none | not run | none | unproven | No script. |
| AP-24 | Check-ins: persistence across restart | none | not run | none | unproven | No script restarts the host and reopens the app, so persistence across restart is unproven. |
| AP-25 | Creative: open and start a session | creative.e2e.mjs › starts with no sessions and opens one | pass | e2e | verified |  |
| AP-26 | Creative: core task (cards in lanes, votes, edit and delete a card) | creative.e2e.mjs › adds cards to a lane; counts a vote, takes it back, and orders by votes; moves, edits and deletes a card | pass | e2e | verified |  |
| AP-27 | Creative: run a live session, end it only after confirming, list it again | creative.e2e.mjs › runs the session live; ends the session only after confirming; lists the session again from All sessions | pass | e2e | verified |  |
| AP-28 | Creative: refuses a bad session id and says so | creative.e2e.mjs › refuses a session id it does not understand and says so | pass | e2e | verified |  |
| AP-29 | Creative: persistence across restart | none | not run | none | unproven | No script restarts the host and reopens the app, so persistence across restart is unproven. The creative script keeps the board within one host run. |
| AP-30 | Dashboard: open | none | not run | none | unproven | No script exists for the app. |
| AP-31 | Dashboard: core task (start page, inline approvals, org-enforced layout) | none | not run | none | unproven | No script. PL-51 says policy keys exist and team layouts in Portal were absent when written. |
| AP-32 | Dashboard: persistence across restart | none | not run | none | unproven | No script restarts the host and reopens the app, so persistence across restart is unproven. |
| AP-33 | Editor: open and browse the file tree | editor.e2e.mjs › tree lists the workspace (hides .git, shows node_modules lazily) | pass | e2e | verified | Passed in the baseline run, where the script failed overall (8 of 14). Since Task 5 the script passes 14 of 14 and exits 0 on the real binary, and it is in the gate. |
| AP-34 | Editor: core task, edit a file and save it to disk | editor.e2e.mjs › editing marks the tab dirty; Ctrl+S saves to disk | fail | e2e | verified | Baseline failure was the script, not data loss: on macOS Control+End left the caret mid-document (observed, not traced), so the edit was saved but not at the end the check's regex expects; Control+S itself saved (tools/e2e/editor-save-keys.diag.mjs); passes in Task 5 runs 3 and 4 with the edit on disk. Since Task 5 the script passes 14 of 14 and exits 0 on the real binary, and it is in the gate; its one allowed console line is the logo.bin 400 (open-items.md line 27). |
| AP-35 | Editor: open a file with syntax highlighting; go to line | editor.e2e.mjs › opens a file from the tree with syntax highlighting; go to line (Ctrl+G) | pass | e2e | verified | Check-level credit in the baseline run. Since Task 5 the script passes 14 of 14 and exits 0 on the real binary, and it is in the gate. |
| AP-36 | Editor: files changed outside are picked up; a dirty tab shows a banner instead of overwriting | editor.e2e.mjs › files changed outside the editor are picked up; a dirty tab whose file changed on disk shows a banner | pass | e2e | verified | Check-level credit in the baseline run. Since Task 5 the script passes 14 of 14 and exits 0 on the real binary, and it is in the gate. |
| AP-37 | Editor: headless actions (read, write, open in view) | editor.e2e.mjs › headless actions: read, write, and open-in-view | pass | e2e | verified | Check-level credit in the baseline run. Since Task 5 the script passes 14 of 14 and exits 0 on the real binary, and it is in the gate. |
| AP-38 | Editor: closing a dirty tab asks first and Don't save leaves the disk alone | editor.e2e.mjs › closing a dirty tab asks first | fail | e2e | verified | Cascaded from the failed save check (caret not moved by Control+End on macOS); passes in Task 5 runs 3 and 4. Since Task 5 the script passes 14 of 14 and exits 0 on the real binary, and it is in the gate; its one allowed console line is the logo.bin 400 (open-items.md line 27). |
| AP-39 | Editor: binary files show a message; creating a file works | editor.e2e.mjs › binary files show a message instead of garbage; creating a file works | fail | e2e | verified | The host refuses a UTF-8 read of a non-UTF-8 file (400); the Editor showed that as an error, now as a binary note (apps/editor/test/save.test.tsx). Passes in Task 5 runs 3 and 4. Since Task 5 the script passes 14 of 14 and exits 0 on the real binary, and it is in the gate; its one allowed console line is the logo.bin 400 (open-items.md line 27). |
| AP-40 | Editor: quick open (Ctrl+P) and find in file (Ctrl+F) | editor.e2e.mjs › quick open (Ctrl+P) finds files by fuzzy name; find in file (Ctrl+F) | fail | e2e | verified | Failed because the script sent Control, not ⌘, on macOS: in the editor CodeMirror's macOS emacs bindings take Control+P/F (line up, char right) before App.tsx sees them, observed by tools/e2e/editor-save-keys.diag.mjs; passes in Task 5 runs 3 and 4. Since Task 5 the script passes 14 of 14 and exits 0 on the real binary, and it is in the gate; its one allowed console line is the logo.bin 400 (open-items.md line 27). |
| AP-41 | Editor: dark theme, narrow pane hides the tree, no-workspace explanation | editor.e2e.mjs › dark theme; narrow pane hides the tree behind a toggle; no workspace folder | fail | e2e | verified | Dark theme and narrow pane cascaded from the failed save check; no-workspace failed on the dev host's CORS allow-list (missing x-mini-instance), now matching the real host. All pass in Task 5 runs 3 and 4. Since Task 5 the script passes 14 of 14 and exits 0 on the real binary, and it is in the gate; its one allowed console line is the logo.bin 400 (open-items.md line 27). |
| AP-42 | Editor: persistence across restart | none | not run | none | unproven | No script restarts the host and reopens the app, so persistence across restart is unproven. |
| AP-43 | Files: open | none | not run | none | unproven | No script exists for the app. |
| AP-44 | Files: core task (browse, search, checkpoints, rewind) | none | not run | none | unproven | No script. |
| AP-45 | Files: persistence across restart | none | not run | none | unproven | No script restarts the host and reopens the app, so persistence across restart is unproven. |
| AP-46 | Focus: open | focus.e2e.mjs › saves and selects a custom preset | fail | e2e | unproven | the first check failed (getByText('Add a custom preset') timed out), so the script does not show that the app opened as expected; docs/release/open-items.md line 30 |
| AP-47 | Focus: core task (start, pause, resume, finish a block) | focus.e2e.mjs › starts, pauses, resumes and finishes a block | fail | e2e | blocked | docs/release/open-items.md line 30 (core flow, provisional) |
| AP-48 | Focus: save and select a custom preset | focus.e2e.mjs › saves and selects a custom preset | fail | e2e | blocked | docs/release/open-items.md line 30 (core flow, provisional) |
| AP-49 | Focus: persistence across restart (sessions, presets) | none | not run | none | unproven | No script restarts the host and reopens the app, so persistence across restart is unproven. |
| AP-50 | Island: open | none | not run | none | unproven | No script exists for the app. |
| AP-51 | Island: core task (show runs, timers, downloads at the top bar) | none | not run | none | unproven | No script. |
| AP-52 | Island: persistence across restart | none | not run | none | unproven | No script restarts the host and reopens the app, so persistence across restart is unproven. |
| AP-53 | Moldable: open (first-run coach and pre-filled script) | moldable.e2e.mjs › first run: the coach and a pre-filled script are there | pass | e2e | verified |  |
| AP-54 | Moldable: core task (run a script, inspect results, views become tabs, tool saved, debugger, Spotter) | moldable.e2e.mjs › Run and inspect opens the result with its views; a view written in a script becomes a tab; the view is saved as a tool; an error shows the debugger with frames; Spotter finds the tool | pass | e2e | verified |  |
| AP-55 | Moldable: persistence across restart (saved tools) | none | not run | none | unproven | No script restarts the host and reopens the app, so persistence across restart is unproven. The script checks the tool is saved and found in one host run. |
| AP-56 | Notes: open (empty state) | notes.e2e.mjs › starts empty with an empty state | pass | e2e | verified |  |
| AP-57 | Notes: core task (create, autosave, pin, search, edit, delete with confirmation) | notes.e2e.mjs › typing in a new note creates it through notes.create.v1 and autosaves; more notes, pin, ordering; search goes through notes.search.v1; editing an existing note updates it in place; delete asks first | pass | e2e | verified |  |
| AP-58 | Notes: data lives in the host store and headless actions see it; external changes show on refocus | notes.e2e.mjs › data is real: the host's storage.kv holds the notes; external changes show up when the window is focused again | pass | e2e | verified |  |
| AP-59 | Notes: dark theme and narrow slot layout | notes.e2e.mjs › dark theme is applied through the bridge; narrow slots (sidebar-panel) get a single-column layout | pass | e2e | verified |  |
| AP-60 | Notes: persistence across restart | none | not run | none | unproven | No script restarts the host and reopens the app, so persistence across restart is unproven. The notes script and its re-run each use one host run. |
| AP-61 | Portal app: open (operator Server screen, member view) | health-ui.e2e.mjs › operator: Server screen shows the Backup row as stale; member: no Server section | pass | e2e | verified | The only script that loads the Portal app UI by name (inferred; the other Portal scripts call the API). |
| AP-62 | Portal app: persistence across a Portal restart | collab.e2e.mjs › portal-restart | pass | e2e | verified | Passed in both runs; scenario content inferred from its name and the case in the script (Portal killed and restored). Script exits 1 overall. Check-level credit; script failed overall. |
| AP-63 | Reader: open a PDF from view params (canvas drawn, text selectable) | reader.e2e.mjs › opens a workspace PDF from view params | pass | e2e | verified |  |
| AP-64 | Reader: core task (read a PDF and an article, preferences, thin pane reflows) | reader.e2e.mjs › reading view: real article, Mini dark theme is followed, A+ works; preferences persist through the worker; a thin pane reflows by itself | pass | e2e | verified |  |
| AP-65 | Reader: large PDFs open (5 MB ranged reads, 10.5 MB streamed), and a missing or non-PDF file is explained | reader.e2e.mjs › a workspace PDF bigger than a single small read opens; a PDF over the old 10 MB whole-file limit streams; a missing or non-PDF file is explained | pass | e2e | verified |  |
| AP-66 | Reader: reading position and library persist | reader.e2e.mjs › reading position and the library are kept by the real worker.js | pass | e2e | unproven | Passed, but within one host run; it is not a restart test, so persistence across restart stays unproven. |
| AP-67 | Reader: Continue-reading widget keeps titles private | reader.e2e.mjs › the Continue-reading widget is private | pass | e2e | verified |  |
| AP-68 | Recipes: open | none | not run | none | unproven | baseline-2026-11-23.md lists Recipes as covered only by collab bot-* scenarios, which name the app only by reference; not credited. Recipes unit test zones-focus-bots failed once (docs/release/open-items.md line 12). |
| AP-69 | Recipes: core task (save and run a reusable workspace recipe, P7) | none | not run | none | unproven | No script. |
| AP-70 | Recipes: persistence across restart | none | not run | none | unproven | No script restarts the host and reopens the app, so persistence across restart is unproven. |
| AP-71 | Remote: open | none | not run | none | unproven | No script exists for the app. |
| AP-72 | Remote: core task (Touch Bar and control deck for the focused app) | none | not run | none | unproven | No script. |
| AP-73 | Remote: persistence across restart | none | not run | none | unproven | No script restarts the host and reopens the app, so persistence across restart is unproven. |
| AP-74 | Schedule: open (empty week) | schedule.e2e.mjs › opens on an empty week | pass | e2e | verified |  |
| AP-75 | Schedule: core task (create, edit, delete with confirmation, repeat a series) | schedule.e2e.mjs › creates an event from the dialog; edits an event and keeps the change; deletes an event only after confirming; repeats an event on every day of the week | pass | e2e | verified |  |
| AP-76 | Schedule: overlap layout, keyboard move, search, agenda and day views, https-only join links | schedule.e2e.mjs › lays overlapping events side by side; moves an event a quarter of an hour; search narrows; lists the same events in the agenda and a single day; refuses a join link that is not https | pass | e2e | verified |  |
| AP-77 | Schedule: persistence across restart | none | not run | none | unproven | No script restarts the host and reopens the app, so persistence across restart is unproven. |
| AP-78 | System Monitor: open | none | not run | none | unproven | No script exists for the app. Its manifest unit test was stale (menubar placement added on purpose in d33bb7c4) and is fixed; a unit test is not evidence either way. |
| AP-79 | System Monitor: core task (CPU, memory, processes, Mini's own usage) | none | not run | none | unproven | No script. |
| AP-80 | System Monitor: persistence across restart | none | not run | none | unproven | No script restarts the host and reopens the app, so persistence across restart is unproven. |
| AP-81 | Team board: open | none | not run | none | unproven | baseline Not-covered table: collab references it only. No script drives it. |
| AP-82 | Team board: core task (shared task board) | none | not run | none | unproven | No script. Collab bot-task-* scenarios create tasks; whether they use this app was not read. |
| AP-83 | Team board: persistence across restart | none | not run | none | unproven | No script restarts the host and reopens the app, so persistence across restart is unproven. |
| AP-84 | Terminal: open (first session starts and shows a prompt) | terminal.e2e.mjs › default settings (Renderer = auto): auto-starts a first session; prompt and command output read from the terminal buffer, the painted screen not blank; tools/e2e/terminal-first-session.diag.mjs | pass | e2e | verified | Task 6: the app worked under the default renderer (diagnostic: session start, host PTY spawn, first output frame, prompt, screenshot). The gated check opens Terminal with default settings (WebGL in headless Chrome on the dev Mac; the run logs which renderer it got), reads the prompt and a command's output from xterm's terminal buffer (not the DOM rows, which WebGL does not draw) and checks the painted canvas is not blank. The other checks open views with Renderer = dom and read the DOM renderer's rows (labelled "DOM renderer"). Round-1 script (11 checks): 11 of 11 and exit 0 on three real-binary runs; round 0 (10 checks): 10 of 10 on six runs. In the gate. docs/release/open-items.md (terminal.e2e.mjs row) |
| AP-85 | Terminal: core task (type and run commands in a real shell) | terminal.e2e.mjs › typing runs commands in a real shell | pass | e2e | verified | Task 6, as AP-84 |
| AP-86 | Terminal: resize, second session, background sessions, reattach, ending sessions, dock tab strip, headless session actions | terminal.e2e.mjs › checks 3 to 11 | pass | e2e | verified | Task 6: pass after the script fixes and the product fixes (pty: an app's kill closes the session and it leaves the list, a running session stays counted until its process exits; App.tsx: a view waits for its first session list before connecting restored panes, ignores out-of-order list results, and never re-adds a session it closed). These checks run under the DOM renderer (Renderer = dom) and read its rows. Round-1 script: three real-binary runs, exit 0, no console errors; round 0: six runs |
| AP-87 | Terminal: persistence across restart (sessions) | none | not run | none | unproven | No script restarts the host and reopens the app, so persistence across restart is unproven. |
| AP-88 | Vault: open | none | not run | none | unproven | No script exists for the app. Its widget unit test was stale (menubar placement added on purpose in d33bb7c4; read from code, the menu bar shows glance text only, so no leak) and is fixed; a unit test is not evidence either way. |
| AP-89 | Vault: core task (store and fill credentials, glance-only widget) | none | not run | none | unproven | No script. |
| AP-90 | Vault: persistence across restart | none | not run | none | unproven | No script restarts the host and reopens the app, so persistence across restart is unproven. |
| AP-91 | Voice: open | none | not run | none | unproven | No script exists for the app. |
| AP-92 | Voice: core task (speak to the Agent, explicit voice capture, debrief) | none | not run | none | unproven | No script. PL-44: Voice cannot speak the agent's answer. |
| AP-93 | Voice: persistence across restart | none | not run | none | unproven | No script restarts the host and reopens the app, so persistence across restart is unproven. |
| AP-94 | Voice Island (retired): open | none | not run | none | unproven | No script. Manifest says it is replaced by Voice and Island; PL-21 says it was still built, packed and in the catalog. No packages/dev.mini.voice-island.minipkg exists in this worktree (inferred stale). |
| AP-95 | Voice Island (retired): core task | none | not run | none | unproven | No script; retired app, kept as a row because it is an apps/ directory. |
| AP-96 | Voice Island (retired): persistence across restart | none | not run | none | unproven | No script restarts the host and reopens the app, so persistence across restart is unproven. |
| AP-97 | Browser: separate identities by project (P33) | none | not run | none | unproven | Merged 2026-11-23 (b042f009); merge-audit says WebKit and Chromium verified on macOS by the author, not by a script in tools/e2e. Windows and Linux not compiled. |
| AP-98 | Recipes: run a saved recipe | none | not run | none | unproven | recipes.run.v1 and recipes.list.v1 declared; code present. Unit tests exist under apps/recipes/test (fake host); not credited. |
| AP-99 | Recipes: pause and resume a routine | none | not run | none | unproven | recipes.routine.pause.v1 and recipes.routine.resume.v1 declared; code present. Tests under apps/recipes/test (routines.test.ts, fake host) not credited. |
| AP-100 | Recipes: delete a recipe or a routine | none | not run | none | unproven | recipes.delete.v1 and recipes.routine.delete.v1 declared. No script. |
| AP-101 | Recipes: a routine fires on an event | none | not run | none | unproven | recipes.trigger.event.v1 and recipes.routine.fire.v1 declared. No script. |
| AP-102 | Agent: steer a running run with a new message | none | not run | none | unproven | agent.run.steer.v1 declared and a setting for 'A message while the agent is working'. No script. |
| AP-103 | Agent: fork a chat | none | not run | none | unproven | agent.chat.fork.v1 declared. No script. |
| AP-104 | Agent: delegate to several workers in parallel | none | not run | none | unproven | agent.delegate.parallel.v1 declared. A vitest test (apps/agent/test/parent-workers.test.ts) covers the core against a faked host; see AH-16, not credited here. |
| AP-105 | Agent: bot packs: export and import a set of bots as .bot.json | none | not run | none | unproven | Keyword-only claim confirmed present: apps/agent/src/core/bot-pack.ts, Fleet.tsx and agent.bot.export.v1 / agent.bot.import.v1. No script. |
| AP-106 | Agent: hooks: user hook commands run around agent actions | none | not run | none | unproven | Keyword-only claim confirmed present: apps/agent/src/core/hooks.ts, hook-config.ts and a 'Hooks' setting in the manifest. Test hooks-hardening.test.ts exists (core, not credited). No script. |
| AP-107 | Files: bookmarks: add, remove and list | none | not run | none | unproven | files.bookmark.add.v1, .remove.v1, .list.v1 declared. No script. |
| AP-108 | Notes: revision history: list and restore an earlier revision | none | not run | none | unproven | notes.revisions.list.v1 and notes.revisions.restore.v1 declared; apps/notes/test/revisions.test.ts exists (fake host, not credited). No script. |
| AP-109 | Notes: restore a note from the trash | none | not run | none | unproven | notes.trash.list.v1 and notes.restore.v1 declared. No script. |
| AP-110 | Notes: pin a note | none | not run | none | unproven | pin is exercised by the notes.e2e.mjs 'more notes, pin, ordering' check, which is part of a script that failed overall and is not credited here; no verified proof for pin on its own. |
| AP-111 | Team board: custom fields on tasks | none | not run | none | unproven | teamboard.fields.list.v1 declared; apps/teamboard/test/fields.test.ts exists (not credited). No script. |
| AP-112 | Team board: comments on a task | none | not run | none | unproven | teamboard.task.comment.v1 declared. No script. |
| AP-113 | Team board: personal work and the 'my open tasks' view | none | not run | none | unproven | teamboard.personal.work.v1, teamboard.widget.mine.v1 and a 'mine' view declared. No script. |
| AP-114 | Check-ins: draft a check-in and post it | none | not run | none | unproven | checkin.draft.v1 and checkin.post.v1 declared. No script. |
| AP-115 | Check-ins: save, pause, run and remove a recurring check | none | not run | none | unproven | checkin.check.save/pause/run/remove declared. No script. |
| AP-116 | Check-ins: approve a check's result | none | not run | none | unproven | checkin.check.approve.v1 declared. No script. |
| AP-117 | Browser: screenshot of a page | none | not run | none | unproven | browser.screenshot.v1 declared. No script (collab browser-walkthrough was inconclusive in both baseline runs). |
| AP-118 | Browser: page actions: click, type, fill, press, select, hover, scroll, wait | none | not run | none | unproven | browser.click/type/fill/press/select/hover/scroll/wait_for declared. No script. |
| AP-119 | Browser: read a page, snapshot, console and network | none | not run | none | unproven | browser.read, snapshot, console and network declared. No script. |
| AP-120 | Browser: tab groups | none | not run | none | unproven | browser.tabs.group.v1 declared. No script. |
| AP-121 | Browser: bookmarks: add and list | none | not run | none | unproven | browser.bookmark.add.v1 and browser.bookmarks.list.v1 declared. No script. |
| AP-122 | Browser: snoozed tabs wake up | none | not run | none | unproven | browser.snooze.wake.v1 and the 'Sleep tabs after' setting declared. No script. |
| AP-123 | Browser: reader mode toggle | none | not run | none | unproven | browser.reader.toggle.v1 declared. No script. |
| AP-124 | Browser: site prompts: answer or dismiss | none | not run | none | unproven | browser.prompt.answer.v1 and browser.prompt.dismiss.v1 declared. No script. |
| AP-125 | Browser: mini:// internal pages (new tab, history) | none | not run | none | unproven | Code present: apps/browser/src/core/url.ts (INTERNAL_SCHEME) and Pages.tsx. No script. No OS-level mini:// URL handler was found in crates/mini-desktop, so there is no row for opening mini:// links from outside the Browser. |
| AP-126 | Browser: project deep link opens in that project's profile, or asks | none | not run | none | unproven | Code present: apps/browser/src/core/identity.ts (LinkRequest, project plan) and Identity.tsx (dialog). Covered by vitest only (Pages.test.tsx); not credited. No script. |
| AP-127 | System Monitor: clear the caches | none | not run | none | unproven | sysmon.cache.open.v1 and sysmon.cache.clear.v1 declared. Baseline vitest: sysmon manifest and worker tests were among the 2 failures. No script. |
| AP-128 | System Monitor: snapshot and report | none | not run | none | unproven | sysmon.snapshot.v1 and sysmon.report.v1 declared. No script. |
| AP-129 | Agent: widgets (Agent runs, Needs you, Bot fleet) | none | not run | none | unproven | Declared in the manifest, placements ['dashboard', 'sidebar']. No script drives them (the Reader widget's privacy is AP-67). |
| AP-130 | Agent: settings (26 declared) | none | not run | none | unproven | Manifest declares: Command files, Agent files, Hooks, Default mode, Default model, Fallback model.... No script changes or reads them. |
| AP-131 | Agent: open-in and hand-off intents (Ask the Agent, Ask the Agent about it) | none | not run | none | unproven | Declared in the manifest. No script drives them. |
| AP-132 | Agent: top-bar actions and activities | none | not run | none | unproven | Manifest declares topbar: actions. No script. |
| AP-133 | Browser: widgets (Open tabs, Recent pages) | none | not run | none | unproven | Declared in the manifest, placements ['dashboard', 'sidebar']. No script drives them (the Reader widget's privacy is AP-67). |
| AP-134 | Browser: settings (6 declared) | none | not run | none | unproven | Manifest declares: Search engine, Home page, Sleep tabs after (minutes), Block third-party cookies, Tab strip inside the Browser, Ask before opening a tab in . No script changes or reads them. |
| AP-135 | Browser: open-in and hand-off intents (Open in Browser) | none | not run | none | unproven | Declared in the manifest. No script drives them. |
| AP-136 | Browser: top-bar actions and activities | none | not run | none | unproven | Manifest declares topbar: actions. No script. |
| AP-137 | Builder: widgets (Drafts) | none | not run | none | unproven | Declared in the manifest, placements ['dashboard', 'sidebar']. No script drives them (the Reader widget's privacy is AP-67). |
| AP-138 | Canvas: widgets (Canvas) | none | not run | none | unproven | Declared in the manifest, placements ['dashboard', 'sidebar']. No script drives them (the Reader widget's privacy is AP-67). |
| AP-139 | Capital: widgets (Next hour, Weekly leverage) | none | not run | none | unproven | Declared in the manifest, placements ['dashboard', 'sidebar']. No script drives them (the Reader widget's privacy is AP-67). |
| AP-140 | Check-ins: widgets (Team check-ins) | none | not run | none | unproven | Declared in the manifest, placements ['dashboard', 'sidebar']. No script drives them (the Reader widget's privacy is AP-67). |
| AP-141 | Dashboard: widgets (Recent activity) | none | not run | none | unproven | Declared in the manifest, placements ['sidebar']. No script drives them (the Reader widget's privacy is AP-67). |
| AP-142 | Dashboard: settings (1 declared) | none | not run | none | unproven | Manifest declares: Approve and deny on the dash. No script changes or reads them. |
| AP-143 | Editor: widgets (Project) | none | not run | none | unproven | Declared in the manifest, placements ['dashboard', 'sidebar']. No script drives them (the Reader widget's privacy is AP-67). |
| AP-144 | Editor: open-in and hand-off intents (Edit as a draft, Open in Editor) | none | not run | none | unproven | Declared in the manifest. No script drives them. |
| AP-145 | Files: widgets (Recent files, Checkpoints) | none | not run | none | unproven | Declared in the manifest, placements ['dashboard', 'sidebar']. No script drives them (the Reader widget's privacy is AP-67). |
| AP-146 | Files: top-bar actions and activities | none | not run | none | unproven | Manifest declares topbar: actions. No script. |
| AP-147 | Focus: widgets (Focus) | none | not run | none | unproven | Declared in the manifest, placements ['dashboard', 'sidebar']. No script drives them (the Reader widget's privacy is AP-67). |
| AP-148 | Focus: open-in and hand-off intents (Start a focus block) | none | not run | none | unproven | Declared in the manifest. No script drives them. |
| AP-149 | Island: settings (2 declared) | none | not run | none | unproven | Manifest declares: Entries shown, Voice button. No script changes or reads them. |
| AP-150 | Moldable: widgets (Recent pages) | none | not run | none | unproven | Declared in the manifest, placements ['dashboard', 'sidebar']. No script drives them (the Reader widget's privacy is AP-67). |
| AP-151 | Notes: widgets (Pinned notes, Recent notes) | none | not run | none | unproven | Declared in the manifest, placements ['dashboard', 'sidebar']. No script drives them (the Reader widget's privacy is AP-67). |
| AP-152 | Notes: settings (1 declared) | none | not run | none | unproven | Manifest declares: Sort notes by. No script changes or reads them. |
| AP-153 | Notes: open-in and hand-off intents (New note, Save to Notes) | none | not run | none | unproven | Declared in the manifest. No script drives them. |
| AP-154 | Notes: top-bar actions and activities | none | not run | none | unproven | Manifest declares topbar: actions. No script. |
| AP-155 | Portal app: widgets (Waiting for approval, Organisation) | none | not run | none | unproven | Declared in the manifest, placements ['dashboard', 'sidebar']. No script drives them (the Reader widget's privacy is AP-67). |
| AP-156 | Reader: widgets (Continue reading) | none | not run | none | unproven | Declared in the manifest, placements ['dashboard', 'sidebar']. No script drives them (the Reader widget's privacy is AP-67). |
| AP-157 | Reader: open-in and hand-off intents (Open in Reader, Open review in Reader) | none | not run | none | unproven | Declared in the manifest. No script drives them. |
| AP-158 | Reader: top-bar actions and activities | none | not run | none | unproven | Manifest declares topbar: actions. No script. |
| AP-159 | Recipes: widgets (Next routines) | none | not run | none | unproven | Declared in the manifest, placements ['dashboard', 'sidebar']. No script drives them (the Reader widget's privacy is AP-67). |
| AP-160 | Recipes: settings (1 declared) | none | not run | none | unproven | Manifest declares: When a routine finishes. No script changes or reads them. |
| AP-161 | Recipes: top-bar actions and activities | none | not run | none | unproven | Manifest declares topbar: activities. No script. |
| AP-162 | Remote: widgets (Remote shortcuts) | none | not run | none | unproven | Declared in the manifest, placements default. No script drives them (the Reader widget's privacy is AP-67). |
| AP-163 | Remote: settings (3 declared) | none | not run | none | unproven | Manifest declares: Follow active app automatica, Show top-bar alerts & activi, Haptic feedback on mobile. No script changes or reads them. |
| AP-164 | Remote: top-bar actions and activities | none | not run | none | unproven | Manifest declares topbar: actions. No script. |
| AP-165 | Remote: extra surfaces (status, diagnostics) | none | not run | none | unproven | Manifest declares surfaces: status. No script. |
| AP-166 | Schedule: widgets (Up next) | none | not run | none | unproven | Declared in the manifest, placements ['dashboard', 'sidebar']. No script drives them (the Reader widget's privacy is AP-67). |
| AP-167 | System Monitor: widgets (System use, Biggest users) | none | not run | none | unproven | Declared in the manifest, placements ['dashboard', 'menubar', 'sidebar', 'topbar']. No script drives them (the Reader widget's privacy is AP-67). |
| AP-168 | System Monitor: settings (1 declared) | none | not run | none | unproven | Manifest declares: Refresh every. No script changes or reads them. |
| AP-169 | System Monitor: extra surfaces (status, diagnostics) | none | not run | none | unproven | Manifest declares surfaces: diagnostics. No script. |
| AP-170 | Team board: widgets (Due soon, My open tasks) | none | not run | none | unproven | Declared in the manifest, placements ['dashboard', 'sidebar']. No script drives them (the Reader widget's privacy is AP-67). |
| AP-171 | Team board: open-in and hand-off intents (Add as a task, Add to the team board) | none | not run | none | unproven | Declared in the manifest. No script drives them. |
| AP-172 | Terminal: widgets (Running sessions) | none | not run | none | unproven | Declared in the manifest, placements ['dashboard', 'sidebar']. No script drives them (the Reader widget's privacy is AP-67). |
| AP-173 | Terminal: settings (14 declared) | none | not run | none | unproven | Manifest declares: Font size, Font, Cursor, Blinking cursor, Scrollback lines, Smooth scrolling.... No script changes or reads them. |
| AP-174 | Terminal: top-bar actions and activities | none | not run | none | unproven | Manifest declares topbar: actions, activities. No script. |
| AP-175 | Vault: widgets (Vault status) | none | not run | none | unproven | Declared in the manifest, placements ['dashboard', 'menubar', 'sidebar', 'topbar']. No script drives them (the Reader widget's privacy is AP-67). |
| AP-176 | Voice Island (retired): settings (10 declared) | none | not run | none | unproven | Manifest declares: Voice shortcut, When a session starts, After Mini answers, Send after I stop talking, Speak replies, Input device.... No script changes or reads them. |
| AP-177 | Voice: widgets (Voice) | none | not run | none | unproven | Declared in the manifest, placements ['dashboard', 'sidebar']. No script drives them (the Reader widget's privacy is AP-67). |
| AP-178 | Voice: settings (12 declared) | none | not run | none | unproven | Manifest declares: Talk shortcut, When a session starts, After Mini answers, Send after I stop talking, Speak replies, Input device.... No script changes or reads them. |

## Portal

| ID | Feature | Script › check | Baseline | Kind | Status | Notes |
|---|---|---|---|---|---|---|
| PO-01 | Portal stands up and enrolls people through real invites | decisions.e2e.mjs › a disposable Portal with five people, each made through a real invite | pass | e2e | verified | Portal scripts start the real `mini portal` binary (spawn(binary, ["portal", ...])) with a disposable data directory. |
| PO-02 | Portal first-run setup from the desktop app (P5) | none | not run | none | unproven | The Portal scripts set up through the API, not the app's first-run flow. |
| PO-03 | Standalone org created through the host's Portal proxy | collab.e2e.mjs › standalone-org | pass | e2e | verified | Passed in both runs; script exits 1 overall and is not in the gate. Check-level credit; script failed overall. |
| PO-04 | Identity provider: first sign-in gives no workspace access until the group is applied | idp-onboarding.e2e.mjs › a first sign-in gives no workspace access until the group is applied | pass | e2e | verified | Portal scripts start the real `mini portal` binary (spawn(binary, ["portal", ...])) with a disposable data directory. The identity provider is presumably a test stand-in (inferred, not read). |
| PO-05 | Identity provider: preview shows the gain and changes nothing; apply grants access; a replayed event changes nothing | idp-onboarding.e2e.mjs › preview shows the gain...; apply grants access; a replayed event changes nothing | pass | e2e | verified |  |
| PO-06 | Identity provider: outage or a group route without a member list removes nobody; leaving the group revokes access and keeps the person's work | idp-onboarding.e2e.mjs › a provider outage and a group route call with no member list remove nobody; leaving the group revokes access | pass | e2e | verified |  |
| PO-07 | Identity provider: a team of five joins through one group; a non-admin member is refused | idp-onboarding.e2e.mjs › a team of five joins through one group; a workspace member who is not an org admin is refused | pass | e2e | verified |  |
| PO-08 | Project home: same shared context for every member, what needs me, items open in their app | projecthome.e2e.mjs › same shared context; what needs me; each item opens in its owning app and the right project | pass | e2e | verified | Portal scripts start the real `mini portal` binary (spawn(binary, ["portal", ...])) with a disposable data directory. The "opens in its owning app" check is credited to the Portal's link/route, not to a desktop app. |
| PO-09 | Project home: outsiders see none of it; older Portal explains what is missing | projecthome.e2e.mjs › outsiders see none of it; older deployment | pass | e2e | verified |  |
| PO-10 | Project access: non-members get nothing (search, packets, shares) | project-search.e2e.mjs › non-members get nothing; newly revoked membership | pass | e2e | verified | Portal scripts start the real `mini portal` binary (spawn(binary, ["portal", ...])) with a disposable data directory. Covers search only; the access-change explanation feature (P30) is a separate row. |
| PO-11 | Project access changes: the view and preview/apply API (P30) | test: crates/mini-portal/tests/project_access.rs (15 tests; e.g. the_view_explains_direct_workspace_and_inherited_org_access, only_people_who_manage_the_project_see_preview_or_apply) | pass | test | verified | Rust integration test: spawns a real Portal on port 0 and calls the real handlers over HTTP. Passed in the baseline `cargo test` (1973 passed, 0 failed, logs/cargo-test.log). Portal side; the apps/portal UI is not driven. Claim covers the API only; the admin UI is a separate unproven row. |
| PO-12 | Move a project to another Portal without moving the whole Portal (P37) | project-move.e2e.mjs › preview; export; destination; manifest checks; interrupted import; import; links; retry; both owners agree; decision records | pass | e2e | verified | Portal scripts start the real `mini portal` binary (spawn(binary, ["portal", ...])) with a disposable data directory. |
| PO-13 | Search team knowledge without mixing in private work (P24) | project-search.e2e.mjs › identical titles; current vs superseded; newly revoked membership; non-members get nothing | pass | e2e | verified | Portal scripts start the real `mini portal` binary (spawn(binary, ["portal", ...])) with a disposable data directory. |
| PO-14 | Portal operator health console: sign-in, events, provider and backup observed; stale and degraded states | health.e2e.mjs › baseline; the event subscriber stops; the provider starts failing; a backup older than the policy | pass | e2e | verified | Portal scripts start the real `mini portal` binary (spawn(binary, ["portal", ...])) with a disposable data directory. |
| PO-15 | Health console refuses non-operators; diagnostic export holds no secret | health.e2e.mjs › a non-operator is refused; the diagnostic export holds no planted secret | pass | e2e | verified | Portal scripts start the real `mini portal` binary (spawn(binary, ["portal", ...])) with a disposable data directory. |
| PO-16 | Health console in the Portal app (operator Server screen; members see none) | health-ui.e2e.mjs › operator: Server screen shows the Backup row as stale; member: no Server section and no health table | pass | e2e | verified | Real binary plus Portal. |
| PO-17 | Private catalog: import a signed bundle, Catalog shows origin and last import result | private-catalog.e2e.mjs › importing the good bundle with the shipped command succeeds; Catalog shows the app with an Origin column; Catalog shows the operator the result of the last import | pass | e2e | verified | Also runs the CLI `mini portal import-bundle`. |
| PO-18 | Private catalog: a bundle signed by an untrusted key is refused and the catalog is unchanged | private-catalog.e2e.mjs › importing a bundle signed by a key the operator does not trust is refused; the catalog is unchanged after the refused import | pass | e2e | verified |  |
| PO-19 | Org roles: manager chain, set own title, assign a task with notification | collab.e2e.mjs › org-manager-cycle; org-assign-notify | pass | e2e | verified | Passed in both runs; scenario detail from comments in the script. Script exits 1 overall. Check-level credit; script failed overall. |
| PO-20 | Portal restart with work queued and a cold backup then restore | collab.e2e.mjs › rollout-rehearsal | pass | e2e | verified | Comment in the script: clean restart with work queued, then a cold backup, a later change and a restore (P16). Passed in both runs. Check-level credit; script failed overall. |
| PO-21 | Device approval enforcement: manual, auto, if_compliant, minVersion; policy published over the API | test: crates/mini-portal/tests/devices_policy.rs (2 tests; e.g. the_approval_choice_in_the_form_makes_new_devices_pending_or_not, a_new_device_of_a_member_of_two_orgs_waits_if_either_asks) | pass | test | verified | Rust integration test: spawns a real Portal on port 0 and calls the real handlers over HTTP. Passed in the baseline `cargo test` (1973 passed, 0 failed, logs/cargo-test.log). Portal side of the policy; the admin form UI is not driven. Rust tests exist (crates/mini-portal/tests/devices_policy.rs) but they are not a script; PL-4 and PL-26 mark it done. Claim covers enforcement and publishing over the API only; the admin form is a separate unproven row. |
| PO-22 | Portal admin UI beyond the flows above (members, roles, settings pages, policy editor) | none | not run | none | unproven | baseline Not-covered table: Portal admin UI beyond these flows not exercised. |
| PO-23 | Hosting: in-process closed-server flag (one org on a closed server versus several orgs on shared hosting) | test: crates/mini-portal/tests/hosting.rs (1 tests; e.g. one_organisation_on_a_server_of_its_own_and_several_on_shared_hosting, one_organisation_on_a_server_of_its_own_and_several_on_shared_hosting) | pass | test | verified | Rust integration test: spawns a real Portal on port 0 and calls the real handlers over HTTP. Passed in the baseline `cargo test` (1973 passed, 0 failed, logs/cargo-test.log). Covers one organisation versus several; a real shared-hosting deployment is not exercised. PL-55: covered by crates/mini-portal/tests/hosting.rs, a Rust test; no tools/e2e script. Claim covers the in-process closed-server flag only; the shipped CLI and a real deployment are a separate unproven row. |
| PO-24 | Project access: the Portal admin UI for the access explanation and preview/apply (P30) | none | not run | none | unproven | No script. Portal UI exists (apps/portal/src/sections/ProjectAccess.tsx); not driven. |
| PO-25 | Device policy: the Portal admin form for device approval and policy | none | not run | none | unproven | No script. Form exists (apps/portal/src/sections/Devices.tsx); not driven. |
| PO-26 | Hosting: the shipped CLI and a real deployment as a closed server and as shared hosting | none | not run | none | unproven | No script. PL-55 names hosting.rs, a Rust test of the in-process flag only. |

## Collaboration

| ID | Feature | Script › check | Baseline | Kind | Status | Notes |
|---|---|---|---|---|---|---|
| CO-01 | Share a Review-scoped snapshot with a teammate and open it from the message (P10) | share-review.e2e.mjs › before sending; send; receive | pass | e2e | verified | Portal scripts start the real `mini portal` binary (spawn(binary, ["portal", ...])) with a disposable data directory. |
| CO-02 | A shared item whose live source needs its own sign-in or is down still opens as the saved copy | share-review.e2e.mjs › live source needs its own sign-in; live source unavailable | pass | e2e | verified |  |
| CO-03 | Non-recipients cannot open a share; the sender can revoke it | share-review.e2e.mjs › non-recipients cannot open it; revoke | pass | e2e | verified |  |
| CO-04 | Share a research packet from a project (P17) | packet.e2e.mjs › before sending; send; project viewer; non-project members cannot open it; revised packet; revoke | pass | e2e | verified | Portal scripts start the real `mini portal` binary (spawn(binary, ["portal", ...])) with a disposable data directory. |
| CO-05 | Evidence entries keep source, capture time and saved text; reopen shows unchanged, changed or unavailable (P25) | evidence.e2e.mjs › each entry kind is distinguished; reopen; no crawl, no sender session | pass | e2e | verified | Portal scripts start the real `mini portal` binary (spawn(binary, ["portal", ...])) with a disposable data directory. This is the Portal side. The Browser capture step is not driven by a script. |
| CO-06 | Two teammates verify and dispute evidence; a changed mind is a new review; old packets still render | evidence.e2e.mjs › Carol verifies and Ben disputes; a changed mind is a new review; old packets without evidence fields still render; non-members see nothing | pass | e2e | verified |  |
| CO-07 | Capture evidence from a live Browser page (P25, Browser side) | none | not run | none | unproven | No script drives the Browser capture. |
| CO-08 | Review a versioned PDF together in Reader (P32) | none | not run | none | unproven | Partial credit only: test crates/mini-portal/tests/document_review.rs (4 tests, pass) calls the Portal side; the Reader never calls the Portal, so the Reader part of the claim is untested. Merged (p32-reader-pdf-review): reader.e2e.mjs has no review check. |
| CO-09 | External review brought into Portal with a link back (P39) | none | not run | none | unproven | Partial credit only: test crates/mini-portal/tests/external_review.rs (8 tests, pass) runs against an in-process simulator and inbox row; no connect or link screen is driven. Design note merged separately. |
| CO-10 | Cross-Portal partner review: share read-only, recipient opens and answers, origin team sees record and revokes (P40) | partner-review.e2e.mjs › all 9 checks | pass | e2e | verified | Two hosts and two Portals with federation. |
| CO-11 | Federation: signed mail between Portals, spoofed sender refused, no widening, lockout | collab.e2e.mjs › fed-loopback; fed-two-portals; fed-spoof; fed-no-widen; fed-lockout | pass | e2e | verified | Passed in both runs; script exits 1 overall. Check-level credit; script failed overall. |
| CO-12 | Review a Mini request from a phone (P36) | none | not run | none | unproven | Partial credit only: test crates/mini-portal/tests/phone_review.rs (3 tests, pass) covers the headers and the server-side stale-version check; the page's own script never runs. tools/e2e/phone-review.e2e.mjs drives a fixture, not the shipping binary, and is not credited. |
| CO-13 | Decisions next to the work: versions, supersede, suggest versus approve, concurrent approval, read-only, history kept (P38) | decisions.e2e.mjs › fixture; from a task; a suggestion is not the decision; concurrent edits; read-only; history is kept | pass | e2e | verified | Portal scripts start the real `mini portal` binary (spawn(binary, ["portal", ...])) with a disposable data directory. |
| CO-14 | Decisions: evidence a reader can no longer open stays cited as unavailable | decisions.e2e.mjs › evidence a reader can no longer open | pass | e2e | verified |  |
| CO-15 | Cross-project dependencies, review marks and risk (P50, plus dependency cycle checks) | portfolio.e2e.mjs › cycle; review; risk; limited viewer; strangers | pass | e2e | verified | Portal scripts start the real `mini portal` binary (spawn(binary, ["portal", ...])) with a disposable data directory. |
| CO-16 | Block dependent work with one reliable mechanism (P15, same-project task dependencies) | none | not run | none | unproven | Code present. portfolio covers cross-project links; collab bot-task-blocked passed in the baseline and may cover blocking, not credited because it is a bot scenario read only by name. |
| CO-17 | Collaboration inbox is actionable across apps (P22) | none | not run | none | unproven | Code present (inbox). No script drives the inbox UI. |
| CO-18 | Direct messages in the Portal messages UI | collab.e2e.mjs › portal-messages-ui | pass | e2e | verified | Passed in both runs. Check-level credit; script failed overall. |
| CO-19 | Messages: mention, offline delivery exactly once, bot loop guard, non-member refused, grants | collab.e2e.mjs › messages-mention; messages-offline-once; messages-bot-loop; messages-nonmember; messages-grant | pass | e2e | verified | Baseline detail: pass (canvas run); inconclusive for 4 of 5 in notes run. Pass in the canvas run; the notes run skipped four of them as inconclusive because dev.mini.notes cannot use mini.messages. Check-level credit; script failed overall. |
| CO-20 | Live co-editing: converge, delete versus late write, offline queue and reconnect, SDK peer write | collab.e2e.mjs › converge-props; delete-vs-late-write; offline-reconnect; sdk-live-peer-write; latency | pass | e2e | verified | Passed in both runs. Check-level credit; script failed overall. |
| CO-21 | Notes live between two people and a shared project brief survives close and reopen (P31) | collab.e2e.mjs › notes-ui-live; notes-brief | pass | e2e | verified | Baseline detail: pass (notes run); inconclusive (canvas run). Pass in the notes run; skipped (inconclusive) in the canvas run. "Reopen" is closing and reopening the Notes view, not a host restart. Check-level credit; script failed overall. |
| CO-22 | Precise feedback on a Canvas frame: marker follows the frame, reply and resolve, viewer cannot add (P19) | collab.e2e.mjs › canvas-feedback | pass | e2e | verified | Baseline detail: pass (canvas run); inconclusive (notes run). Pass in the canvas run; inconclusive in the notes run. Check-level credit; script failed overall. |
| CO-23 | Live Browser walkthrough without sharing a session (P41) | collab.e2e.mjs › browser-walkthrough | inconclusive | e2e | unproven | skipped in every run (it drives the Browser UI and neither run used --app dev.mini.browser); never run in the baseline |
| CO-24 | Recurring project check with a human owner, in Check-ins (P34) | none | not run | none | unproven | Partial credit only: test crates/mini-portal/tests/check_digests.rs (6 tests, pass) covers digests on the Portal side; the Check-ins app UI is not driven and the Portal home does not record views (P34-1). |
| CO-25 | Facilitated team workshop in Canvas (P44) | none | not run | none | unproven | Code present by keyword. creative.e2e.mjs tests the Creative app, not a facilitated Canvas workshop. |
| CO-26 | Explicit voice capture becomes an editable team debrief (P45) | none | not run | none | unproven | Code present (apps/voice/src/ui/Debrief.tsx). No script. |

## Agent harness

| ID | Feature | Script › check | Baseline | Kind | Status | Notes |
|---|---|---|---|---|---|---|
| AH-01 | Agent changes land as one reviewable change set: a headless dry run proposes writes and none reaches disk (P27) | change-set.e2e.mjs › a headless dry run proposes three writes and none reaches the disk | pass | e2e | verified |  |
| AH-02 | Rejecting a whole proposal writes nothing | change-set.e2e.mjs › rejecting a whole proposal writes nothing | pass | e2e | verified |  |
| AH-03 | Two windows approve at once: every file applied once, the second refused; the card says Not atomic | change-set.e2e.mjs › two windows approve at once; the run view's card says Not atomic | pass | e2e | verified |  |
| AH-04 | Revert stops on a file changed by a third party and overwrites nothing | change-set.e2e.mjs › a third-party edit after apply: the revert stops on that file | pass | e2e | verified |  |
| AH-05 | Team skill versions are listed on Agent runs and kept after republish or retract (P18) | skill-versions.e2e.mjs › a run in Team/A lists org, workspace and its own project's skills; the run records the skills; after republish and retract the past run still says v2 / v1 | pass | e2e | verified | Portal scripts start the real `mini portal` binary (spawn(binary, ["portal", ...])) with a disposable data directory. |
| AH-06 | Skills are scoped: project B has its own, an outside workspace is refused | skill-versions.e2e.mjs › project B gets its own skills; a workspace Alice is not in is refused | pass | e2e | verified |  |
| AH-07 | Bots work tasks for their owner and for a colleague | collab.e2e.mjs › bot-task-own; bot-task-colleague | pass | e2e | verified | Passed in both runs. Scenario content known by name and a short comment only. Check-level credit; script failed overall. |
| AH-08 | Bot lead splits subtasks; a bot task can be edited; blocked and review tasks | collab.e2e.mjs › bot-lead-subtasks; bot-task-edited; bot-task-blocked; bot-task-review | pass | e2e | verified | Passed in both runs. Known by name only. Check-level credit; script failed overall. |
| AH-09 | Bots are private by default; settings start an app; a personal bot runs headless | collab.e2e.mjs › bot-private-default; bot-settings-app-start; bot-personal-headless | pass | e2e | verified | Passed in both runs. Known by name only. Check-level credit; script failed overall. |
| AH-10 | A scheduled bot run is caught up after the host restarts, asks the owner first and runs once | collab.e2e.mjs › bot-schedule-catchup | fail | e2e | blocked | docs/release/open-items.md line 32 (core flow, provisional): fails in all 3 runs with "the host has a portal account". |
| AH-11 | The Agent claims a mail, starts a run, and stores the reply once | collab.e2e.mjs › messages-own-bots | pass | e2e | verified | Passed in both runs. Check-level credit; script failed overall. |
| AH-12 | End-to-end company flow: bots, assignment, review, owner's yes, second-org mail | collab.e2e.mjs › company-end-to-end | pass | e2e | verified | Passed in both runs. Scenario comment read; stages not read. Check-level credit; script failed overall. |
| AH-13 | Agent bot reachable from another Portal | collab.e2e.mjs › fed-bot-remote | pass | e2e | verified | Passed in both runs. Check-level credit; script failed overall. |
| AH-14 | Run a model-backed agent task with a provider (P13 provider-neutral gate) | none | not run | none | unproven | mini-runtime and mini-caps code exist; no script runs a provider-backed run. mini-host test engines.rs failed once (docs/release/open-items.md line 11). |
| AH-15 | Long run survives an interrupted tool action and resumes (P11) | none | not run | none | unproven | merged (p11-interrupted-run). No script. |
| AH-16 | Parent and worker coordination (P12): core logic against a faked host and model | test: apps/agent/test/parent-workers.test.ts | pass | test | verified | Vitest test runs the app's real core module (runTurn and friends) against FakePlatform and a mock model, so the host side is faked. Passed in the baseline vitest run (9332 passed; the only 2 failures are sysmon and vault manifest tests). Uses a real disposable git repository for worktrees. |
| AH-17 | Inspect what Agent will read before a run (P35): core logic against a faked host and model | test: apps/agent/test/context-review-run.test.ts; apps/agent/test/context-preview.test.ts | pass | test | verified | Vitest test runs the app's real core module (runTurn and friends) against FakePlatform and a mock model, so the host side is faked. Passed in the baseline vitest run (9332 passed; the only 2 failures are sysmon and vault manifest tests). |
| AH-18 | Task graph of one project in the Agent harness (P23): core logic against a faked host and model | test: apps/agent/test/task-graph.test.ts | pass | test | verified | Vitest test runs the app's real core module (runTurn and friends) against FakePlatform and a mock model, so the host side is faked. Passed in the baseline vitest run (9332 passed; the only 2 failures are sysmon and vault manifest tests). Uses a real disposable git repository. |
| AH-19 | Turn a good run into a reusable playbook (P42): core logic against a faked host and model | test: apps/agent/test/playbook-run.test.ts | pass | test | verified | Vitest test runs the app's real core module (runTurn and friends) against FakePlatform and a mock model, so the host side is faked. Passed in the baseline vitest run (9332 passed; the only 2 failures are sysmon and vault manifest tests). Code present (Playbooks.tsx). |
| AH-20 | Hand a paused run to another person (P43): Portal API only | test: crates/mini-portal/tests/handoffs.rs (9 tests; e.g. a_teammate_sees_the_offer_and_accepts_it_under_their_own_account, the_teammate_declines_and_the_owner_may_offer_again) | pass | test | verified | Rust integration test: spawns a real Portal on port 0 and calls the real handlers over HTTP. Passed in the baseline `cargo test` (1973 passed, 0 failed, logs/cargo-test.log). Portal side of the hand-off; no Agent or Portal UI for hand-offs was found by grep (apps/portal/src/portal.ts has no /handoffs call), so no UI row is added. |
| AH-21 | Model budget and policy view (P28) | none | not run | none | unproven | Code present. No script. |
| AH-22 | Pilot app and kit upgrades with a small team first (P29) | none | not run | none | unproven | Code present (rollout). The single-host app upgrade is a Release row; the team pilot has no script. |
| AH-23 | Publish a reusable team workspace kit (P26) | none | not run | none | unproven | Code present (workspaceKit). No script. |
| AH-24 | Turn an Agent result into a teammate's review task (P14) | none | not run | none | unproven | merged. No script (see bot-task-review row for a possible partial). |
| AH-25 | Request Agent work from another team without joining its workspace (P51): Portal API only | test: crates/mini-portal/tests/work_orders.rs (10 tests; e.g. a_request_is_clarified_accepted_and_delivered_back_to_the_original_order, neither_team_gains_a_way_into_the_other_workspace) | pass | test | verified | Rust integration test: spawns a real Portal on port 0 and calls the real handlers over HTTP. Passed in the baseline `cargo test` (1973 passed, 0 failed, logs/cargo-test.log). Portal side only. Grep of apps/, ui/ and sdk/ for work-orders finds no client code, so there is no UI to prove for this feature (Portal API only). |
| AH-26 | Independent team approval at a shared boundary (P52): Portal API only | test: crates/mini-portal/tests/boundary_release.rs (9 tests; e.g. a_report_is_published_only_after_each_team_approves_its_half, either_team_can_stop_the_release_for_good) | pass | test | verified | Rust integration test: spawns a real Portal on port 0 and calls the real handlers over HTTP. Passed in the baseline `cargo test` (1973 passed, 0 failed, logs/cargo-test.log). Portal side only. Code present: crates/mini-portal/src/service/boundary_release.rs and the /boundary-releases routes in http.rs; the test drives them. |
| AH-27 | Share compute capacity without sharing workspaces or credentials (P53): Portal API only | test: crates/mini-portal/tests/compute_pool.rs (8 tests; e.g. a_pool_takes_data_jobs_and_the_mock_provider_only, admission_is_fair_under_a_burst_and_each_team_keeps_its_queue_share) | pass | test | verified | Rust integration test: spawns a real Portal on port 0 and calls the real handlers over HTTP. Passed in the baseline `cargo test` (1973 passed, 0 failed, logs/cargo-test.log). Portal side only, with the mock provider and data jobs. |
| AH-28 | Lend a piece of evidence to another team's Agent run (P54): Portal API only | test: crates/mini-portal/tests/evidence_grant.rs (9 tests; e.g. a_lender_previews_an_excerpt_and_lends_it_to_one_run, only_the_named_run_in_the_borrowing_team_can_read) | pass | test | verified | Rust integration test: spawns a real Portal on port 0 and calls the real handlers over HTTP. Passed in the baseline `cargo test` (1973 passed, 0 failed, logs/cargo-test.log). Portal side only. Grep of apps/portal finds no client for this API (no UI exists), so no UI row is added. |
| AH-29 | Receiving team accepts or rejects an Agent deliverable against a contract (P55): Portal API only | test: crates/mini-portal/tests/deliverable.rs (11 tests; e.g. terms_are_agreed_before_work_starts_and_the_reviewer_accepts_the_delivery, a_run_that_reports_success_with_a_required_source_missing_does_not_close_the_order) | pass | test | verified | Rust integration test: spawns a real Portal on port 0 and calls the real handlers over HTTP. Passed in the baseline `cargo test` (1973 passed, 0 failed, logs/cargo-test.log). Portal side only. Grep of apps/portal finds no client for this API (no UI exists), so no UI row is added. |
| AH-30 | Control room for shared Agent runs (P56): Portal API only | test: crates/mini-portal/tests/run_control.rs (9 tests; e.g. a_supervisor_sees_the_runs_of_teams_they_may_read_and_only_counts_of_the_rest, a_pending_decision_and_last_confirmed_progress_are_shown_with_the_run) | pass | test | verified | Rust integration test: spawns a real Portal on port 0 and calls the real handlers over HTTP. Passed in the baseline `cargo test` (1973 passed, 0 failed, logs/cargo-test.log). Portal side only. |
| AH-31 | Preview the impact of an Agent policy change across teams (P57): Portal API only | test: crates/mini-portal/tests/policy_preview.rs (15 tests; e.g. shows_blocked_newly_allowed_and_other_approver_with_the_deciding_rule, routing_to_another_approver_group_is_reported) | pass | test | verified | Rust integration test: spawns a real Portal on port 0 and calls the real handlers over HTTP. Passed in the baseline `cargo test` (1973 passed, 0 failed, logs/cargo-test.log). Portal side only. |
| AH-32 | Approve who pays for a joint Agent run and reconcile cost (P58): Portal API only | test: crates/mini-portal/tests/joint_run.rs (3 tests; e.g. two_owners_agree_who_pays_and_reconcile_once, a_declined_sponsor_or_one_without_capacity_never_falls_back_to_another_payer) | pass | test | verified | Rust integration test: spawns a real Portal on port 0 and calls the real handlers over HTTP. Passed in the baseline `cargo test` (1973 passed, 0 failed, logs/cargo-test.log). Portal side only, with a mock provider. |
| AH-33 | Escalate a blocked cross-team job to a human (P59): Portal API only | test: crates/mini-portal/tests/blocked_escalation.rs (10 tests; e.g. nothing_happens_before_the_deadline_and_one_wake_routes_to_the_present_primary, repeated_wakes_create_one_escalation_and_time_never_approves) | pass | test | verified | Rust integration test: spawns a real Portal on port 0 and calls the real handlers over HTTP. Passed in the baseline `cargo test` (1973 passed, 0 failed, logs/cargo-test.log). Portal side only. |
| AH-34 | One cross-team decision record for a release readiness review (P60): Portal API only | test: crates/mini-portal/tests/release_decision.rs (6 tests; e.g. both_leads_decide_and_a_new_owner_can_read_why_later, a_frozen_record_never_changes) | pass | test | verified | Rust integration test: spawns a real Portal on port 0 and calls the real handlers over HTTP. Passed in the baseline `cargo test` (1973 passed, 0 failed, logs/cargo-test.log). Portal side only. tools/e2e/decisions.e2e.mjs covers P38, a different feature. |
| AH-35 | Directory of Agent-assisted services teams can request (P61) | none | not run | none | unproven | Handoff prompt only. No code found by keyword search of crates, apps, ui and sdk (inferred; a weak match could hide partial code). Phase 5 builds it. |
| AH-36 | Evaluate a new Agent model or run strategy before switching (P62) | none | not run | none | unproven | Handoff prompt only. No code found by keyword search of crates, apps, ui and sdk (inferred; a weak match could hide partial code). Phase 5 builds it. |
| AH-37 | Reconstruct a shared run without exposing its private transcript (P63) | none | not run | none | unproven | Handoff prompt only. No code found by keyword search of crates, apps, ui and sdk (inferred; a weak match could hide partial code). Phase 5 builds it. |
| AH-38 | Resolve conflicting Agent recommendations across teams (P64) | none | not run | none | unproven | Handoff prompt only. No code found by keyword search of crates, apps, ui and sdk (inferred; a weak match could hide partial code). Phase 5 builds it. |
| AH-39 | Transfer stewardship of a team's Agent service (P65) | none | not run | none | unproven | Handoff prompt only. No code found by keyword search of crates, apps, ui and sdk (inferred; a weak match could hide partial code). Phase 5 builds it. |
| AH-40 | Team-owned library of safe Agent actions (P66) | none | not run | none | unproven | Handoff prompt only. No code found by keyword search of crates, apps, ui and sdk (inferred; a weak match could hide partial code). Phase 5 builds it. |
| AH-41 | Replan a multi-team Agent initiative when the goal changes (P67) | none | not run | none | unproven | Handoff prompt only. No code found by keyword search of crates, apps, ui and sdk (inferred; a weak match could hide partial code). Phase 5 builds it. |
| AH-42 | Show where shared Agent evidence remains after its source expires (P68) | none | not run | none | unproven | Handoff prompt only. No code found by keyword search of crates, apps, ui and sdk (inferred; a weak match could hide partial code). Phase 5 builds it. |
| AH-43 | Negotiate a work order with a partner on a separate Portal (P69) | none | not run | none | unproven | Handoff prompt only. No code found by keyword search of crates, apps, ui and sdk (inferred; a weak match could hide partial code). Phase 5 builds it. |
| AH-44 | Keep two teams' Agent changes from colliding on one shared record (P70) | none | not run | none | unproven | Handoff prompt only. No code found by keyword search of crates, apps, ui and sdk (inferred; a weak match could hide partial code). Phase 5 builds it. |
| AH-45 | Parent and worker coordination (P12) through the real host and the Agent UI | none | not run | none | unproven | No script. The vitest tests use FakePlatform and a mock model. |
| AH-46 | Inspect what Agent will read before a run (P35) through the Agent UI | none | not run | none | unproven | No script. UI present (apps/agent/src/ui/ContextReviewPanel.tsx); not driven. |
| AH-47 | Task graph in the Agent UI (P23) | none | not run | none | unproven | No script. UI present (apps/agent/src/ui/TaskGraphCard.tsx); not driven. |
| AH-48 | Playbooks: capture, publish and rerun in the Agent UI (P42) | none | not run | none | unproven | No script. UI present (apps/agent/src/ui/Playbooks.tsx); not driven. |
| AH-49 | Shared compute pools: Portal UI (P53) | none | not run | none | unproven | No script. UI present (apps/portal/src/sections/Compute.tsx); not driven. |
| AH-50 | Control room for shared Agent runs: Portal UI (P56) | none | not run | none | unproven | No script. UI present (apps/portal/src/sections/ControlRoom.tsx); not driven. |
| AH-51 | Agent policy impact preview: Portal UI (P57) | none | not run | none | unproven | No script. UI present (apps/portal/src/sections/PolicyImpact.tsx); not driven. |
| AH-52 | Joint Agent runs: Portal UI for approval and reconcile (P58) | none | not run | none | unproven | No script. UI present (apps/portal/src/sections/JointRuns.tsx); not driven. |
| AH-53 | Blocked cross-team job escalation: Portal UI (P59) | none | not run | none | unproven | No script. UI present (apps/portal/src/sections/BlockedEscalation.tsx); not driven. |
| AH-54 | Release readiness decision records: Portal UI (P60) | none | not run | none | unproven | No script. UI present (apps/portal/src/sections/Releases.tsx); not driven. |

## Cross-app

| ID | Feature | Script › check | Baseline | Kind | Status | Notes |
|---|---|---|---|---|---|---|
| XA-01 | Focus timer expires and hands the hour to Capital, which opens on it, on first and repeated opens (P3) | focus.e2e.mjs › expires a linked timer and hands off to Capital; capital.e2e.mjs › selects the handed-off hour on initial and repeated opens | pass | e2e | verified | Both checks passed although other checks in each script failed. Check-level credit; script failed overall. |
| XA-02 | Agent proposal opens in the Editor | change-set.e2e.mjs › the run view's card ... sends the whole proposal to the Editor | pass | e2e | verified |  |
| XA-03 | Schedule offers Join in Mini on a live event and opens the Creative session | schedule.e2e.mjs › offers Join in Mini on a live event...; creative.e2e.mjs › opens the session another app sends it to | pass | e2e | verified |  |
| XA-04 | Reader opens a PDF handed to it (open.file) and an Agent can read the open PDF | reader.e2e.mjs › the open.file hand-off opens the PDF; the agent reads the open PDF through the dispatcher; an agent can name another PDF | pass | e2e | verified |  |
| XA-05 | Project home opens each item in its owning app and the right project | projecthome.e2e.mjs › each item opens in its owning app and the right project | pass | e2e | verified | Checks the link or route the Portal returns; the desktop app is not driven. |
| XA-06 | Research packets travel between people and projects | packet.e2e.mjs › send; project viewer; revised packet; revoke | pass | e2e | verified |  |
| XA-07 | Intent chooser: pick which app opens a hand-off | none | not run | none | unproven | Code present (IntentChooser.tsx). No script. |
| XA-08 | Cross-app search from the palette | none | not run | none | unproven | Code present (crossSearch). No script. |
| XA-09 | Voice speaks the Agent's answer; Island shows activity from apps | none | not run | none | unproven | PL-44 says Voice cannot speak the answer. No script. |

## Developer

| ID | Feature | Script › check | Baseline | Kind | Status | Notes |
|---|---|---|---|---|---|---|
| DV-01 | Create an app from a template (`mini app new`, tools/create-app.mjs) | none | not run | none | unproven | Code present. No script. |
| DV-02 | Validate a manifest (`mini app check`, `mini app schema`) | none | not run | none | unproven | Code present. No script. |
| DV-03 | Pack an app into a .minipkg (`mini app pack`) | app-release.e2e.mjs › [package] pack v100, v110, v120, v130 | pass | e2e | verified | Packs pilot packages from apps/notes/dist through the real binary. |
| DV-04 | Pack all apps and rebuild packages/catalog.json (tools/pack-apps.mjs) | none | not run | none | unproven | Not driven by an e2e script. Rewrites the tracked packages/catalog.json on every build (docs/release/open-items.md line 40). |
| DV-05 | Publish an app version to a Portal catalog | app-release.e2e.mjs › [trust] publish 1.0.0 to the scratch portal; [upgrade] publish 1.1.0 | pass | e2e | unproven | The script publishes through the Portal API; the shipped `mini app publish` is a stub, so the user-facing publish path is unproven. Nothing hides it yet; hidden is the spec's default for unproven. |
| DV-06 | `mini app publish`, `mini app test`, `mini app dev`, `mini app sign` | none | not run | none | unproven | Stubs: main.rs bails with 'coming in a later phase'. Feature claimed in the spec but no code behind it. |
| DV-07 | Install an app from a catalog | app-release.e2e.mjs › [neighbour] Terminal installed from the bundled catalog; [install] 1.0.0 installed after the review | pass | e2e | verified |  |
| DV-08 | Install a wrong-checksum package is refused | app-release.e2e.mjs › [trust] install with a wrong checksum is refused | pass | e2e | verified |  |
| DV-09 | Private catalog import in a restricted network | private-catalog.e2e.mjs › 10 checks | pass | e2e | verified | Same as the Portal row. |
| DV-10 | Dev host (tools/dev-host) and live reload for app authors | none | not run | none | unproven | No script. |
| DV-11 | SDK: a live peer write seen through the real bridge and app bundle | collab.e2e.mjs › sdk-live-peer-write | pass | e2e | verified | Passed in both runs. Covers one SDK capability, not the SDK. Check-level credit; script failed overall. |
| DV-12 | SDK surface in general (sdk/js, ui-kit, types) | none | not run | none | unproven | Only vitest/tsc unit coverage; no script. PL-6, PL-23 and PL-43 list type gaps. |
| DV-13 | Builder app: private workshop for building a team's own Mini apps (P46) | none | not run | none | unproven | Code present by keyword. No script. |
| DV-14 | Developer docs build (tools/build-dev-docs.mjs) | none | not run | none | unproven | No script. |

## Release

| ID | Feature | Script › check | Baseline | Kind | Status | Notes |
|---|---|---|---|---|---|---|
| RL-01 | Install an app with a permission review listing what it asks for | app-release.e2e.mjs › [permissions] install opens a permission review listing host.pty; [install] 1.0.0 installed after the review | pass | e2e | verified | Disposable host and Portal. |
| RL-02 | Run an app action headless with no UI open | app-release.e2e.mjs › [headless] notes.create.v1 runs through `mini call` | pass | e2e | verified |  |
| RL-03 | Upgrade in place keeps data, settings and placement; offered as an update; old version kept on probation | app-release.e2e.mjs › [upgrade] x7 | pass | e2e | verified |  |
| RL-04 | An upgrade that adds a permission opens a review and installs nothing until confirmed | app-release.e2e.mjs › [permissions] 1.3.0 opens a review instead of installing; confirming installs | pass | e2e | verified |  |
| RL-05 | A failed start rolls back to the old version with data, settings, grants and history intact | app-release.e2e.mjs › [rollback] x6 | pass | e2e | verified |  |
| RL-06 | A broken upgrade (empty worker) is refused and the old version keeps running | app-release.e2e.mjs › [recovery] x4 | pass | e2e | verified |  |
| RL-07 | A newer minHost is refused, an equal or older one installs | app-release.e2e.mjs › [compat] minHost cases | pass | e2e | verified |  |
| RL-08 | An app's maxHost or API range is enforced | app-release.e2e.mjs › [compat] GAP | inconclusive | e2e | unproven | the script itself prints GAP: a maxHost key is ignored and the app installs; docs/release/open-items.md line 41, unclassified |
| RL-09 | Stop ends the processes an app started and leaves neighbours alone | app-release.e2e.mjs › [owned-work] Stop ends the pilot's PTY process; [neighbour] Stop of the pilot did not touch the Terminal session | pass | e2e | verified |  |
| RL-10 | Uninstall keeps or purges data; actions and token are gone; reinstall finds kept data | app-release.e2e.mjs › [uninstall] x6 | pass | e2e | verified |  |
| RL-11 | Uninstall stops processes the app started | tools/e2e/app-release.e2e.mjs › [owned-work] uninstall ends the PTY the pilot spawned, [neighbour] Terminal session survives | pass | e2e | verified | Real binary: the PTY ends, checked right after the call returns with no wait, and the neighbour survives. A shell that ignores hang-up, one scope of two, and ids that start alike are proven by the Rust test. Worker-call and UI-call endings, and the three cases above, are proven by the Rust test crates/mini-host/tests/uninstall_owned_work.rs, not by the script. |
| RL-12 | Host-run data migration on app upgrade or rollback | app-release.e2e.mjs › [migration] GAP | inconclusive | e2e | unproven | the script prints GAP: no host-run migration exists (data is app-owned, forward only); docs/release/open-items.md line 41, unclassified. Feature absent, not failing. |
| RL-13 | Upgrade the Mini host app itself (new version over old, data kept) | none | not run | none | unproven | app-release upgrades apps, and asserts the host never restarted. No script upgrades the host. |
| RL-14 | Roll back or downgrade the Mini host app | none | not run | none | unproven | No script. |
| RL-15 | Uninstall Mini itself (macOS) | none | not run | none | unproven | No script. |
| RL-16 | Install from the macOS DMG or ZIP (Mini Platform.app, self-signed, unnotarized) | none | not run | none | unproven | scripts/package-macos.sh exists; no script installs it. docs/RELEASING.md describes it. |
| RL-17 | Command-line installers (install.sh) | none | not run | none | unproven | tools/test-install.sh exists but is not in tools/e2e or the gate. |
| RL-18 | Windows and Linux installers and packages | none | not run | none | unproven | No script. Spec treats Windows and Linux as build, unit test and install-script jobs only. |
| RL-19 | Self-signed macOS identity and signing (tools/make-signing-identity.sh) | none | not run | none | unproven | PL-58: wiring present, needs an owner run. No script. |
| RL-20 | Minisign-signed SHA256SUMS manifest verification | none | not run | none | unproven | No script. |
| RL-21 | Third-party notices and licences bundled and shown (tools/third-party-notices.mjs) | none | not run | none | unproven | No script. PL-36 and PL-37 say the in-app display was missing when written. |
| RL-22 | SBOM (mini-<v>.cdx.json) generated for a release | none | not run | none | unproven | No script. `cargo deny check` fails on RUSTSEC-2026-0592 in url 2.5.8 (docs/release/open-items.md line 19) — a build check, not a feature proof. |
| RL-23 | Release notes generation (tools/test-release-notes.sh) | none | not run | none | unproven | Shell test exists, not in tools/e2e. No script. |


## Sizing

Counted by script from the tables above, after the last edit.

- Total rows: 362
- By status: blocked 4, unproven 236, verified 122
- By kind of proof: e2e 120, none 224, test 18

- Rows with no e2e script (script column is `none` or a Rust/vitest test), by area:
  - Shell and host: 29
  - Apps: 133
  - Portal: 8
  - Collaboration: 9
  - Agent harness: 41
  - Cross-app: 3
  - Developer: 8
  - Release: 11
- Rows with no proof of any kind (script `none`), by area:
  - Shell and host: 29
  - Apps: 133
  - Portal: 5
  - Collaboration: 9
  - Agent harness: 26
  - Cross-app: 3
  - Developer: 8
  - Release: 11
- Unproven rows by area:
  - Shell and host: 32
  - Apps: 138
  - Portal: 5
  - Collaboration: 10
  - Agent harness: 26
  - Cross-app: 3
  - Developer: 9
  - Release: 13

- Apps with no e2e script at all (13 of 26): Chromium engine, Builder, Check-ins, Dashboard, Files, Island, Recipes, Remote, System Monitor, Team board, Vault, Voice, Voice Island (retired). Retired Voice Island is listed because it has no script, not because a credit was withheld.
