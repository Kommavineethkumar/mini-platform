# Editor: maturity research

Scope: `apps/editor` (the Editor app, CodeMirror 6 over `host.fs`, workspace-confined).
Researched 2026-11-07. Read-only: no code, config or test was changed, and the test suites were not run.
Priority: **P0** blocks daily use or loses work. **P1** expected by users of the category. **P2** delight.

## 1. Current state

### 1.1 Surface
- `apps/editor/manifest.json`: id `dev.mini.editor` 1.0.0, category `developer`. One view `main` (full-page default, or pane). Roles: desktop and server. No settings are declared.
- Actions: `editor.open.v1` (UI handler; opens a file at a line), `editor.read.v1` (worker; default 1 MB, hard limit 5 MB), `editor.write.v1` (worker; side effect `local`; `createDirs` option).
- Intent `open.url` for `file:` links, to the main view.
- Capability: `host.fs` with roots `${workspace}` and mode `rw`. CONTRACT section 3 lists more `host.fs` ops (`mkdir`, `remove`, `watch`) that the app does not use.

### 1.2 What works today

| Area | Behaviour | Where |
| --- | --- | --- |
| Tabs | open files as tabs; dirty dot; close with a confirm for dirty tabs; Save (Cmd+S) | `src/App.tsx` (`openFile`, `save`, `closeTab`) |
| Tree | expand and collapse; hides `.git` and `.DS_Store` only (so `node_modules` shows); dirty marks; selected folder | `src/Tree.tsx`, `src/files.ts` (`sortEntries`) |
| Quick open | Cmd+P; fuzzy match over up to 8,000 files, depth 10; ignores `node_modules`, `target`, `dist`, `build` and similar | `src/QuickOpen.tsx`, `src/fuzzy.ts`, `src/files.ts` (`indexFiles`), `src/paths.ts` (`IGNORE_DIRS`) |
| Go to line | Cmd+G | `src/App.tsx`, `src/cm.ts` |
| Find and replace | CodeMirror search panel at the top; match highlighting | `src/cm.ts` (`search`, `highlightSelectionMatches`) |
| Editing | history, bracket matching and closing, fold gutter, multiple and rectangular selections, indent on input, tab size 2, keyword and word completion | `src/cm.ts` (`baseExtensions`) |
| Languages | JavaScript, JSX, TypeScript, TSX, Rust, Markdown, JSON, CSS, HTML; others plain text; packs load on demand | `src/lang.ts`, `src/paths.ts` (`langOf`) |
| External changes | checks on window focus and on visibility: clean tabs reload; dirty tabs get a banner with "Load disk version" or "Keep mine" | `src/App.tsx` (`checkExternal`, `reload`) |
| New file | dialog creates a file under the selected folder (creates missing folders) | `src/App.tsx` (`createFile`), `src/files.ts` |
| Limits | binary (NUL or replacement character) shows a placeholder; files over 2 MB show "too large" | `src/paths.ts` (`looksBinary`, `MAX_OPEN_BYTES`), `src/App.tsx` (`openFile`) |
| `file:` links | `open.url` with a file URL maps to a workspace file by matching size and mtime | `src/paths.ts` (`fileUrlPath`, `relCandidates`), `src/App.tsx` (`openFileUrl`) |
| Status bar | line and column, language, Unsaved or Saved | `src/App.tsx` |
| Agent and other apps | `editor.read.v1`, `editor.write.v1`, `editor.open.v1` | `src/worker.ts`, `src/App.tsx` |

### 1.3 Gaps confirmed in code
- **Unsaved edits are dropped silently on a context change.** The `context` handler (`src/App.tsx` line 246) clears all tabs, including dirty ones, with no prompt. Switching workspace or context discards unsaved text.
- No draft recovery: unsaved text is held only in memory (the original had `IDEDraftRecoverySnapshot`).
- No rename, delete, move, duplicate or new folder in the tree. `host.fs` supports `mkdir` and `remove`, unused here.
- No find in files, no workspace search (the original has `IDEWorkspaceSearch.swift`).
- No git status, diff or blame.
- No language intelligence (diagnostics, hover, definition, references, rename). CONTRACT section 3.5 `host.service` could host a language server; the app does not use it.
- No split editors, no tab drag or reorder, no preview tab, no breadcrumbs, no go to symbol.
- `host.fs` `watch` is unused; external changes are caught only on focus and visibility.
- Line endings and encoding are not detected or shown. Saving a CRLF file may change it to LF (not verified in a fixture; the code writes the editor's string).
- No word wrap, font size or other settings.
- No format on save; no autosave; no recent files.
- The agent can read and write a file, but cannot list or search files (only `editor.read`, `editor.write`).

### 1.4 Tests (not run for this research)
- `test/editor.test.ts` (117 lines): paths and refusal of `..`, host paths, languages, binary detection, fuzzy ranking, no-workspace detection, worker read and write limits.
- `test/intent.test.ts` (24 lines): `file:` URL handling and path candidates.
- 17 cases in total. No test covers the React UI (`App.tsx`, `QuickOpen.tsx`, `Tree.tsx`) or the context-change path.

## 2. Mature references

| Product | What makes it feel mature (2025-26) | Source |
| --- | --- | --- |
| Zed | Command palette for every action; project-wide search; multibuffers; built-in collaboration with channels and calls; Git integration; an Agent panel and an inline assistant on keys; a built-in terminal and tasks; a debugger; described as a fast, open-source editor | [zed.dev/docs](https://zed.dev/docs/) |
| VS Code | Command palette and Quick Open; split editors and editor groups in grids; breadcrumbs with the current symbol; minimap; Zen mode; preview tabs that reuse one tab; a status bar; an integrated terminal; source control with staging, history, blame, branches and worktrees; debugging; workspace trust; multi-root workspaces; remote development; agent mode with approvals and sandboxing | [user interface](https://code.visualstudio.com/docs/getstarted/userinterface), [overview](https://code.visualstudio.com/docs/supporting/FAQ) |
| Sublime Text | Speed; Ctrl/Cmd+D selects the next occurrence for quick renaming; Goto Anything; Tab Multi-Select shows several tabs side by side (version 4, build 4215). The public page lists few other features | [sublimetext.com](https://www.sublimetext.com/) |

What makes these feel mature:
- Quick Open and the command palette are the spine of the app; every action is reachable from the keyboard.
- Multi-cursor and "select next occurrence" are fast, everyday edits.
- Tabs and groups behave predictably: preview tabs, groups, breadcrumbs.
- Source control is visible in the file tree, not hidden in a panel.
- Unsaved work is protected: prompts and recovery, not silent loss.

## 3. Original Mini and Aside equivalents

| Feature | Original Mini (PARITY X2, X3; IDE sources) | Aside | Mini today |
| --- | --- | --- | --- |
| Multi-file drafts | yes (`IDESurface.swift`) | not documented | tabs with dirty state |
| Quick Open, Go to Line | Cmd+P, Cmd+G | not documented | done |
| Find in files | Cmd+Shift+F (`IDEWorkspaceSearch.swift`) | not documented | missing |
| Diff review and git review | `IDEGitReviewPath.swift`, `TaskFileDiff.swift` | not documented | missing |
| Saved-version preview and restore | `IDEWorkspaceBackup` | not documented | missing |
| Draft recovery and session restore | `IDEDraftRecoverySnapshot`, `IDEWorkspaceSessionSnapshot` | not documented | missing |
| Language server | `.mini/language-server.json`; diagnostics, completion, hover, definition, references, rename preview; checked with SourceKit-LSP and gopls (README) | not documented | missing |
| Build and debug | Go build check with diagnostics page; `IDEDebugSession.swift` (the README says debugger support is not included, so this is unverified) | not documented | missing |
| New file | `IDENewFile.swift` | not documented | done |

Aside documents no IDE. Its task file list with previews (`docs.aside.com/help/tasks`) covers agent output, not editing. The editor's parity target is therefore the original Mini IDE plus the category.

## 4. Gap list

| # | Gap | Why it matters | Pri | Size | Acceptance criterion | Host or contract dependency |
| --- | --- | --- | --- | --- | --- | --- |
| G1 | Context change drops unsaved tabs silently | Users lose text with no warning | P0 | S | Changing context with dirty tabs asks Save, Discard or Cancel; no dirty tab is cleared without a choice (UI test) | none |
| G2 | No draft recovery after quit or crash | Unsaved text is lost on quit (original recovered it) | P1 | M | Unsaved buffers are kept in kv and offered back on next open | kv only |
| G3 | No rename, delete, move or new folder | Basic file work is impossible in the app | P1 | M | Right-click offers Rename, Delete (confirm), New folder; a rename keeps open tabs pointed at the new path | `host.fs` `mkdir`, `remove` (CONTRACT 3; mode `rw` covers them) |
| G4 | No find in files | Expected in every reference; original Cmd+Shift+F | P1 | M | Cmd+Shift+F lists matches with file and line, bounded to N files and M bytes; clicking opens the file at that line | Walk with `host.fs` list and read (no change); `host.process` grep needs an allowlist |
| G5 | No git status or diff | Expected in VS Code and Zed; original review | P1 | M | Changed files carry a mark in the tree; a diff view shows HEAD against the working copy | `host.process` allowlist `git` (install review) |
| G6 | External edits seen only on focus | An agent edit while the window stays focused is not shown | P1 | S-M | A file changed by another writer reloads within 2 s while focused | `host.fs` `watch` (CONTRACT 3) |
| G7 | Missing tab keys | Keyboard users cannot close or cycle tabs | P1 | S | Cmd+W closes the tab (confirm if dirty); Ctrl+Tab cycles; Cmd+Shift+[ and ] move; unit-tested handler | none |
| G8 | No editor settings | Word wrap, font size and tab size are expected | P1 | S | Manifest settings `wordWrap`, `fontSize`, `tabSize` apply live | Manifest `settings` (no host change) |
| G9 | No language intelligence | Diagnostics and go to definition are expected (VS Code, Zed; original LSP) | P1 | L | With a configured server, a Rust or TypeScript file shows diagnostics in the gutter and go to definition works | `host.service` for a language server (CONTRACT 3.5); allowlist in manifest |
| G10 | Line endings and encoding not kept | A save can change every line of a CRLF file | P1 | S | A CRLF file saves as CRLF; the status bar shows the line ending; a UTF-8 BOM is kept | none (read and write detection) |
| G11 | Agent writes are not reviewable | The person approves a write without seeing the change | P1 | M | An approval card for `editor.write.v1` shows a line diff of old and new text | Requests payload carries the diff (shell core change) |
| G12 | Agent cannot list or search files | Agents need file discovery (PARITY H5) | P1 | S | `editor.list.v1` and `editor.search.v1` are worker actions, bounded like quick open, read-only | none (`host.fs` list and read) |
| G13 | No split editors or tab reorder | Compare two files; VS Code and Sublime have them | P2 | M | Split right opens the same tab in a second group; tabs drag to reorder | none |
| G14 | No preview tab | Single-click opens a reusable tab | P2 | S | Single-click on a file uses the preview tab; double-click pins it | none |
| G15 | No breadcrumbs or go to symbol | Navigation in long files | P2 | M | Breadcrumb shows path and symbol; Cmd+Shift+O lists symbols | Symbols from a language server (G9) or a simple parser |
| G16 | No format on save | Expected by most users | P2 | S | Save runs the configured formatter for the language, if one is set | `host.process` allowlist |
| G17 | No saved-version restore | Recovery after a bad save (original) | P2 | M | Each save keeps the previous text for 7 days; restore from a list | kv or `host.fs` under app data |
| G18 | Large files (over 2 MB) cannot be edited | Logs and generated files | P2 | M | Files up to 5 MB open read-only with a note; editing needs a prompt | `editor.read` already allows 5 MB |
| G19 | No debugger | Original sources contain a Go debug session (unverified) | P2 | L | Decision only | `host.process`, `host.service` |
| G20 | No recent files | Quick open starts empty | P2 | S | Quick open lists recent files first when the query is empty | kv |

## 5. Quick wins (each under a day)
1. G1: on a context change with dirty tabs, show Save, Discard, Cancel instead of clearing. This is the only P0 found.
2. G7 keys: Cmd+W, Ctrl+Tab and Cmd+Shift+[ and ] in the existing key handler.
3. G8 settings: `EditorView.lineWrapping`, font size and tab size through the manifest's `settings`.
4. G6: subscribe to `host.fs` `watch` for open files, falling back to the focus check.
5. G10 part: keep the line ending and BOM on read, and write them back on save.
6. G12: add `editor.list.v1` and `editor.search.v1` to the worker, reusing `indexFiles` and `fuzzy.ts`.
7. G3 part: New folder in the tree via `host.fs` `mkdir`.
8. G20: recent files at the top of Quick Open when the query is empty.

## 6. Open questions for the owner
1. Scope: a basic editor (the original's floor), or a developer IDE with language servers, git and a debugger? The answer sets G4, G5 and G9.
2. Language intelligence (G9): through language servers in `host.service`? Which languages first?
3. Git (G5): add `git` to a `host.process` allowlist (install review text: "run git in your workspace")?
4. Drafts (G2): keep unsaved text in kv, or only prompt on close?
5. Agent writes (G11): show diffs on the approval card? That needs a Requests change in the shell.
6. Save conflicts: keep the banner, or offer a merge?
7. Large files (G18): is 5 MB read-only the right limit for v1?
8. Rename and delete (G3): do deletes go to the OS trash or are they permanent (`host.fs` `remove`)?
