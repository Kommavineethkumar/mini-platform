# Terminal: maturity research

Scope: `apps/terminal` (the Terminal app, xterm.js over `host.pty`).
Researched 2026-11-07. Read-only: no code, config or test was changed, and the test suites were not run.
Priority: **P0** blocks daily use. **P1** expected by users of the category. **P2** delight.

## 1. Current state

### 1.1 Surface
- `apps/terminal/manifest.json`: id `dev.mini.terminal` 1.0.0, category `developer`. One view `main` (keepAlive; pane, dock or full-page). Roles: desktop and server. No settings are declared.
- Actions: `terminal.start.v1` (UI handler; opens a session and needs the view open), `terminal.sessions.v1` (worker; reads `host.pty` list), `terminal.output.v1` (UI handler; reads the xterm buffer, up to 2,000 lines, default 200; needs the view mounted).
- Capabilities: `host.pty`, `shell.views` (Ask the Agent), `shell.sidebar` (running sessions).
- Dependencies (`package.json`): `@xterm/xterm` 6.0.0 and `@xterm/addon-fit` 0.11.0. No search, web-links, WebGL or ligature addon.

### 1.2 What works today

| Area | Behaviour | Where |
| --- | --- | --- |
| Sessions | start, select, close (kills the PTY); list ordered running first, then ended | `src/App.tsx`, `src/sessions.ts` (`orderSessions`) |
| Reattach | a new view reconnects; the host replays scrollback | `src/App.tsx` (`attach`), `src/live.ts` (`bind`) |
| Survives closing the view | sessions keep running while Mini runs | `src/App.tsx` comments; `terminal.start` semantics |
| Layout | side list when wide; tab row when narrow (under 700 px) or in the dock | `src/App.tsx` (`compact`) |
| Rendering | xterm 6, scrollback 5,000, cursor blink, Option as Meta, colours from tokens (light and dark) | `src/live.ts`, `src/theme.ts` |
| Keys | Cmd+C copies a selection; Cmd+Shift+A asks the Agent about the selection | `src/live.ts` (`key`), `src/App.tsx` |
| Context menu | Copy, Paste (Cmd+V hint if the clipboard is refused), "Explain this error" | `src/App.tsx` (`Popover` block) |
| Ask the Agent | sends the selection as an `ask.agent` intent with a terminal attachment, prompt prefilled (40k cap) | `src/sessions.ts` (`explainIntent`) |
| Exit | "[process exited with code N]" banner; the list shows Ended and the exit code | `src/live.ts` (`bind`), `src/sessions.ts` (`subline`) |
| Sidebar | publishes running sessions as `session` entries; activate and close commands | `src/App.tsx`, `src/sessions.ts` (`sidebarEntries`) |
| Polling | session list refreshed every 8 s and on visibility change | `src/App.tsx` |
| Errors | capability and role errors are mapped to plain sentences | `src/App.tsx` (`explain`) |

### 1.3 Host limits that apply (`crates/mini-caps/src/pty.rs`)
- Scrollback held by the host: `SCROLLBACK_BYTES` = 256 KiB per session.
- At most `MAX_RUNNING` = 32 running sessions; `MAX_FINISHED` = 8 ended sessions kept.
- `MAX_WRITE` = 1 MiB per write.
- CONTRACT section 3 lists `host.pty` ops as spawn, write, resize, kill and list. There is no read or scrollback op, so `terminal.output` can read only what the view's xterm buffer holds.

### 1.4 Gaps confirmed in code
- No find in output (no search addon; `src/App.tsx` loads only `FitAddon`).
- URLs are not clickable (no web-links addon).
- No shell integration: no command history, no prompt marks, no working-directory tracking beyond the host's `cwd`.
- No keyboard shortcuts for tabs (Cmd+T, Cmd+W, Cmd+1 to 9, Ctrl+Tab) or clear (Cmd+K).
- No font size or family settings; no zoom keys.
- `terminal.output.v1` fails when the view is not mounted, so the Agent cannot read a closed session.
- `terminal.start.v1` is answered only by a mounted view (`mini.handle` inside `App`), so a closed view cannot start a session.
- No agent command runner: the Agent can start a session and read output, but cannot run a command and wait for its exit code.
- No paste guard for multi-line text; no screen-reader mode toggle.
- Sessions do not survive a Mini relaunch (the host holds them in memory; PARITY T4).

### 1.5 Tests (not run for this research)
- `test/terminal.test.ts` (73 lines) and `test/sidebar.test.ts` (17 lines): 12 cases in total. They cover titles, states, ordering, sub-lines, `lastLines`, the agent prompt, the explain intent, the manifest, and the worker's list.
- No test covers `live.ts`, the xterm wiring, or the poll and reattach paths.

## 2. Mature references

| Product | What makes it feel mature | Source |
| --- | --- | --- |
| Ghostty | GPU rendering (Metal on macOS, OpenGL on Linux); native tabs and splits per window; ligatures with feature toggles; kitty graphics protocol; a quick terminal; shell integration that injects automatically for bash, zsh, fish, nushell and elvish: prompt jumping, output selection by triple-click with a modifier, and new windows opening in the current working directory; sudo and ssh wrappers, off by default | [features](https://ghostty.org/docs/features), [shell integration](https://ghostty.org/docs/features/shell-integration) |
| iTerm2 | Split panes; searchable profiles with auto-switching by host or directory; find with regex and a global search across tabs; triggers on output patterns; shell integration that tracks prompts, commands, host and directory, with prompt jumping, remembered directories and autocomplete of used commands; keyboard copy mode; a hotkey window; a keychain-backed password manager | [features](https://iterm2.com/features.html) |
| WezTerm | Multiplexing of panes, tabs and windows over local sockets, SSH or TLS; horizontal and vertical splits with keys; searchable scrollback; hyperlinks; cross-platform including Windows; configuration that reloads on save | [features](https://wezterm.org/features.html) |
| Warp | Blocks for each command's output; command history and search; workflows and notebooks; themes; a code review panel; session sharing; an agent built into the terminal | [docs index](https://docs.warp.dev/), [site](https://www.warp.dev/) |

What makes these feel mature:
- Every reference has a find, clickable links, and keys for tabs and splits.
- Shell integration turns the buffer into structure: jump between prompts, copy one command's output, reopen the directory.
- Output is treated as data the user can act on (open the file at the error line, explain the error).
- Settings are small and live: font, theme, scrollback, cursor, all changeable without a restart.

## 3. Original Mini and Aside equivalents

| Feature | Original Mini (PARITY section 2.4, README) | Aside | Mini today |
| --- | --- | --- | --- |
| Terminal surface | lazy SwiftTerm dock (Cmd+Opt+T) kept alive while hidden; `mini terminal-ui` standalone window; `mini shell` | no in-product terminal documented; CLI `aside "<task>"` and `aside mcp` | dock and full-page view; no standalone window |
| Command history | shell-integrated bash, fish and zsh, opt-in; workspace-local; search and rerun | not documented | none |
| Find in output and accessibility | find in scrollback; VoiceOver scrollback | not documented | none |
| Session restore | sessions restored after relaunch; bounded tab metadata | not documented | none (host-held only) |
| File drop | drop a file to paste its path | not documented | none |
| Agent use | `run_command` under sandbox-exec; interactive sessions; output snapshots | CLI and REPL tasks | start and read only; read needs the view |
| Explain or ask | selection to agent | not documented | done (`ask.agent` intent) |

Aside's developer surface (CLI, MCP server, browser REPL) is a separate tool, not a terminal app, so the terminal's parity target is the original Mini plus the category.

## 4. Gap list

| # | Gap | Why it matters | Pri | Size | Acceptance criterion | Host or contract dependency |
| --- | --- | --- | --- | --- | --- | --- |
| G1 | No find in output | Users look for an error line in long output (original T3) | P1 | S | Cmd+F opens a find bar; Enter and Shift+Enter move between matches; Esc closes (UI test) | `@xterm/addon-search` (npm, app-only) |
| G2 | Links not clickable; no file:line open | Error paths should open in the editor (original, Ghostty, iTerm2) | P1 | S-M | A URL in output opens in the Browser; `path:line` opens the Editor at that line via `editor.open.v1` | `@xterm/addon-web-links` (app); calling another app needs `actions.invoke` declared (install review) |
| G3 | Agent cannot read a closed session | Agent loses output when the view closes | P1 | M | With the view closed, `terminal.output.v1` returns the last 200 lines of a live session | Host `read` or scrollback op on `host.pty` (contract change), or an app-side rolling snapshot in kv (quick win 8) |
| G4 | No shell integration | No command history, prompt jumping, or per-command output (original T2; all four references) | P1 | M | After opt-in, each command is recorded with cwd and exit code per workspace; prompt jump moves to the previous prompt | Parse OSC 133 in-app with xterm handlers; shell hook needs spawn-time env or rc injection (host spawn option) |
| G5 | No tab and session shortcuts | Keyboard users cannot move between sessions | P1 | S | Cmd+T new, Cmd+W close, Cmd+1 to 9 select, Ctrl+Tab cycles; each covered by a unit test on the handler | none |
| G6 | No settings (font, size, scrollback, cursor) | Every reference offers these; users tune fonts | P1 | S | Manifest settings `fontFamily`, `fontSize`, `scrollback`, `cursorStyle` apply live to all sessions | Manifest `settings` (no host change) |
| G7 | No font zoom keys | Expected in all four references | P1 | S | Cmd+plus, Cmd+minus, Cmd+0 change font size and persist | none |
| G8 | Cannot run a command and wait for its exit | Agent tasks need exit codes (original T5) | P1 | M | `terminal.run.v1` writes a line, waits for exit or timeout, returns output and exit code; side effect `external` | Exit status exists; write, read and wait are app logic; approval per install review |
| G9 | Sessions lost on relaunch | Work resumes poorly after quit (original T4) | P2 | M | After a relaunch, sessions with the same cwd reopen in ended state with saved scrollback | Host persistence of PTY sessions (not in CONTRACT) |
| G10 | No screen-reader mode | Accessibility is expected; original had VoiceOver scrollback | P1 | S | `screenReaderMode` is on when the setting is on; the buffer is readable by VoiceOver in a manual check | xterm option; manifest setting |
| G11 | Multi-line paste not checked | A pasted script runs at once | P2 | S | Pasting more than one line asks once, with the line count; setting to skip | none |
| G12 | No file drop to paste path | Original T4 | P2 | S | Dropping a file pastes its path (quoted) | Drop path not exposed to the iframe; needs a host hand-off |
| G13 | No splits | iTerm2, WezTerm, Ghostty have them | P2 | L | Two sessions shown side by side with a divider | Shell panes or an in-app split |
| G14 | Renderer may be slow on heavy output | Output-heavy tasks | P2 | S | A 50 MB output fixture stays responsive (measured); WebGL addon only if it helps | `@xterm/addon-webgl` (app) |
| G15 | No copy on select, clear screen | Convenience | P2 | S | Setting copies on selection; Cmd+K clears the visible buffer | none |
| G16 | No global hotkey or quick terminal | Ghostty, iTerm2 | P2 | M | A hotkey brings the Terminal forward with a session | core: palette or hotkey (PARITY PAR12) |
| G17 | No remote hosts | SSH is a category expectation for many users | P2 | L | Partly done: Profiles has "New SSH host" (one shared connection per host, dead links noticed in under a minute). A remote-aware file or editor view is still a decision | core: mini-caps; policy |

No P0 gap was found in the terminal itself. The basic shell, reattach, copy, paste and the agent hand-off work in code. The top items are P1.

## 5. Quick wins (each under a day)
1. Add `@xterm/addon-search` and a find bar on Cmd+F (G1).
2. Add `@xterm/addon-web-links` so URLs open in the Browser (G2, first half).
3. Bind Cmd+T, Cmd+W, Cmd+1 to 9 and Ctrl+Tab in the `key` handler (G5).
4. Add manifest settings for font family, font size and scrollback, applied through `term.options` (G6).
5. Cmd+plus, Cmd+minus and Cmd+0 change `fontSize` on all live sessions (G7).
6. Save the last 200 lines of each session to kv every few seconds, so `terminal.output.v1` can answer with the view closed (G3, interim).
7. Multi-line paste confirmation (G11).
8. `screenReaderMode` tied to a setting (G10).

## 6. Open questions for the owner
1. Should the Agent be able to run a command and wait for its exit code (G8)? If yes, under which mode, and does it count as external?
2. Shell integration (G4): may Mini inject hooks into bash, zsh and fish at spawn? That needs a host spawn option.
3. Session persistence (G9): is it in v1, or are sessions per Mini run only?
4. Shells and folders: workspace folder by default; which shells are offered?
5. Splits (G13) or tabs only?
6. Keep a standalone terminal window (original `mini terminal-ui`), or only the dock and the app view?
7. Remote SSH (G17): in scope, or a later decision?
8. Output snapshots (G3 interim): acceptable to store terminal text in kv? It may contain secrets.
