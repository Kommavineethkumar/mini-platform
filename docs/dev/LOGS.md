# Logs

Mini writes log files, so that when something goes wrong on a person's computer there is something to read. Console output (stderr) is unchanged; the same lines also go to a file.

## Where

| OS | Folder |
| --- | --- |
| macOS | `~/Library/Logs/Mini/` |
| Windows | `%LOCALAPPDATA%\Mini\logs\` |
| Linux | `$XDG_STATE_HOME/mini/logs/`, or `~/.local/state/mini/logs/` |

`MINI_LOG_DIR=/some/folder` replaces it (tests, support, `tools/e2e-demo.py`). The folder is deliberately outside the profile (`~/Library/Application Support/Mini` and friends), so a support tool can read it without touching the profile. On macOS and Linux the folder is `0700` and the files `0600`.

| File | Written by |
| --- | --- |
| `mini.log` | the desktop app (`mini`) and `mini serve` |
| `portal.log` | `mini portal` |

`mini logs --path` prints the folder. `mini logs [--tail N] [--portal]` prints the last N lines (default 200) of `mini.log` or `portal.log`, reading back into the previous days' files when needed. It reads the files directly, so it works when Mini is not running, and it scrubs the lines again.

In the app, **Reveal log folder** and **Copy last 200 lines** are in `ui/shell/src/pages/settings/LogActions.tsx` (see [Settings](#settings)).

## Format and levels

Plain text, one event per line: `2026-11-08T10:15:02.123456Z  INFO mini_host::protect: ...` (UTC, level, target, message). A panic is an `ERROR` line with the place and a `backtrace:` block; the shell's own console warnings and errors are `WARN` lines from `mini_desktop::shell` (`shell console: ...`). App content is not logged: an app's `console.*` text stays out unless `MINI_LOG_APP_CONSOLE=1`.

Default levels: **info** for Mini's own crates (`mini`, `mini_host`, `mini_desktop`, `mini_portal`, `mini_caps`, `mini_store`, `mini_seal`, `mini_runtime`, `mini_mcp`, `mini_contract`), **warn** for everything else.

| Variable | Effect |
| --- | --- |
| `MINI_LOG` | A `tracing` filter that replaces the defaults: `debug` (everything), `mini_host=debug,warn` (one crate), `trace`. Wins over `RUST_LOG`. |
| `RUST_LOG` | Same syntax, used when `MINI_LOG` is not set (the old variable). |
| `MINI_LOG_DIR` | The log folder. |
| `MINI_LOG_APP_CONSOLE=1` | Let app worker `console.*` text into the log (developing an app). |
| `MINI_LOG_PANIC_MESSAGE=1` | Also write the text of a panic message (scrubbed). Off by default, see below. |

For a bug report, start Mini with `MINI_LOG=debug` (macOS: `MINI_LOG=debug open -a Mini` does not pass the variable; run `MINI_LOG=debug /Applications/Mini.app/Contents/MacOS/mini` from Terminal), reproduce the problem, then `mini logs --tail 500`.

## Rotation

* The active file is renamed to `mini.2026-11-08.log` when the UTC day changes (and at start, if the file left from an earlier run is from an earlier day). A file that grows past 10 MB inside a day is renamed `mini.2026-11-08.1.log`, `.2.log` and so on.
* At most **7 files per kind** are kept, the active one included. All log files together stay under **50 MB**; the oldest archive goes first.
* Writes are not buffered, so nothing is lost when the process aborts.
* Two Mini processes (the app and `mini serve`) share `mini.log` safely: lines are appended, and the one that rotates second finds the file already moved.
* A log file never stops the app: if the folder cannot be written, Mini logs to the console only and says so once.

## Log hygiene

Every byte written to a log file, and to stderr, passes through `mini_host::hygiene::scrub` ([data-protection.md](../design/data-protection.md) DP10). It replaces sealed envelopes (`mini-seal:1:...`), values after `token`, `password`, `passphrase`, `secret`, `api_key`, `Authorization`, `Cookie`, `Bearer`, secrets registered with `hygiene::register_secret`, and long opaque runs (tokens, grouped recovery keys, hashes of 40 or more hex digits) with `[redacted]`. The scrubber is a second wall that catches secrets by shape: the first rule is still never to log a value ("Log ids, counts and codes", CONVENTIONS.md).

The panic hook writes the place (`file:line`), the thread and a backtrace, and **not the panic message**, because a message can carry private text (an `expect` on a value, an `unwrap` on an `Err` that wraps user data) that no scrubber can recognise. A developer reproducing a crash sets `MINI_LOG_PANIC_MESSAGE=1` to get the message too, scrubbed.

## Settings

Settings › Diagnostics (`ui/shell/src/pages/settings/Diagnostics.tsx`, added with System Monitor) has a **Logs** card, shown whether or not System Monitor is installed, with `<LogActions />` and `<VerboseLogs />` (`VerboseLogs.tsx`). **Verbose logs for 24 hours** raises Mini's own crates to `debug` (everything else keeps its level, and the lines are scrubbed like all others) and returns to the starting levels by itself after 24 hours or when Mini quits; a restart always starts normal. It changes the filter of the running process (`logfile::set_verbose`, a `tracing` reload handle), so it works on the desktop app and on `mini serve`, not on a process that never called `logfile::init`.

Shell-only host routes (`crates/mini-host/src/logs_api.rs`): `GET /api/v1/diagnostics/logs?tail=200[&kind=portal]` (`{dir, files, lines}`, scrubbed), `POST /api/v1/diagnostics/logs/reveal` (opens the folder in Finder, Explorer or the file manager), `GET /api/v1/diagnostics/logs/verbose` and `POST /api/v1/diagnostics/logs/verbose {on: boolean}`, both answering `{verbose, until}` (`until` in ms since the epoch, null when off; `invalid_input` for a missing `on`, `unsupported_role` when logging was not started in this process).

## Tests

| Test | Where |
| --- | --- |
| Rotation by day, size cap, seven-file limit, shared cap, tail, location per OS (all three OSes on any host, plus the real one under `cfg`), private modes | `crates/mini-host/src/logfile.rs` |
| Scrubber shapes and what must stay | `crates/mini-host/src/hygiene.rs` |
| Canary over the file, panic writes place and backtrace to the file but not the payload | `crates/mini-host/tests/logfile.rs` |
| The existing all-hosts log scan also scans a real log file | `crates/mini-host/tests/data_protection_ext.rs` |
| `mini logs --path / --tail / --portal`, scrubbed output | `crates/mini/tests/logs.rs` |
| Shell console forwarding (rate limit, caps) | `ui/shell/src/state/consoleLog.test.ts`; the desktop side is `ipc.rs` (`shell_console_lines_parse`) |
| Real binaries write scrubbed files | `tools/e2e-demo.py` (`MINI_LOG_DIR`) |
