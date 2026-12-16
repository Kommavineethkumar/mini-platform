# CEF integration: improvement plan (2026-12-14)

Scope: the Browser app's embedded Chromium (CEF, the Chromium Embedded Framework), macOS only, running out of process in `MiniCefHelper.app`. Repo root: `mini-platform`.

How this plan was made: by reading code and the audit. **Nothing was built, run or measured, and no check in this plan was executed while writing it.** Where a number matters, the phase says how to measure it (the method is in [`02-PERFORMANCE.md`](02-PERFORMANCE.md), section 4). This plan continues [`../browser-perf-2026-12-05/00-PLAN.md`](../browser-perf-2026-12-05/00-PLAN.md) and does not change it. Its phases are numbered 0 to 6, so the phases here are named **C0, C1, …** (C for CEF).

Words used here:

- **OSR**: off-screen rendering. CEF draws into a GPU surface (an IOSurface) that Mini places in its own window.
- **The helper**: `MiniCefHelper`, the native process built from `crates/mini-host/src/engines/cef_helper_mac.m`. It calls the CEF C API. The Rust host (`CefRuntime` in `crates/mini-host/src/engines/cef.rs`) starts one helper and talks to it over a Unix socket.
- **Prompt cards**: the Browser's cards that ask the person about something a page did. Their modules are `askDialog`, `askAuth`, `askPopup`, `askDownload` and `askSystem` (a script alert, a sign-in request, a pop-up, a download, a system permission). `askWhere` is a Labs feature that adds "what on the page caused this" to a card. They are shown by `apps/browser/src/ui/Prompts.tsx`.
- **X-ray**: the page-inspection overlay. **lookAgain**: the "revisit this page" memory. **island**: the floating toolbar over the page. **stain**: the page-colour tint of the Browser chrome. **kin**: the people and sharing layer.
- **Finding ids** (for example `nav-4`) are rows in [`01-FEATURE-MATRIX.md`](01-FEATURE-MATRIX.md) and objects in [`findings.json`](findings.json). A **work item** is a group of findings fixed by one mechanism; its key (for example `eval-result-channel`) is used for tracing.

## 1. Where the integration stands

The audit found 226 findings: 38 present, 88 partial, 36 broken, 61 missing, 3 slow. 188 of them are gaps. By priority the gaps are 23 P0, 70 P1, 61 P2 and 34 P3. The audit read code and measured nothing, so no cost or speed in this plan is a result.

Of the 188 gaps, the phases below plan to build 174, report 12 as unsupported or leave them conditional on a decision (`media-19`, `media-11`, `media-6`, `robust-14`, `x4-28`, `net-5`, `net-17`, `x4-17` and `x1-14` are reported as unsupported; `media-14` is conditional on D1, `media-15` on D2 and `net-12` on D10), and do not plan 2 (`perf-17`, reason in `02-PERFORMANCE.md` section 2.7, and `net-16`, reason in section 6 here). Each phase says which of these it does, under "Closes", "Reports as unsupported" or "Conditional on D#".

What exists: a CEF page renders into a layer through IOSurface Mach ports, takes mouse and keyboard input, navigates, zooms, mutes, reports title, load state and load errors, and opens pop-ups as new tabs. What is missing or fake, in the order that hurts most:

- `eval` returns `null`, so Reader, lookAgain, favicons, the agent's read and click, and the form-dirty guard read nothing (`x4-3`, `x1-17`).
- Dialogs, permissions, sign-in prompts, file choosers, downloads and the right-click menu have no CEF handler (`x4-12`, `x4-13`, `x4-14`, `x1-9`).
- Every tab shares one global request context, so private and agent tabs leak into the personal store (`net-9`, `x2-7`).
- The Chromium sandbox is off (`net-25`), the archive is never verified (`robust-15`), the helper is compiled on the person's machine, and the socket `accept()` has no timeout (`x4-29`, `x2-11`).

## 2. The architecture call

**Decision: add one request and answer channel between the app, the host and the helper, and build every missing feature on it.** Options:

| Option | What it is | Verdict |
|---|---|---|
| A. Keep adding one-off events | Each feature gets its own event and its own fire-and-forget op, as `find` and `eval` do now. | Rejected. It is how `eval` and `find` ended up returning fake results. Unknown ops fall through the `tk_execute` chain with no reply. |
| **B. A uniform request/answer channel** | Every op that carries `reqId` is acknowledged after it runs on the CEF UI thread. The host has `CefRuntime::request(tab, op, extra, timeout)` over a pending map. The helper keeps a per-tab table of held CEF callbacks (dialogs, permissions, auth, file choosers, downloads) keyed by `reqId`. Script results come back through CDP (`Runtime.evaluate`). | **Recommended.** |
| C. Windowed rendering | Let CEF own a native view. | Rejected. A view cannot be embedded across processes in Mini's layer design. It also breaks the IOSurface and overlay design. |
| D. In-process CEF | Link CEF into Mini. | Rejected. It loses crash isolation and conflicts with Mini's run loop. |

**Cost of B.** The helper gets more code in hand-written C structs under ARC, where every stored CEF callback needs manual `add_ref` and `release`. Each helper change bumps `HELPER_BUILD_REV` and forces a rebuild on every machine that has CEF, which needs the Xcode command-line tools until C15 ships a prebuilt helper. The channel has to be tested without a real helper first, so C1 and C2 add fake-helper tests before any feature uses it.

**What B unlocks.** The dialogs, permissions, sign-in prompts, file choosers and downloads (C8 to C12) are the same pattern: the helper holds a callback, the app decides, an answer op resolves it. Real `eval` (C5) fixes about a dozen consumers at once. Honest errors (C6) become possible because every op can report `unsupported_role`. Later phases reuse the channel for find counts, capture, history, notifications and agent automation, through one generic `cdp` op.

**Rules for the channel.** Errors are `MiniError` with the narrowest code (`unsupported_role` 422, `conflict` 409 with `detail.reason`, `timeout` 408). Changes to the contract are additive and camelCase. Nothing is held without a deadline, and a held callback is released on tab close and on helper disconnect.

## Standard checks and conventions used by every phase

None of these were run while writing this plan.

- **Rust (host):** `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`. Always scope to a crate, never `--workspace`. Rust tests are inline `#[cfg(test)]` modules in `cef.rs` and `mod.rs`, so they add no files. Refusal tests for security-sensitive changes go in `crates/mini-host/tests/security.rs` (`cargo test -p mini-host --test security`).
- **Helper compile check** (derived from the build command in `build_macos_helper_bundle`): `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`. The installed dir is `~/Library/Application Support/Mini/engines/cef/<version>/`. The real build happens when the app starts after a `HELPER_BUILD_REV` change.
- **Desktop crate:** `cargo clippy -p mini-desktop`, `cargo test -p mini-desktop --lib`.
- **Browser app:** `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`.
- **Shell:** `pnpm --filter @mini/shell typecheck`, `pnpm --filter @mini/shell test`.
- **Repo:** `pnpm lint` (the Biome and clippy ratchet; it may fall but must not rise, and if it falls run `pnpm lint --update` and commit `tools/lint-baseline.json`), `pnpm check:case`, and `tools/gate.sh --fast` before merge. The full gate is `tools/gate.sh --e2e --binary target/debug/mini`.
- **Every phase that changes `cef_helper_mac.m` also bumps `HELPER_BUILD_REV` in `cef.rs`.** So `cef.rs` is in the file list of every such phase and counts toward the 5-file limit.
- **Shippable rule.** After each phase the app works and nothing half-wired is reachable. When a host feature needs an app change, the host side stays off (a capability flag in `features`, default false) until the app side lands.
- **Back-out.** Each phase is one reviewable change. To back it out, revert its files. A reverted helper change also needs its `HELPER_BUILD_REV` value to go back, which makes every machine rebuild once.
- **Ownership.** `docs/AGENTS.md` gives `apps/browser/` to browser-app, `crates/mini-host/` to host-core, `crates/mini-desktop/` to desktop, `ui/shell/src/pages/` to shell-pages, and `docs/` and root config to the integrator. A phase that crosses an owner's paths goes through `docs/CHANGE_REQUESTS.md`. Agents do not run `git commit`.
- **Owner's uncommitted files.** The owner's eight files have uncommitted edits: `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`, `apps/browser/src/tabManager.ts`, `apps/browser/src/tabManager.test.ts`, `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/cef_helper_mac.m`, `scripts/package-macos.sh` and `scripts/run-demo.sh`. This plan did not touch them. Every phase below states which of them it overlaps. **C0 asks the owner to land or set aside those edits first**, because almost every phase edits at least one of them. Other files were also dirty when this was written (2026-12-14, from `git status`): `apps/browser/src/ui/Main.tsx` and `apps/browser/src/agentActions.ts` are two of them and appear in phase file lists, so check with their author before those phases (C22, C36, C39 and C60 edit `Main.tsx`; C30 and C50 edit `agentActions.ts`). Re-run `git status` before starting any phase.

## 3. Phases

Every phase changes at most 5 files, counting tests. A work item that needs more is split across phases, and the split is stated. Order: shared plumbing (C1 to C7), P0 items (C8 to C22), cheap robustness and performance (C23 to C29), P1 items (C30 to C51), then the rest (C52 to C61). C1 to C12 are written in full. Later phases are one paragraph each, with work item keys, finding ids and files.

### C0. Land or set aside the owner's eight uncommitted files

- **Work items:** none
- **Closes:** nothing yet
- **CEF API:** none
- **Files (0):** none

**Goal.** This is a step for the owner, not a code change. Almost every phase below edits at least one of `cef.rs`, `cef_helper_mac.m`, `pages.ts`, `pages.engines.test.ts`, `tabManager.ts`, `tabManager.test.ts`, `package-macos.sh` or `run-demo.sh`. Those hold the owner's in-progress work on the memory budget, helper signing, load-error text, log severity and tab show timing. Editing on top of them makes review and back-out unreliable.

- Commit those eight files, or stash them, before C1 starts. Record the value of `HELPER_BUILD_REV` in `cef.rs` at that point (it is "11" in the working tree at the time of writing).
- Do not squash the owner's signing edits (`cp -cR` of the framework, `codesign --force --deep --sign -`, `--verify --strict`, and the `--local-app` option in `package-macos.sh`). C15 builds on them.
- The owner's edits already move three findings part of the way: `robust-22` (double discard: the warning no longer hibernates in the host), `robust-16` (log severity set to fatal only) and `perf-6` (`beforeCefShow`, `measure(fresh)`). The phases that finish them (C26, C27, C29) start from that state.

**Tests to add.** none.

**Manual check.** `git status --short` shows none of the eight files as modified.

**Checks to run before merge (none were run for this plan).** none; this phase changes no file.

**Overlap with the owner's dirty files.** None of the owner's eight files are edited.

**Risk.** None for the code. If the owner declines, every phase must be reviewed with `git diff` against the working tree, and back-out of one phase can no longer be a plain revert of its files.

**Back out.** Not applicable.

### C1. A request and acknowledgement channel between the app, the host and the helper

- **Work items:** `prompt-callback-plumbing` (part 1 of 2)
- **Closes:** nothing yet
- **Moves forward but does not close:** `robust-8`, `x1-11`, `x4-14`
- **CEF API:** The existing `cef_post_task(TID_UI)` then `tk_execute` path and `send_event_json`. No new CEF handler.
- **Files (3):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `docs/CHANGE_REQUESTS.md`

**Goal.** Give every op a reply, so later phases can ask the helper for something and know it ran, failed or is unknown. Nothing calls it yet, so the app behaves as before. This is the plumbing that the architecture call in section 2 rests on.

**Three ids, kept apart.** They are easy to mix up, so every phase uses these names:

- `reqId` (integer, issued by `CefRuntime::request`) pairs one host-to-helper op with its `ack` or `evalResult`. It never reaches the app.
- `requestId` (string such as `rq_3_ab12`, issued by the host's prompt store) is what the app sees on a `dialog`, `permission`, `authRequest` or `fileChooser` event and echoes in its answer. `apps/browser/src/core/prompts.ts` (`parsePrompt`) drops a prompt that has no `requestId`.
- `cbId` (integer, issued by the helper) is the helper's key for one held CEF callback. The host maps `requestId` to `cbId` and the helper never sees `requestId`.

- Helper: split the body of `tk_execute` into `run_op()`, which runs one op on the UI thread and returns a status: `ok`, `unknown_op`, `no_tab` (the tab id is not in the helper's map), `not_ready` (the browser or its host does not exist yet) or `bad_args`. `tk_execute` becomes a wrapper that calls `run_op()` and sends exactly one `{"event":"ack","reqId":N,"ok":true}` or `{"event":"ack","reqId":N,"ok":false,"error":"<status>"}` for a message that carries `reqId`. Today `tk_execute` returns early in several places (no `op`, `create`, `quit`, a missing value, `close`) and guards some ops with `&& browser`, so those paths would otherwise send no ack or two. The last `else` of the op chain returns `unknown_op` instead of falling through. Messages without `reqId` behave as now.
- **Async ops are exempt from the automatic ack.** `run_op()` returns `pending` for `eval` and `cdp` (added in C5), which answer later with their own `evalResult` event. Acking them at the end of the UI-thread block would tell the host the script had finished when it had only started. C1 defines the `ASYNC_OPS` set (empty until C5) and the rule that an async op replies exactly once on every path.
- Host: `CefRuntime::request(tab, op, extra, timeout)` allocates a `reqId`, stores a one-shot sender in a `pending` map under a mutex, sends the line with `HelperProc.send_json`, and awaits with a deadline. A timeout returns `timeout` (408). A late ack is dropped.
- Host: `on_helper_event` intercepts `ack` and `evalResult` before the tab lookup. Today it handles `ready`, returns early when there is no `id`, and only then looks the tab up, so a reply that carries no tab would be lost or relayed. Neither is ever relayed as a `webview.event`. `on_helper_disconnected` fails every pending request with `conflict` and `detail.reason: "helper_gone"`.
- `docs/CHANGE_REQUESTS.md`: one row asking the integrator to add the app-visible fields below to `docs/CONTRACT.md` (the integrator owns that file, so this phase does not edit it). All are additive, and the app treats a missing field as false, so no phase breaks if a row is late. `ack`, `evalResult` and `cdp` are helper-socket messages between `cef.rs` and the helper, not part of the app contract, and have no row.

| Field or event | Added by | Phases that may rely on it |
|---|---|---|
| `features.page.evalReturnsValues` | C4, flipped to true by C5 | C4, C5, and any app code that reads a value back from a page |
| `features.page.*` (`download`, `popupWidgets`, `contextMenu`, `find`, `fullscreen`) | the phase that builds each one | that phase's app side only |
| `features.media` | C19 | C19, C59, C61 |
| `features.sandbox` | C16 | C16 |
| `fellBackFrom` on the `create` response | C23 | C23 |
| events `contextMenu`, `fullscreen`, `focus`, `certError`, and the `create` flags `contextMenu: true`, `fullscreen: true`, `shellKeys: true` | C21, C35, C38, C53 | their app sides: C22, C36, C39 and C54. The host emits `contextMenu`, `fullscreen` and `focus` only when `create` asked for them |

  C3, C17 and later phases extend this row instead of adding new ones.
- `HELPER_BUILD_REV` goes up by one (a helper change).

**Tests to add.** Inline in `cef.rs` with an in-memory channel, not a real helper: an ack resolves its request; a missing ack times out; a disconnect fails all pending requests; a late or duplicate ack is ignored; `ack` and `evalResult` are not relayed to the app; an `ack` carrying `no_tab` and one carrying `not_ready` each fail their request with the matching error; one op yields exactly one ack. The helper side (`run_op()` statuses, the async exemption) cannot be unit-tested in Rust. It is covered by the clang syntax check, the manual check below, and the fake-helper harness that C2 builds, where a test plays the helper over a socket pair.

**Manual check.** Start the app with a CEF tab. Load a page, go back and forward, zoom, mute and close. Nothing should change. Send an op for a closed tab id and check the host logs `no_tab` rather than hanging. The first start after this phase rebuilds the helper, which needs the Xcode command-line tools until C15.

**Checks to run before merge (none were run for this plan).** `cargo fmt -p mini-host -- --check`; `cargo clippy -p mini-host --all-targets`; `cargo test -p mini-host`; `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`; `pnpm lint`; `pnpm check:case`; `tools/gate.sh --fast`.

**Overlap with the owner's dirty files.** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`.

**Risk.** An ack sent from the wrong thread can arrive before the op's effect is visible; the ack must be sent at the end of the UI-thread block. Splitting `tk_execute` touches every op, so the manual check must run each existing op once. A missing ack only costs a timeout, because nothing depends on it yet.

**Back out.** Revert the three files and restore `HELPER_BUILD_REV`; every machine rebuilds the helper once.

### C2. A helper start that cannot hang, and a shutdown that cannot orphan

- **Work items:** `helper-listener-handshake`, `helper-shutdown-ordering`, `host-test-coverage`
- **Closes:** `net-29`, `perf-14`, `robust-4`, `x4-29`, `x2-11`, `perf-22`, `robust-5`, `robust-11`
- **CEF API:** `cef_browser_host_t::close_browser` on every browser, `cef_life_span_handler_t::on_before_close`, `cef_quit_message_loop`, `cef_shutdown`, and `cef_cookie_manager_t::flush_store` before quit.
- **Files (2):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`

**Goal.** Starting the helper has a deadline and a check that the child is alive; the control socket only accepts the helper; quitting closes browsers in order and kills what is left. This phase comes straight after C1 for two reasons: it removes a hang that every later phase would otherwise run into, and the fake-helper harness it builds is what C5, C8 and later phases test against.

- Host: `ensure_helper` today calls a blocking `listener.accept()` under the `starting` lock with no timeout, so a helper that dies early hangs every CEF tab. Replace it with a non-blocking accept loop that checks `child.try_wait()` each turn and gives up after a deadline (start with 15 s, make it a constant; it is a guess, not a measurement). Failure returns `timeout` (408) with a plain message, and the `starting` lock is released.
- Host: the socket lives in a new `0700` directory under the temp dir, not just a `0600` file. A random 128-bit token is passed to the helper in an environment variable; the helper sends it as the first line, and the host drops a connection with a wrong token and keeps waiting until the deadline.
- Helper: `quit` closes every browser, waits for each `on_before_close`, flushes cookies, quits the message loop, then calls `cef_shutdown`. Host: waits a bounded time (start with 2 s, a named constant and a guess; `02-PERFORMANCE.md` section 2.8 uses the same figure), then sends `SIGKILL` to the helper's process group. The helper already runs in its own process group (`cmd.process_group(0)` in `ensure_helper`), and `HelperProc::drop` already calls `kill_group` (defined in `engines/mod.rs`), so the renderer and GPU helpers die with it. This phase keeps both. It adds the ordered close and the bounded wait in front of them, and it **does not drop `kill_group` or the quit-on-EOF in the helper**: they are the last line of defence when the host is killed.
- `HELPER_BUILD_REV` goes up by one.
- **Fake-helper tests (`robust-11`).** A test harness inside `cef.rs` plays the helper over a `UnixStream` pair. It covers: no connection before the deadline; early exit; a wrong token; ordered quit; disconnect failing pending requests (from C1). It does not cover rendering or input; later phases add tests for their own handlers.

**Tests to add.** The five cases above, inline in `cef.rs`. The wrong-token refusal is tested inline because the socket is private to this module and `tests/security.rs` has no entry point to it.

**Manual check.** Run the app with CEF installed, open a tab, then quit and check `ps` shows no `MiniCefHelper` processes left. Rename the helper executable and open a CEF tab: the tab shows an error within the deadline, and a second tab does not hang.

**Checks to run before merge (none were run for this plan).** `cargo fmt -p mini-host -- --check`; `cargo clippy -p mini-host --all-targets`; `cargo test -p mini-host`; `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`; `pnpm lint`; `pnpm check:case`; `tools/gate.sh --fast`.

**Overlap with the owner's dirty files.** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`.

**Risk.** Too short a deadline fails on a slow first start after a rebuild; make it a named constant and log the elapsed time. `SIGKILL` can lose a cookie write if the flush did not finish; the flush comes first.

**Back out.** Revert the two files and restore `HELPER_BUILD_REV`.

### C3. Baseline numbers before any speed change

- **Work items:** `perf-baseline-instruments`
- **Closes:** nothing yet
- **Moves forward but does not close:** `perf-15`, `robust-16`, `net-22`
- **CEF API:** None. Counters and signposts only.
- **Files (5):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.ts`, `ui/shell/src/frame/sidebarSlide.ts`, `docs/research/cef-integration-2026-12-14/02a-baseline.md` (new)

**Goal.** Build the instruments listed in `02-PERFORMANCE.md` section 4 and record the numbers before any phase tries to make CEF faster. Nothing in this phase changes behaviour. The later phases that claim a speed or memory gain (C5, C13, C27, C28 and C29) wait on it, because without a "before" figure their "after" figure means nothing.

- Helper and host: per-tab counters behind a `MINI_CEF_STATS` environment switch that is off by default and costs nothing on the hot path when off. They are the frame counter in `rh_on_accelerated_paint` (`F1`), the `mach_msg` return codes and stall count (`F2`), the `was_resized` count (`R1`), the startup signposts (`S1`) and the eval counter in `eval_fire` (`E1`), all reported on the existing stats op. The ids are the rows of the table in `02-PERFORMANCE.md` section 4.
- App: `performance.mark` around the tab-switch path in `pages.ts` (`T1`, `T2`), and the slide marks in `sidebarSlide.ts` (`R1`).
- `02a-baseline.md` is a new file in this folder. It records, for each instrument, the machine, the command, the median of 10 runs on 20 tabs (the method of the earlier perf plan), the p95 where one applies, and the date. It records what was run, not what was hoped for. Rows that need a later phase (`E2` for the eval round trip, `S2` and `X1` for helper start failure and quit) are filled in by that phase (C5 and C2) and point back to this file.
- `HELPER_BUILD_REV` goes up by one.

**Tests to add.** Inline Rust test that the counters report zero and the stats op returns an empty object when `MINI_CEF_STATS` is not set. The instruments themselves are checked by running them.

**Manual check.** Run the app with `MINI_CEF_STATS=1`, open 20 CEF tabs, and read each instrument once. Run again without the switch and confirm the stats op is empty and the page behaves as before.

**Checks to run before merge (none were run for this plan).** `cargo fmt -p mini-host -- --check`; `cargo clippy -p mini-host --all-targets`; `cargo test -p mini-host`; `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`; `pnpm --filter @mini-app/browser typecheck`; `pnpm --filter @mini-app/browser test`; `pnpm --filter @mini/shell typecheck`; `pnpm lint`; `pnpm check:case`; `tools/gate.sh --fast`.

**Overlap with the owner's dirty files.** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.ts`.

**Risk.** A counter on the paint path can itself cost frames, so each counter is one relaxed atomic increment and is compiled out of the path when the switch is off. If the owner's `beforeCefShow` and `measure(fresh)` edits (see C0) already time the tab switch, reuse those marks instead of adding new ones.

**Back out.** Revert the four code files and restore `HELPER_BUILD_REV`. `02a-baseline.md` can stay, since it is only a record.

### C4. Stop asking CEF tabs questions they cannot answer

- **Work items:** `eval-result-channel` (part 1 of 2)
- **Closes:** nothing yet
- **Moves forward but does not close:** `perf-19`, `x1-17`
- **CEF API:** None. App and host feature flag only.
- **Files (5):** `apps/browser/src/pageAudio.ts`, `apps/browser/src/pageAudio.test.ts`, `apps/browser/src/pages.ts`, `apps/browser/src/engines/model.ts`, `crates/mini-host/src/engines/mod.rs`

**Goal.** Today every CEF tab is polled for audio and every read-only script (scroll position, form-dirty check, page colour, favicon) is sent to the helper, and `eval` there returns `null` (`x4-3`). The poll fires for hidden tabs too, because CEF tabs report the adapter `native`, which `pollPageAudio` does not skip (it skips only `offscreen`, loading and tabs with authoritative audio). This phase stops the useless traffic first, so that C5, which makes `eval` real, does not switch it all on at once.

- Host: `features.page.evalReturnsValues` is added to the engine `features` that `engines/mod.rs` builds. It is `false` for CEF and `true` for every other engine. It is one of the additive fields in the C1 `CHANGE_REQUESTS` row.
- App: `engines/model.ts` parses the flag (a missing flag means `true`, so an older host changes nothing), and `pages.ts` passes it to the code that decides what to ask.
- `pageAudio.ts`: `pollPageAudio` skips a tab whose engine does not return script values, and skips any hidden CEF tab. The hidden-tab skip stays after C5, until the audio handler in C37 gives CEF a real sound event.
- `pages.ts`: for a tab whose engine does not return values, the read-only scripts (`readScroll`, the `formDirty` guard, `readPageColor`, the favicon fetch) return the same fail-safe they return today when the page gives no answer, without the round trip. Scripts that act on the page (scroll restore, clear-find, pick tools) still run.
- Favicon and audible work is enabled for CEF only after this skip is in place. C5 flips the flag to `true` and removes the skip for visible tabs.

**Tests to add.** `pageAudio.test.ts`: a hidden CEF tab is not polled; a tab on an engine that returns values still is. This phase is already at five files, so the test that `engines/model.ts` parses `evalReturnsValues` goes in `model.test.ts` with C6, which owns the rest of `features.page`.

**Manual check.** Open ten CEF tabs and wait two minutes. With `MINI_CEF_STATS=1` (C3) the `E1` counter stays at zero for hidden tabs. A tab that plays sound still shows its indicator through the existing native events.

**Checks to run before merge (none were run for this plan).** `cargo fmt -p mini-host -- --check`; `cargo clippy -p mini-host --all-targets`; `cargo test -p mini-host`; `pnpm --filter @mini-app/browser typecheck`; `pnpm --filter @mini-app/browser test`; `pnpm lint`; `pnpm check:case`; `tools/gate.sh --fast`.

**Overlap with the owner's dirty files.** Edits the owner's uncommitted `apps/browser/src/pages.ts`.

**Risk.** A skipped favicon or colour read on a CEF tab looks the same as today's `null`, so nothing regresses. The risk is a different one: if another engine reports the flag as missing it is treated as `true`, which is the old behaviour.

**Back out.** Revert the five files.

### C5. Real script results from the page

- **Work items:** `eval-result-channel` (part 2 of 2)
- **Waits on:** C1 (the channel), C2 (the fake-helper harness), C3 (the baseline numbers) and C4 (the skip of useless evals).
- **Closes:** `page-27`, `x4-3`, `x1-2`, `x1-17`, `perf-19`
- **CEF API:** `cef_browser_host_t::send_dev_tools_message` (it takes the message as JSON text, so the helper builds `{"id":N,"method":"Runtime.evaluate","params":{"expression":…,"returnByValue":true,"awaitPromise":true}}` itself) and `add_dev_tools_message_observer` (`cef_dev_tools_message_observer_t::on_dev_tools_method_result`). `execute_dev_tools_method` takes a `cef_dictionary_value_t` instead of JSON text, and a `message_id` of 0 there lets CEF choose the id and return it on the UI thread; this phase does not use it, because it needs the id before sending. All of these exist in the installed 156 headers.
- **Files (4):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/mod.rs`, `apps/browser/src/pages.engines.test.ts`

**Goal.** `eval` on a CEF tab returns the page's answer instead of `null`. This fixes Reader, lookAgain, the form-dirty guard, scroll restore, favicons read by script (`icons.ts:69` needs `=== true`), the audible poll, design pick, and the agent's selector-based read, click and type (`browser.read.v1`, `click.v1`, `type.v1`).

- Helper: a new `eval` op takes `{reqId, script}`, picks the next DevTools message id `N` for that tab (a per-tab counter that only goes up), records `N → reqId` in a per-tab map, and sends `Runtime.evaluate` with `send_dev_tools_message`. The observer matches the result to `reqId` by `N` and sends `{"event":"evalResult","reqId":N,"ok":true,"value":…}`, or `ok:false` with the exception text. A second generic op `cdp {method, params}` is added with an allow-list of methods in the helper. Later phases use it for capture (C41), history (C49), notifications (C56) and agent automation (C50).
- `eval` and `cdp` are the async ops that C1 exempts from the automatic ack. Each replies through `evalResult` exactly once on every path: a result, an exception, `bad_args`, `no_tab`, a timeout, or the tab closing.
- The observer's `cef_registration_t` (the value `add_dev_tools_message_observer` returns) lives in the per-tab record. It is created when the browser is created and released in `on_before_close`. CEF keeps the observer only while the registration is held, so dropping it early would silence every result.
- Helper-side timeout and cleanup: each map entry has a deadline (a named constant, a guess to be tuned from the `E2` figure). When it passes, or the tab closes, the helper sends `ok:false` with `timeout` or `tab_closed` and removes the entry. A `Runtime.evaluate` with `awaitPromise` that never settles therefore cannot leak a map entry or leave the host waiting for the host's own timeout.
- Host: `on_helper_event` intercepts `evalResult` before the tab lookup (the C1 rule), so the reply is matched by `reqId` alone.
- Host: in `engines/mod.rs` the CEF `"eval"` arm (today `eval_fire` then `{result:null}`) becomes `CefRuntime::request`. The result has the same shape the built-in engine returns: a value, or a `MiniError` when the script throws. Cap the result at 1 MiB; over the cap is `conflict` with `detail.reason: "result_too_large"`. `eval` on a hibernated tab returns `conflict` with `detail.reason: "hibernated"` instead of doing nothing, because `eval_fire` does nothing silently today.
- The script runs in the page's main world, as it does now. The `isolatedWorld` flag in the engine info stays false. Say this in the doc comment.
- **Decision rule for `perf-19`.** Before merge, measure the `Runtime.evaluate` round trip (`E2`) on a 1 kB result, as the median of 10 runs on 20 tabs, using the method in `02-PERFORMANCE.md` section 4, and record it in `02a-baseline.md`. If it is not inside one frame budget, treat that as a finding and open separate research. The message router (`cefQuery`, `include/wrapper/cef_message_router.h`) is C++ only. The helper is written against the C API and calls `cef_execute_process(…, NULL, NULL)` with no render-process handler, so the router is not a drop-in alternative and this plan does not compare against it. The audit measured nothing here.
- A side effect to expect: `tabManager.keepForForm` now gets real answers for CEF tabs, so CEF tabs with dirty forms are protected from discard, and favicon work now runs on visible CEF tabs (C4 flips from skip to run when this phase sets `features.page.evalReturnsValues` to `true`). The hidden-tab audio poll stays skipped until C37. This is why C5 must follow C0 and C4.
- `HELPER_BUILD_REV` goes up by one.

**Tests to add.** Inline Rust tests for the request mapping, the size cap and the hibernated case, and fake-helper tests (the C2 harness) that an `evalResult` resolves its request, that a result for a closed tab fails with `tab_closed`, and that an `eval` is not acked early. In `pages.engines.test.ts`: `evalIn` on a CEF tab resolves the value; a throwing script rejects; a hibernated tab rejects with the new reason.

**Manual check.** Open a CEF tab, then in the Browser open Reader on an article page, look at a page with a favicon, and run a lookAgain. Each should now have content. Open a tab with a half-typed form and confirm it is not discarded.

**Checks to run before merge (none were run for this plan).** `cargo fmt -p mini-host -- --check`; `cargo clippy -p mini-host --all-targets`; `cargo test -p mini-host`; `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`; `pnpm --filter @mini-app/browser typecheck`; `pnpm --filter @mini-app/browser test`; `pnpm lint`; `pnpm check:case`; `tools/gate.sh --fast`.

**Overlap with the owner's dirty files.** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.engines.test.ts`.

**Risk.** The extra eval traffic is a cost on every visible CEF tab (favicon, stain colour). Measure idle CPU with 10 background CEF tabs before and after against the `02a-baseline.md` figures, per `02-PERFORMANCE.md`. A `Runtime.evaluate` runs page script, so the result cap and the timeout are the only things that stop a hostile page from stalling a read.

**Back out.** Revert the four files. The old arm returns `null` again.

### C6. Honest answers for features CEF does not have

- **Work items:** `honest-unsupported-ops`, `engine-switch-signin-warning` (part 1 of 2 for engine-switch-signin-warning)
- **Closes:** `robust-9`, `media-20`, `net-28`, `x2-2`
- **Reports as unsupported:** `x4-17`, `x1-14` (the stub ops now say so instead of pretending; the features themselves are not built)
- **Moves forward but does not close:** `net-9`, `x2-7`, `robust-10`
- **CEF API:** None. Host and app only.
- **Files (5):** `crates/mini-host/src/engines/mod.rs`, `apps/browser/src/engines/model.ts`, `apps/browser/src/engines/model.test.ts`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`

**Goal.** Stop reporting success for operations CEF does not do, and let the app see what the engine can do from one table.

- Host: in the CEF automation `match` in `engines/mod.rs`, the stub arms `"setBlocked"` (`{ok:true,blocked:0}`), `"overlay"`, `"anchor"` and `"marks"` (`{ok:true}`), `"watch"` (`{ok:true,armed:false}`), `"adopt"` (`{adopted:true}`) and the null answers for `origins`, `stored` and `docCache` become `unsupported_role` errors ("Native CEF does not support {op} yet."). `setMuted` stays until C37. `find` stays until C31. The answer ops (`answerDialog`, `answerPermission`, `answerAuth`, `answerFileChooser`) already fall to `unsupported_role` today; they are not fake successes.
- Host: one capability table drives the existing `features.automation` flags (`snapshot`, `dialogs`, `permissions`, `auth`, `fileChooser`, `inspect`, and so on) and a `features.page` block that C4 started with `evalReturnsValues` and that this phase fills in (`find`, `contextMenu`, `download`, `fullscreen`, `print`, `popupWidgets`, `capture`). Every flag added here starts false. The block is one of the additive fields in the C1 `CHANGE_REQUESTS` row. Each later phase flips its own flag in the same change that makes the feature real.
- App: `engines/model.ts` parses the new `features.page` block next to `parseAutomation`; `engines/registry.ts` already has `automationOf` and `reportsUnsupported`, and C30 uses them to hide controls. No new `engineCan` is added.
- App: the callers of the stubbed ops (`docCacheIn` at `pages.ts:2296`, `xrayCuts.ts:122` and the X-ray, marks, overlay, anchor, watch and origins callers) are audited first. `xrayCuts.ts:96` already sets `cutUnsupported` on error code `unsupported` or `unsupported_role`, and most callers `.catch`. A caller that does not catch gets a `.catch` in `pages.ts`; if the audit finds none, `pages.ts` and its test stay unchanged.
- Interim store guard in the create branch (`wants_cef && eng.cef.enabled()`): a tab whose store is not the personal store skips CEF and is created by the built-in engine, which already honours `store_of`. This stops private and agent CEF tabs from sharing the global context until C13 removes the guard. The engine reported for that tab is the built-in one.
- `switch()` in `engines/mod.rs` (line ~1081) calls one function, `switch_warnings(from, to)`, which returns `["Sign-ins are not carried over yet."]` whenever either side is CEF, instead of `cookies {moved:0,skipped:0}, warnings:[]`. Keeping the text in one function is deliberate: C14 changes that function when cookies start to move, and C7 shows only what the host returns, so no copy elsewhere can go stale. This is the host half of `x2-2`; C7 is the settings half.

**Tests to add.** Inline Rust tests: each stub op returns `unsupported_role`; a private store never reaches the CEF create branch; the switch response carries the warning. `model.test.ts`: the new block parses, `features.page.evalReturnsValues` from C4 parses (and a missing one means `true`), and an old engine info without the block still parses. `pages.engines.test.ts`: only if a caller was changed.

**Manual check.** On a CEF tab open X-ray, Look again and a page with marks. None should show an error toast or a spinner. Open a private tab and check it is using the standard way of browsing. Change how Mini browses in Settings and read the warning.

**Checks to run before merge (none were run for this plan).** `cargo fmt -p mini-host -- --check`; `cargo clippy -p mini-host --all-targets`; `cargo test -p mini-host`; `pnpm --filter @mini-app/browser typecheck`; `pnpm --filter @mini-app/browser test`; `pnpm lint`; `pnpm check:case`; `tools/gate.sh --fast`.

**Overlap with the owner's dirty files.** Edits the owner's uncommitted `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`.

**Risk.** An unaudited caller that does not catch an `unsupported_role` rejection would show an error where it showed nothing before. The audit step is the mitigation. Private tabs now use the built-in engine, so a person who chose CEF as the default sees private tabs browse the standard way until C13.

**Back out.** Revert the five files. The stubs return success again.

### C7. Changing how Mini browses says what will happen to sign-ins and open tabs

- **Work items:** `engine-switch-signin-warning` (part 2 of 2)
- **Closes:** `x2-13`
- **CEF API:** None. Shell only.
- **Files (3):** `ui/shell/src/pages/settings/engine.tsx`, `ui/shell/src/pages/settings/engineLogic.ts`, `ui/shell/src/pages/tests/engines.test.ts`

**Goal.** Before the person changes how Mini browses to or from the CEF way, say in plain words what will happen to sign-ins and to open tabs. This is the settings half of `x2-2` and `x2-13`. `docs/dev/SIMPLE_FIRST.md` retires "Engine (browser)" as a label in favour of "How Mini browses", so the copy here does not say "engine".

- In the existing card in Settings (`ui/shell/src/pages/settings/engine.tsx`) the change asks first. The note has two parts. The first is every string in the host's `warnings` list from the switch response (C6 fills it through `switch_warnings`), each shown once. Today that is "Sign-ins are not carried over yet." and it goes away by itself when C14 makes cookies move. The second is a line that is always true: "Tabs that are already open keep browsing the way they do now." No sentence about sign-ins is written in the card itself, so it cannot go stale. The buttons are "Change how Mini browses" and "Keep as it is" (verbs naming the result, never "OK" or "Yes").
- `engineLogic.ts` decides when the note applies (either side is the CEF way) and formats the `warnings`. With an empty list only the second line shows.
- No new row. The card stays within its budget of about 6 rows; check the count before and after.
- The name of the CEF way in the text follows decision D7 (the owner). Until then the text does not name it. The Settings page strings that exist today ("Browser engine", "Default engine for new tabs", "Ask before opening a tab in another engine") are not changed here; renaming them is part of D7.

**Tests to add.** `ui/shell/src/pages/tests/engines.test.ts` (the existing engine-settings test): the open-tabs line appears for a change to or from CEF and not for the others; warnings from the host are shown once; with an empty `warnings` list no sign-in sentence is shown.

**Manual check.** In Settings, change how Mini browses to the CEF way and back. The note appears, "Keep as it is" changes nothing, and open tabs keep browsing the way they were.

**Checks to run before merge (none were run for this plan).** `pnpm --filter @mini/shell typecheck`; `pnpm --filter @mini/shell test`; `pnpm lint`; `pnpm check:case`; `tools/gate.sh --fast`.

**Overlap with the owner's dirty files.** None of the owner's eight files are edited.

**Risk.** Low. Copy only. `ui/shell/src/pages/` belongs to shell-pages, so this goes through `docs/CHANGE_REQUESTS.md` if another agent does it.

**Back out.** Revert the three files.

### C8. Held callbacks and script dialogs

- **Work items:** `prompt-callback-plumbing` (part 2 of 2), `dialogs-filechooser-auth` (part 1 of 3)
- **Closes:** `robust-8`, `x1-11`, `page-7`
- **Moves forward but does not close:** `x4-14`
- **Waits on:** C1 and C2 (the channel and the fake-helper harness).
- **CEF API:** `cef_client_t::get_jsdialog_handler`, `cef_jsdialog_handler_t::on_jsdialog` (alert, confirm, prompt), `on_dialog_closed`, `on_reset_dialog_state`, and `cef_jsdialog_callback_t::cont`.
- **Files (5):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/mod.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`

**Goal.** A page's `alert()`, `confirm()` and `prompt()` show a prompt card and the answer goes back to the page. This also builds the prompt mechanism that C9 to C12 reuse. The app contract for these events and answers already exists (`docs/CONTRACT.md` and `apps/browser/src/core/prompts.ts`), so this phase follows it exactly and invents no new names. The Chromium engine already has the same store (`engines/autostate.rs`) and answer parser (`engines/autoplan.rs`), and this phase reuses them.

- **The helper holds only the callback.** A per-tab table maps `cbId` (see C1) to the held CEF callback and its kind. The helper calls `add_ref` when it stores a callback and `release` after `cont`. It has no timer of its own and never sees `requestId`. It resolves a callback only on a host op (`resolveDialog {cbId, accept, text}`, and later `resolvePermission`, `resolveAuth`, `resolveFileChooser`, `resolveDownload`) or `cancelPrompt {cbId}`, and it always cancels what it still holds when the tab closes or the host disconnects.
- **The host owns the store and the timers.** `CefRuntime` keeps one `PageAuto` per tab (`engines/autostate.rs`, created with a nonce as the Chromium engine does). `PageAuto::add_prompt(PromptKind::Dialog, session, extra)` issues the app-visible `requestId` (the form `rq_3_ab12`), with `extra` holding the `cbId`. A prompt that nobody answers gets its safe answer from an expiry task that calls `take_if_due`. The timeouts are the ones in `PromptKind::timeout()` and in `apps/browser/src/core/prompts.ts`: 60 s for a dialog and a permission, 120 s for an auth request and a file chooser, never more than `MAX_HOLD` (30 minutes) after the prompt was raised. `cef.rs` builds the four safe answers itself (dismiss, deny, cancel, cancel), because the Chromium copy `safe_answer` is private to that engine's module.
- Helper: `on_jsdialog` returns 1, stores the callback and sends `{"event":"dialog","id":<tab id>,"cbId":…,"kind":"alert|confirm|prompt","message":…,"defaultText":…}`. **Every helper-originated prompt and download event carries a required `"id":<tab id>`**, which the helper takes from its browser-to-tab map (`MiniClient.pageId`) and never from the page. The host drops an event with no `id` instead of guessing a tab.
- Host: on that event, `add_prompt` issues the `requestId` and the host relays `dialog` to the app as `{id, requestId, kind, message, defaultText}`. `kind` is `alert`, `confirm`, `prompt` or (from C11) `beforeunload`.
- Host: `answerDialog {id, requestId, accept, text?}` in `engines/mod.rs` goes to one `CefRuntime` function that parses the arguments with `Answer::parse` and `request_id` (the same functions the Chromium engine uses), calls `take_prompt(requestId, Dialog)`, and sends `resolveDialog` to the helper through `CefRuntime::request`. A second answer for the same `requestId` finds nothing in the store and returns `not_found`, as the Chromium engine does. `holdPrompt {id, requestId}` is implemented with `PageAuto::hold_prompt` and returns `not_found` when the prompt is gone. The flag `features.automation.dialogs` becomes true.
- App: `pages.ts` already turns a `dialog` event into a card (`parsePrompt`, `autoAnswer`, `queuePrompt`), so there is **no app change for the event itself, provided the host sends `requestId`**: `parsePrompt` returns null for a prompt without one, and the card would never appear. Its `wv.answerDialog` call goes through `quiet(...)`, which swallows errors. Change it so an error from a tab that is gone or an answer that is late drops the card without a toast and logs it.
- `beforeunload` is separate and lands in C11.

**Tests to add.** `pages.engines.test.ts`: a `dialog` event with a `requestId` shows one card; accept and cancel reach `wv.answerDialog` once; a second answer is dropped; closing the tab removes the card. Rust inline: the `answerDialog` arm maps to a `resolveDialog` request; a repeat answer is refused with `not_found`; an event without `id` is not relayed; an unanswered prompt gets its safe answer after the timeout (with the timeout shortened by the `MINI_PROMPT_BACKSTOP_MS` override that `autostate.rs` already reads); `holdPrompt` moves the deadline.

**Manual check.** On a CEF tab run `alert("a")`, `confirm("b")` and `prompt("c","d")` from a test page. Each shows a card and the page continues after the answer. Leave one unanswered for over 60 s: the page continues and the card goes. Ask for `holdPrompt` on another and check it stays. Close the tab with a dialog open: no crash.

**Checks to run before merge (none were run for this plan).** `cargo fmt -p mini-host -- --check`; `cargo clippy -p mini-host --all-targets`; `cargo test -p mini-host`; `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`; `pnpm --filter @mini-app/browser typecheck`; `pnpm --filter @mini-app/browser test`; `pnpm lint`; `pnpm check:case`; `tools/gate.sh --fast`.

**Overlap with the owner's dirty files.** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`.

**Risk.** ARC plus manual reference counting is the likeliest source of a crash; the helper compile check cannot catch it, so test close-with-dialog-open by hand. A dialog from a hidden tab must queue until the tab is shown (the app already queues).

**Back out.** Revert the five files and restore `HELPER_BUILD_REV`.

### C9. Permission prompts

- **Work items:** `permission-handler` (part 1 of 3)
- **Closes:** `x4-13`, `media-5`, `media-7`
- **Moves forward but does not close:** `page-28`, `net-18`
- **Waits on:** C8 (the prompt mechanism).
- **CEF API:** `cef_client_t::get_permission_handler`, `cef_permission_handler_t::on_request_media_access_permission`, `on_show_permission_prompt`, `on_dismiss_permission_prompt`, and the `cont` method of the media and prompt callbacks. These exist in 156.
- **Files (5):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/mod.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`

**Goal.** A page's request for clipboard read and similar permissions shows the existing permission card, and the answer is remembered per site. Camera, microphone, notifications and location are answered "deny" by the host until the phase that makes them work (C18, C56, C61), so the person is never asked for something that cannot work.

- Helper: the handlers hold the callback in the C8 table and send `{"event":"permission","id":<tab id>,"cbId":…,"origin":…,"permission":…,"includes":[…]}`. CEF reports a bit mask of requested permissions, so `permission` is the first live kind in the mask and `includes` lists all of them when there is more than one. The host turns it into the app event `{requestId, origin, permission, top?, includes?}` (`requestId` from `add_prompt`, 60 s timeout) and `pages.ts` already reads those fields.
- **Which kinds are live.** The table lives in `cef.rs`. The host sends it to the helper as a `config {liveKinds:[…]}` op right after `ready` (the helper runs it in `run_op()` from C1; `config` is added to the helper's op list). A kind that is not live is denied in the helper and no event is sent. Each later phase adds its kind to the table, with no helper change. The host resends `config` after a helper restart.
- Host: `answerPermission {id, requestId, allow, remember?}` in `engines/mod.rs` goes through `Answer::parse` and `take_prompt` as in C8 and sends `resolvePermission {cbId, allow}`. `features.automation.permissions` becomes true. The host, not the helper, stores `remember` through the app's existing per-site choice.
- **Result values are unverified and may stick.** `CEF_PERMISSION_RESULT_ACCEPT` and `DENY` are documented as an explicit user action, so Chromium may save them as a content setting for the site, which would make "block" permanent without the person's per-site list showing it. The first manual check decides: deny a permission, reload, and see whether the page is asked again. If the choice persisted, answer with `CEF_PERMISSION_RESULT_DISMISS` or `IGNORE` for a one-time answer and let Mini's own `sitePerms` hold the remembered choice. Also check that repeated dismissals do not trigger Chromium's embargo, which would stop `on_show_permission_prompt` being called at all. The header says Alloy's defaults are: media requests denied, and `on_show_permission_prompt` returns `IGNORE`. The phase must not rely on them for a kind it has not made live.
- App: `pages.ts` already consumes `permission` events with `parsePrompt` and `autoAnswer`, which read the stored per-site choice (`sitePerms`). **No app change is needed provided the host sends `requestId` and `permission` as above.** Check that "allow" and "block" are remembered and can be revoked in the existing site settings (`media-7`). If revoke is missing for a kind that is now live, record it as a finding in the review; do not add UI here.
- The `origins` and `stored` stubs stay `unsupported_role` from C6.

**Tests to add.** `pages.engines.test.ts`: a remembered "allow" answers without a card; a remembered "block" answers without a card; a new request shows one card; the answer reaches `wv.answerPermission` once. Rust inline: a non-live kind is denied with no event; `answerPermission` on an unknown `requestId` is `not_found`; the `config` op is sent after `ready` and again after a restart; an event without `id` is not relayed.

**Manual check.** On a CEF tab call `navigator.clipboard.readText()` from a test page. The card appears; "Allow" returns text and "Block" rejects. Reload: the choice is remembered. Then the persistence check: answer "Block", reload, call the same API again and confirm which of Mini's remembered choice or Chromium's own setting produced the result (clear Mini's choice and ask again). Call `getUserMedia` and check it is denied without a card.

**Checks to run before merge (none were run for this plan).** `cargo fmt -p mini-host -- --check`; `cargo clippy -p mini-host --all-targets`; `cargo test -p mini-host`; `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`; `pnpm --filter @mini-app/browser typecheck`; `pnpm --filter @mini-app/browser test`; `pnpm lint`; `pnpm check:case`; `tools/gate.sh --fast`.

**Overlap with the owner's dirty files.** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`.

**Risk.** Unverified: whether Alloy OSR already shows a default permission UI, which would double up with the card, and whether `ACCEPT` and `DENY` persist (above). Check both in the first manual run before the card is enabled. The helper must not leave a callback held when the tab navigates away; `on_dismiss_permission_prompt` clears it.

**Back out.** Revert the five files and restore `HELPER_BUILD_REV`.

### C10. Downloads

- **Work items:** `download-handler`
- **Closes:** `x4-12`, `x1-12`, `net-1`, `page-29`
- **Waits on:** C8 (the held-callback mechanism).
- **CEF API:** `cef_client_t::get_download_handler`, `cef_download_handler_t::on_before_download` (`cef_before_download_callback_t::cont`), `on_download_updated` (`cef_download_item_callback_t::cancel`, `pause`, `resume`), and `cef_browser_host_t::start_download` for "Save image as" and the PDF viewer's Save.
- **Files (5):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/mod.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`

**Goal.** A download in a CEF tab appears in the existing Downloads list, shows progress, can be cancelled, and never overwrites a file.

- **One place decides.** The policy lives in `on_before_download`, not in `can_download`, because the header says `can_download` is not called for downloads that start with `cef_browser_host_t::start_download()` ("Save image as", the PDF viewer's Save). `can_download` is not implemented. A download that has not been answered by the host never starts.
- Helper: `on_before_download` copies what it needs out of the `cef_download_item_t` (the header says not to keep the item), returns 1, holds the `cef_before_download_callback_t` in the C8 table under a `cbId`, and sends `{"event":"download","id":<tab id>,"cbId":…,"downloadId":…,"url":…,"suggestedFilename":…,"mime":…}`. If the callback is released without `cont`, CEF cancels the download, so the helper releases it on tab close, host disconnect and `cancelPrompt`. It never picks the file name.
- **The name rule runs on the host, in Rust.** Strip path separators, NUL and leading dots; cap the length; if the name exists, add " (1)", " (2)"; never write outside the Downloads folder. The host applies it to `suggestedFilename`, builds the final path, and sends `resolveDownload {cbId, path}` (the helper passes it to `cont` with `show_dialog` 0) or `cancelPrompt {cbId}` if the rule refuses the name. The Chromium engine already has these rules in `engines/chromium/downloads.rs` (`directory`, `filename`, `finish`), but they are private to that module and editing it would make a sixth file, over the limit of this phase, so `cef.rs` carries a small copy with the same test cases. Moving both into one shared module is a later cleanup, not part of this plan.
- Helper: `on_download_updated` sends progress and completion with the same `id` and `downloadId`. The `cef_download_item_callback_t` it receives is held under `downloadId` so `cancelDownload {id, downloadId}` can cancel a running download, and is released when the download ends.
- Host: the events reach the app in the shape `apps/browser/src/core/downloads.ts` already parses (`DownloadEvent`): `{id, downloadId, suggestedFilename, state, receivedBytes, totalBytes, url?}` with `state` one of `started`, `completed`, `failed`, `cancelled`. `cancelDownload` and a `saveAs {url}` op use `CefRuntime::request`. `features.page.download` becomes true.
- App: `pages.ts` already consumes `download` (policy, `noteDownload`) and calls `wv.cancelDownload`; `askDownload` (the "this page wants to download" card) already exists. Check that the events match `DownloadEvent` and add the missing mapping if not. An organization policy that blocks downloads is applied by the app, which then calls `cancelDownload`. Danger warning: reuse the existing warning in `Downloads.tsx` if there is one; if not, record it as a finding in the review.

**Tests to add.** Inline Rust: the name rule refuses `../x`, `a/b`, a NUL, a very long name, and numbers duplicates; a `download` event without `id` is not relayed; the final path is passed to the helper and the helper's name is never used. `pages.engines.test.ts`: a `download` event creates one entry; progress updates it; cancel reaches `wv.cancelDownload`; a blocked policy cancels.

**Manual check.** Download a small file from a CEF tab, then the same name again: two files. Start a large download and cancel it: the partial file is gone. Right-click an image and choose "Save image as" after C22.

**Checks to run before merge (none were run for this plan).** `cargo fmt -p mini-host -- --check`; `cargo clippy -p mini-host --all-targets`; `cargo test -p mini-host`; `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`; `pnpm --filter @mini-app/browser typecheck`; `pnpm --filter @mini-app/browser test`; `pnpm lint`; `pnpm check:case`; `tools/gate.sh --fast`.

**Overlap with the owner's dirty files.** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`.

**Risk.** Unverified: whether Alloy OSR shows its own save dialog or starts downloads on its own today. Check with a first build that only logs in `on_before_download` and returns 0. A held callback or `cef_download_item_callback_t` that is never released leaks until the browser closes, and an unreleased `cef_before_download_callback_t` cancels the download. Two copies of the name rule can drift; the shared test cases are the guard.

**Back out.** Revert the five files and restore `HELPER_BUILD_REV`.

### C11. File chooser and "Leave this page?"

- **Work items:** `dialogs-filechooser-auth` (part 2 of 3)
- **Closes:** `page-8`, `page-9`, `media-21`, `net-27`
- **Moves forward but does not close:** `x4-14`
- **Waits on:** C8 (the held-callback mechanism and the `cbId` rule).
- **CEF API:** `cef_client_t::get_dialog_handler`, `cef_dialog_handler_t::on_file_dialog` (modes open, open-multiple, open-folder, save; `accept_filters`; `cef_file_dialog_callback_t::cont` and `cancel`), and `cef_jsdialog_handler_t::on_before_unload_dialog`.
- **Files (5):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/mod.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`

**Goal.** A page's `<input type=file>` opens the existing file picker flow, including multiple files, `accept` filters and the `capture` attribute (which opens a chooser, not the camera). Folder choosers are not covered, because the host's picker (`PickRequest` in `engines/chromium/automation.rs`) has no directory option; the helper cancels a `FILE_DIALOG_OPEN_FOLDER` or save request, and this phase closes `page-9` for files and filters only. Leaving a page with unsaved changes asks "Leave this page?".

- Helper: `on_file_dialog` returns 1, holds the `cef_file_dialog_callback_t` in the C8 table and sends `{"event":"fileChooser","id":<tab id>,"cbId":…,"multiple":…,"accept":[…]}`. It builds `accept[]` from all three lists CEF gives it, `accept_filters` (MIME types and extensions), `accept_extensions` (the semicolon-separated expansion of each MIME type) and `accept_descriptions`, so a page's `accept="image/*"` reaches the picker as something it can use. `on_before_unload_dialog` sends a `dialog` event of kind `beforeunload` (from C8) with the buttons "Leave" and "Stay".
- Host: the app event is `{requestId, multiple, accept[]}` (`add_prompt(FileChooser, …)`, 120 s). `answerFileChooser {id, requestId, pick?|cancel?}` goes through `Answer::parse` and `take_prompt`. **The host runs the picker; the caller never supplies paths.** On `{pick:true}` it calls the registered picker (`FilePicker::pick`, registered through `Engines::set_file_picker`, which today forwards only to the Chromium engine and now also forwards to `CefRuntime`), and sends the chosen paths to the helper as `resolveFileChooser {cbId, paths}`. On `{cancel:true}` or when the picker returns nothing it sends `cancelPrompt`. With no picker registered the answer is the same `unsupported` error the Chromium engine returns.
- `refuse_agent_pick` (`engines/mod.rs`) already runs in the router before any engine is chosen, so an agent's `{pick:true}` is refused for CEF as for the others. This phase adds a test for that and does not rely on it silently. The host also checks the picker's paths are absolute, have no NUL, and number at most 1000 (applied to the picker's own output, not to anything the caller sends).
- **Always release.** The helper calls `cancel` (or `cont` with the paths) on every path: an answer, the 120 s timeout (the host sends `cancelPrompt`), tab close and helper exit. A `cef_file_dialog_callback_t` that is neither continued nor cancelled holds the page's file input open.
- `features.automation.fileChooser` becomes true.
- App: `parsePrompt` and the file picker flow in `Prompts.tsx` already exist for other engines and **need no change provided the host sends `requestId`, `multiple` and `accept[]`**. Check that the `accept` strings (extensions and MIME types) are accepted by that flow.

**Tests to add.** Rust inline: `accept[]` is built from the three lists; a caller-supplied `paths` field is ignored; `{pick:true}` from an agent actor is refused by `refuse_agent_pick`; the picker's path checks; an unknown `requestId` is `not_found`; every exit path (answer, timeout, tab close, disconnect) ends in `cont` or `cancel`. `pages.engines.test.ts`: the event shows one card; a `pick` answer reaches `wv.answerFileChooser`; cancel sends none; `beforeunload` shows the two buttons.

**Manual check.** Choose a file, several files and a folder on a test page; try `accept="image/*"`; reload a page with a half-filled form to see "Leave this page?"; click "Stay".

**Checks to run before merge (none were run for this plan).** `cargo fmt -p mini-host -- --check`; `cargo clippy -p mini-host --all-targets`; `cargo test -p mini-host`; `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`; `pnpm --filter @mini-app/browser typecheck`; `pnpm --filter @mini-app/browser test`; `pnpm lint`; `pnpm check:case`; `tools/gate.sh --fast`.

**Overlap with the owner's dirty files.** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`.

**Risk.** `try_close_browser` for `beforeunload` interacts with the owner's `pending_close` flag in the helper (it suppresses the `closed` event on a host hibernation). Check the two paths do not fight.

**Back out.** Revert the five files and restore `HELPER_BUILD_REV`.

### C12. Sign-in prompts and client certificates

- **Work items:** `dialogs-filechooser-auth` (part 3 of 3), `prompt-callback-plumbing` (closes the last id)
- **Waits on:** C8 (the held-callback mechanism).
- **Closes:** `net-4`, `x4-14`
- **Reports as unsupported:** `net-5` (client certificates). The helper continues without a certificate; there is no picker, and a site that requires one fails.
- **CEF API:** `cef_request_handler_t::get_auth_credentials` (`cef_auth_callback_t::cont`, `cancel`) for basic, digest and proxy auth, and `on_select_client_certificate` (`cef_select_client_certificate_callback_t::select`).
- **Files (5):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/mod.rs`, `apps/browser/src/pages.engines.test.ts`, `crates/mini-host/tests/security.rs`

**Goal.** A site that asks for a username and password shows the existing sign-in card. A client-certificate request is answered the same way every time, with no certificate, and the answer is explicit rather than left to CEF's default.

- Helper, auth: the helper's `request_handler` today implements only `on_render_process_terminated`, so `get_auth_credentials` and `on_select_client_certificate` are both new members of that struct. `get_auth_credentials` is called on the **IO thread**, not the UI thread, so it must not touch the C8 table without the table's lock, or must post to the UI thread. It takes a reference on the `cef_auth_callback_t` (`add_ref`), stores it, returns 1, and calls `cancel` on the callback if storing or posting fails (a callback that is neither continued nor cancelled leaves the request waiting). It sends `{"event":"authRequest","id":<tab id>,"cbId":…,"host":…,"realm":…,"scheme":…,"isProxy":…}`. The host's app event is `{requestId, host, realm?, scheme, isProxy}` with a 120 s timeout. The helper cancels on tab close, host disconnect and `cancelPrompt`.
- Helper, client certificate: returning 0 from `on_select_client_certificate` does **not** mean CEF picks the first certificate. It means default handling, which is a certificate dialog in some builds, or, when the list CEF passes is NULL, no dialog and a request that continues without a certificate. So the handler always calls `select(NULL)` (continue without a certificate) and returns 1, and the behaviour does not depend on the build. A picker is not planned (section 6).
- Host: `answerAuth {id, requestId, username?, password?, cancel?}` goes through `Answer::parse` and `take_prompt` as in C8 and sends `resolveAuth {cbId, username, password}` or `cancelPrompt {cbId}`. The password is never logged, never stored by the host, and not placed in any error message. `features.automation.auth` becomes true.
- App: `pages.ts` and `askAuth` already handle `authRequest`; there is no app change except the test, **provided the host sends `requestId`, `host` and `scheme`**.

**Tests to add.** In `crates/mini-host/tests/security.rs` (this is a credential path): an `answerAuth` for an unknown `requestId` is `not_found`; an error message never contains the password. Rust inline: an `authRequest` event without `id` is not relayed. `pages.engines.test.ts`: the card appears once and the answer reaches `wv.answerAuth`.

**Manual check.** Open a page behind basic auth (a local test server is enough). The card appears; a wrong password asks again; "Cancel" shows the 401 page.

**Checks to run before merge (none were run for this plan).** `cargo fmt -p mini-host -- --check`; `cargo clippy -p mini-host --all-targets`; `cargo test -p mini-host`; `cargo test -p mini-host --test security`; `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`; `pnpm --filter @mini-app/browser typecheck`; `pnpm --filter @mini-app/browser test`; `pnpm lint`; `pnpm check:case`; `tools/gate.sh --fast`.

**Overlap with the owner's dirty files.** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.engines.test.ts`.

**Risk.** Continuing without a certificate breaks sites that need one (managed networks). That is a known cost, and `net-5` is reported as unsupported for that reason; section 6 lists the picker as not planned. The IO-thread rule above is the likeliest source of a crash, and the helper compile check cannot catch it, so check an auth request that arrives while a dialog from C8 is open.

**Back out.** Revert the five files and restore `HELPER_BUILD_REV`.

### C13. A request context for each store

**Work items:** `request-context-per-store` · **Waits on:** C3 (the memory baseline) and C6 (the interim guard it removes). · **Closes:** `net-9`, `net-10`, `x2-7`, `robust-10` · **CEF API:** `cef_request_context_create_context` with `cef_request_context_settings_t` (`cache_path`, `persist_session_cookies`), passed to `cef_browser_host_create_browser_sync`. The personal store keeps the existing global context, so current sign-ins survive (D11). · **Files (4):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/mod.rs`, `crates/mini-host/tests/security.rs`

**Final data layout, decided here and used by every later phase (C25 only adds the delete action).** Today `root_cache_path` is `<profile>/engines/cef/cache` (`cef.rs`, `ensure_helper`), inside the folder that `remove_installed` deletes. This phase moves it to `<profile>/engines/cef-data`, outside the install folder. The personal store is the root itself, so its sign-ins stay where CEF expects them. The agent and project stores get `engines/cef-data/stores/<store>`, which CEF requires to be inside `root_cache_path`. The one-time move (`engines/cef/cache` to `engines/cef-data`, a single `rename` on the same volume) runs in the host before the helper starts, never while a helper holds the folder, and does nothing if the target already exists. Personal sign-ins survive it (D11). Private tabs get an in-memory context (empty `cache_path`). The `create` op carries the store and the helper keeps a store-to-context map. The C6 guard that sends non-personal stores to the built-in engine is removed in `engines/mod.rs`. `NOT_MOVED` (localStorage, indexedDB, serviceWorkers, cache) is checked against the new layout. **Tests:** Rust inline: a store name maps to the right cache path and an unknown store is refused; the move runs once and is skipped when the target exists or a helper is running. `tests/security.rs`: a tab created for a private store cannot name the personal store's directory. **Manual:** Sign in to a site in a normal tab, open the same site in a private tab: signed out. Close the private tab: reopen shows nothing kept. Open an agent tab: it does not see the personal cookies. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `cargo test -p mini-host --test security`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`. **Risk:** Each context costs memory; measure an extra store with the `B1` method in `02-PERFORMANCE.md` against the `02a-baseline.md` figures (the budget is an extra tab at most 60 MB). A move that fails half way would look like signing everyone out, so the move uses `rename` and leaves the old folder untouched on error. A bug here is a privacy bug, so the refusal test is required. Overlap: `cef.rs`, `cef_helper_mac.m`. **Back out:** Revert the four files; the C6 guard comes back with them.

### C14. Cookies and clearing data on a CEF page

**Work items:** `cookie-manager-ops` · **Waits on:** C5 (the `cdp` op) and C13 (the stores). · **Closes:** `x2-1`, `x1-13`, `net-8`, `net-7`, `x2-3` · **CEF API:** `cef_request_context_t::get_cookie_manager`, `cef_cookie_manager_t::visit_all_cookies`, `set_cookie`, `delete_cookies`, `flush_store`; the DevTools method `Network.clearBrowserCache` through the C5 `cdp` op; `cef_request_context_t::clear_http_auth_credentials`; the preference `profile.block_third_party_cookies` through `set_preference`. · **Files (5):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/mod.rs`, `crates/mini-host/src/engines/cookies.rs`, `crates/mini-host/tests/security.rs`

Implement `cookies.export {store}`, `cookies.import {store, cookies}` and `syncCookies` for CEF per CONTRACT § 3.6, so changing how Mini browses and reopening a tab with the other way of browsing can carry sign-ins (`x2-1`, `x2-3`), and so Clear browsing data works for cookies (by range, using each cookie's creation time) and the cache (all or nothing, said plainly) (`net-8`, `net-7`). `engines/cookies.rs` gets the mapping between Mini's engine-neutral shape and `cef_cookie_t`, including time conversion and `sameSite`. `features.automation` cookie flags flip true. The `switch_warnings` function from C6 stops returning its sign-in line for the directions where cookies now move. C7 shows only what the host returns, so no copy in the app changes and nothing can go stale. **Tests:** Rust inline: round trip of the cookie mapping, session cookies, `partitionKey`. `tests/security.rs`: a caller cannot export or import cookies for a store it does not own. **Manual:** Sign in on the standard way of browsing, change to CEF with "migrate", and open the site: still signed in. Clear the last hour and check a cookie older than that survives. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `cargo test -p mini-host --test security`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`. **Risk:** Cookie export is a data-exfiltration path, hence the refusal test. A partial import must report `skipped` counts honestly. **Back out:** Revert the five files.

### C15. A prebuilt, signed helper

**Work items:** `helper-prebuilt-signed` · **Closes:** `robust-12`, `x3-5` · **CEF API:** None of CEF. This is packaging and the helper bundle build in `build_macos_helper_bundle`. · **Files (3):** `crates/mini-host/src/engines/cef.rs`, `scripts/package-macos.sh`, `packaging/macos/MiniCefHelper.entitlements` (new)

Build `MiniCefHelper` in the release pipeline with the same `clang` command, sign it with Mini's identity and put it inside `Mini.app`. At install time `build_macos_helper_bundle` copies the prebuilt executable and writes the `Info.plist` instead of compiling, when the prebuilt executable's recorded revision equals `HELPER_BUILD_REV`; otherwise it compiles as today (so developer builds still work). A new `packaging/macos/MiniCefHelper.entitlements` file carries what the helper needs, including `com.apple.security.cs.disable-library-validation` unless the framework is re-signed at install (D3). Waits on D3. Overlap: `cef.rs` and `scripts/package-macos.sh` hold the owner's signing edits, so this builds on `cp -cR`, `codesign --force --deep --sign -` and the `--local-app` option rather than replacing them. **Tests:** Rust inline: the prebuilt path is chosen only when the revision matches; a mismatch falls back. `bash -n scripts/package-macos.sh` is a syntax check only. **Manual:** Install the packaged app on a machine without the Xcode command-line tools and install the engine: no compile step, and a CEF tab opens. `codesign --verify --strict` on the helper bundle passes. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `bash -n scripts/package-macos.sh`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef.rs`, `scripts/package-macos.sh`. **Risk:** A wrong entitlement makes macOS kill the helper at launch, so test on a clean machine. Notarization is not tested by any command in this plan. **Back out:** Revert the three files; the helper compiles on the machine again.

### C16. Turn the Chromium sandbox on

**Work items:** `cef-sandbox` · **Closes:** `net-25`, `robust-13` · **CEF API:** `cef_settings_t.no_sandbox = 0` (it is 1 today), and `cef_sandbox_initialize` from `libcef_sandbox.dylib` (the installed build has that dylib in the framework and no `cef_sandbox.a`), called early in `main()` of every helper process type. The Renderer, GPU and Plugin helpers are hard links of one executable, so the same `main()` does it for all. · **Files (4):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/mod.rs`, `scripts/package-macos.sh`

Renderer processes run sandboxed. This starts with a spike: confirm the symbol is in the dylib, that it loads under the hardened runtime with the signing from C15, and how to see that a renderer is sandboxed (the Sandbox column in Activity Monitor). `features.sandbox` is reported in the engine info (`robust-13`). An environment variable turns the sandbox off for diagnosis; it is logged loudly and is never read from a setting. Depends on C15 (D3, D4). This is a P0 item that waits on those two spikes; if they are not answered, it moves behind the other phases and blocks none of them, and renderers stay unsandboxed with `features.sandbox` reporting that. **Tests:** Rust inline: the engine info reports the sandbox state the helper sends. Helper compile check. **Manual:** Open a CEF tab, check the renderer shows as sandboxed, and load a heavy page and a video page to see that renderers do not crash on start. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, `bash -n scripts/package-macos.sh`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `scripts/package-macos.sh`. **Risk:** High. A renderer that dies on start leaves every tab blank. The escape hatch and the rev-gated rollout (one release behind the flag) are the mitigations. **Back out:** Revert the four files, or use the diagnostic variable while the fix is made.

### C17. Pin the CEF build and check it

**Work items:** `archive-verify-pin` · **Closes:** `perf-24`, `net-24`, `x3-11`, `robust-15`, `x3-7` · **CEF API:** None of CEF. This is the install path in `ensure_installed_blocking`. · **Files (2):** `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/mod.rs`

Replace "latest from Spotify's CDN" with one pinned version and a SHA-256 for each architecture in `cef.rs`. Verify the downloaded archive with `sha2` (already a workspace dependency, so no `Cargo.toml` change) before extracting, and delete the file on a mismatch. Refuse archive entries that are absolute or contain `..`. `check()` and the engine list report the real version read from the installed framework instead of a constant (`x3-7`). The doc comment above the pin states the update rule: bump with each Mini release and on a Chromium security release (`robust-15`). Waits on D5, which must supply the hash for the chosen build. **Tests:** Rust inline: a wrong hash is refused and nothing is extracted; a `../` entry is refused; the reported version comes from the framework, not a constant. **Manual:** Install the engine on a clean profile and confirm the version shown. Corrupt the cached archive and install again: it is refused and downloaded again. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef.rs`. **Risk:** The hash must be computed by someone from the real archive; this plan did not compute it. A wrong pin blocks every install. **Back out:** Revert the two files.

### C18. Camera and microphone on macOS, and calls in the browser

**Work items:** `macos-capture-privacy` (part 1 of 2) · **Closes:** `media-1`, `media-16` · **CEF API:** `on_request_media_access_permission` (from C9) now allows capture after the system grants it; `AVCaptureDevice requestAccessForMediaType:` in the helper before the page is allowed; `NSCameraUsageDescription` and `NSMicrophoneUsageDescription` in the helper `Info.plist` (a constant in `build_macos_helper_bundle`) and in `packaging/macos/Info.plist.in`; `com.apple.security.device.camera` and `com.apple.security.device.audio-input` in `Mini.entitlements`. · **Files (5):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `packaging/macos/Mini.entitlements`, `packaging/macos/Info.plist.in`, `scripts/package-macos.sh`

Start with a spike (D4): find out whether macOS asks for camera and microphone on behalf of the helper or of Mini, and what name the prompt shows. Then wire the answer. The camera and microphone kinds in the C9 table become live. The macOS menu-bar indicator is the in-use indicator; Mini adds none. Video calls (Meet, Zoom web) need this plus the codecs question in D1. Depends on C9 and C15. This is a P0 item that waits on the D4 spike; if D4 is not answered, it moves behind the other phases and blocks none of them, and the camera and microphone kinds stay denied in the C9 table. **Tests:** Rust inline: a kind that macOS has not granted is denied. Manual only for the system prompt. **Manual:** Open a call page, accept the camera and microphone prompts, see yourself, and check the green dot. Deny in System Settings and check the page gets a clear denial. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, `bash -n scripts/package-macos.sh`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `scripts/package-macos.sh`. **Risk:** TCC attribution is unverified; the spike is the first step. A wrong entitlement or usage string makes the prompt never appear. **Back out:** Revert the five files; the kinds return to deny.

### C19. Say so when video cannot play, and use a build that can if the owner decides

**Work items:** `proprietary-codecs` · **Conditional on D1:** `media-14` (closed only if D1 picks a build with the codecs; otherwise reported as unsupported) · **CEF API:** None of CEF's handlers. At runtime the engine asks the page `MediaSource.isTypeSupported('video/mp4; codecs="avc1.42E01E"')` and `canPlayType` once per engine session through the C5 eval channel. · **Files (5):** `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/mod.rs`, `apps/browser/src/pages.engines.test.ts`, `apps/browser/src/engines/model.ts`, `apps/browser/src/ui/EngineLens.tsx`

Detect whether this CEF build can decode H.264, AAC and MP3, report it in `features.media` (additive, in the C1 `CHANGE_REQUESTS` row), and show one line on the tab's lens when it cannot: "Some video may not play in this tab." with the action "Reopen with standard browsing" (the existing reopen route). If D1 chooses a CEF build with proprietary codecs, `cef.rs` pins that build instead (C17 mechanism). Waits on D1, and depends on C5. **Tests:** Rust inline: the probe result is cached per session and parsed. `pages.engines.test.ts`: the lens line appears only when `features.media` says no. **Manual:** Open a page with an H.264 video on a CEF tab: with the build that lacks codecs, the lens says so and the route works. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.engines.test.ts`. **Risk:** The probe is one extra eval per session. A site can still choose a codec the probe did not test. **Back out:** Revert the five files.

### C20. Pop-up widgets: select lists and date pickers

**Work items:** `popup-widgets-osr` · **Closes:** `page-10`, `robust-19`, `x4-25` · **CEF API:** `cef_render_handler_t::on_popup_show`, `on_popup_size`, `on_accelerated_paint` with `type == PET_POPUP` (today `rh_on_accelerated_paint` returns early unless `PET_VIEW`), `get_screen_point`, `get_screen_info`, `get_root_screen_rect`. · **Files (4):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `crates/mini-desktop/src/cef_surface.rs`, `crates/mini-desktop/src/native/overlays.rs`

Dropdowns from `<select>`, date and colour pickers draw. The helper sends the popup surface and its rectangle in a second Mach message with a new id (`msgh_id` "MCF3"); `CefSurfacePresenter` accepts both ids for one release. A popup layer sits above the page layer and below Mini's own overlays (`native/overlays.rs`), which is the z-order part of `robust-19`. Input in the popup rectangle already arrives in view coordinates. `features.page.popupWidgets` becomes true. **Tests:** `cargo test -p mini-desktop --lib`: the presenter handles a popup message, hides on `on_popup_show(0)` and ignores a malformed one. Rust inline: Mach layout encode and decode. **Manual:** Open a page with a `<select>`, a date input and a colour input. Each shows and can be used. Open a Mini menu over a popup: the menu is above. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `cargo clippy -p mini-desktop`, `cargo test -p mini-desktop --lib`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`. **Risk:** Helper and app skew is why both ids are accepted. A wrong popup position is visible at once on a second monitor; test on one. **Back out:** Revert the four files.

### C21. Context menu: host side

**Work items:** `context-menu` (part 1 of 2) · **Closes:** `x4-23` · **CEF API:** `cef_client_t::get_context_menu_handler`, `cef_context_menu_handler_t::on_before_context_menu` (store the params), `run_context_menu` (return 1 and cancel), `on_context_menu_dismissed`; `cef_context_menu_params_t` (`get_link_url`, `get_source_url`, `get_selection_text`, `get_media_type`, `is_editable`, `get_misspelled_word`, `get_dictionary_suggestions`); `cef_frame_t::copy`, `cut`, `paste`, `select_all`, `undo`, `redo`; `cef_browser_host_t::replace_misspelling`. · **Files (3):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/mod.rs`

The host answers `hitTest` and `edit` for CEF and emits a `contextMenu {x, y, hit}` event, but only for a tab created with `contextMenu: true`, which nothing sends until C22. Until then the page behaves as today, so the phase can ship alone. The `hit` shape is the app's existing `HitTest` (`{linkUrl, srcUrl, mediaType, selectionText}`) plus `editable` and `suggestions`. **Tests:** Rust inline: params to `HitTest` mapping; `edit` maps each command to the right frame call. **Manual:** None yet; C22 is the visible half. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`. **Risk:** If a create path sets `contextMenu: true` before C22, the right-click does nothing. Keep the flag off by default. **Back out:** Revert the three files.

### C22. Context menu: the menu itself

**Work items:** `context-menu` (part 2 of 2) · **Closes:** `x1-9`, `page-1` · **CEF API:** None of CEF. App only; it uses the C21 event. · **Files (5):** `apps/browser/src/pages.ts`, `apps/browser/src/ui/Main.tsx`, `apps/browser/src/ui/PageContextMenu.tsx`, `apps/browser/src/pages.engines.test.ts`, `apps/browser/src/ui/PageContextMenu.place.test.tsx`

Right-click on a CEF page opens the existing `PageContextMenu` with the C21 hit. `pages.ts` sends `contextMenu: true` at create and relays the event to `Main.tsx`'s `handlePageContextMenu` and `setPageMenu`. Rows (at most 10): open link in a new tab, copy link address, save image as, copy image, copy, cut and paste for editable text, search for the selection, spelling suggestions. "Inspect" and "Reopen with standard browsing" sit behind "More". `features.page.contextMenu` becomes true. Sets the pace for Simple First: no row is added beyond 10. **Tests:** `PageContextMenu.place.test.tsx` and `pages.engines.test.ts`: the event opens the menu at the point; rows follow the hit; "More" holds the extras. **Manual:** Right-click a link, an image, selected text, a text field and a misspelled word. **Checks (not run):** the set for these file types in the standard checks block, that is `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`; also touches `apps/browser/src/ui/Main.tsx`, which has other uncommitted edits in `git status` (not in the owner's eight). **Risk:** The menu must close on blur and on page scroll. Overlap: `pages.ts` and `pages.engines.test.ts` hold the owner's edits. **Back out:** Revert the five files.

### C23. CEF create preconditions and fallback

**Work items:** `cef-create-preconditions` · **Closes:** `x2-4`, `x2-5`, `x2-9`, `x2-10`, `x2-6` · **Reports as unsupported:** `robust-14` (Linux and Windows: the ports are not built, and the tab says so) · **CEF API:** None of CEF. · **Files (3):** `crates/mini-host/src/engines/mod.rs`, `crates/mini-host/src/engines/cef.rs`, `crates/mini-desktop/src/engine_warmup.rs`

`create` with `engine: "cef"` no longer installs the engine invisibly inside the call. If CEF is not installed, not enabled (non-macOS, `mini serve`, `MINI_CEF_NATIVE=0`) or deleted, the tab is created by the built-in engine and the response says so (`engine: "builtin"`, additive `fellBackFrom: "cef"`, one of the fields in the C1 `CHANGE_REQUESTS` row). The startup prewarm (`prewarm_default`, `engine_warmup.rs`) runs only when the engine is installed. The create response reports the true engine kind (`offscreen`, `kind`). On Linux and Windows the host reports that this way of browsing is not available on this system, and the person sees one plain sentence saying so. Decision D6. The ports are in section 6. **Tests:** Rust inline: each of the four unavailable cases falls back; the reported kind is right. **Manual:** Delete the engine from Settings, open a tab with CEF as default: a built-in tab opens at once and the lens says why. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `cargo clippy -p mini-desktop`, `cargo test -p mini-desktop --lib`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef.rs`. **Risk:** A fallback tab can surprise someone who chose CEF; the lens line is the explanation. **Back out:** Revert the three files.

### C24. Install progress, cancel and offline

**Work items:** `install-progress-cancel` · **Closes:** `x3-1`, `x3-2`, `x3-3`, `x3-10` · **CEF API:** None of CEF. The download in `ensure_installed_blocking`. · **Files (4):** `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/mod.rs`, `ui/shell/src/pages/settings/engine.tsx`, `ui/shell/src/pages/settings/engineLive.ts`

The CEF download reports real bytes (from the response length), can be cancelled (a cancel token the download loop checks), has a connect and a stall timeout, and resumes with an HTTP range request when it can. An offline first run says "Connect to the internet to finish setting this up." The engine install row in Settings shows the real progress and a "Cancel" button. Replaces the fake progress. **Tests:** Rust inline: progress is monotone and ends at the file size; cancel stops the loop and leaves no partial install; a stall times out. **Manual:** Start an install, cancel it, start again. Turn Wi-Fi off and start one. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `pnpm --filter @mini/shell typecheck`, `pnpm --filter @mini/shell test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef.rs`. **Risk:** Range resume needs the CDN to support it; fall back to a full download if not. **Back out:** Revert the four files.

### C25. Safe install and safe removal

**Work items:** `install-safety`, `uninstall-data-and-tabs` · **Closes:** `x3-6`, `x3-8`, `x3-9`, `x3-12`, `x3-4`, `x2-8`, `x2-16` · **CEF API:** None of CEF. · **Files (5):** `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/mod.rs`, `ui/shell/src/pages/settings/engine.tsx`, `ui/shell/src/pages/settings/engineLogic.ts`, `ui/shell/src/pages/tests/engines.test.ts`

Install: extract to a staging folder and swap it in atomically (`x3-6`); check free disk space before the download, whose size is an estimate of about 140 MB until measured (read the real size from the archive's `Content-Length` and show it) (`x3-8`); clean `.staging` after a failure (`x3-9`); do not hold the helper's `starting` lock for the whole install (`x3-12`). Removal: `remove_installed` today does `remove_dir_all(engines/cef)`, which also deletes the `cache` folder with the person's cookies, logins and site storage (`x3-4`, `x2-8`). The data already lives outside the engine folder (`engines/cef-data`, moved there by C13), so removal keeps it by default. The delete-data action asks first: "Sign-ins and site data for this way of browsing will be deleted." Open CEF tabs when CEF is removed or stops being the default (`x2-16`) are reopened on the built-in engine. Waits on C13 (the data layout) and C17. **Tests:** Rust inline: a failed extract leaves the old install; low disk is refused; removal keeps the data folder unless asked. `ui/shell/src/pages/tests/engines.test.ts` (the existing engine-settings test): the confirmation text. **Manual:** Remove the engine, say "keep data", reinstall: still signed in. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `pnpm --filter @mini/shell typecheck`, `pnpm --filter @mini/shell test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef.rs`. **Risk:** Deleting the data folder must not run while a helper uses it. **Back out:** Revert the five files.

### C26. Logs and crash recovery

**Work items:** `diagnostics-logging`, `helper-crash-liveness` · **Closes:** `robust-16`, `net-22`, `robust-1`, `robust-2`, `robust-21`, `perf-2` · **CEF API:** `cef_settings_t.log_severity` and `log_file` (the owner's edit set it to `LOGSEVERITY_FATAL`), `cef_request_handler_t::on_render_process_terminated`, `cef_load_handler_t::on_load_error`, a frame-liveness timer in the host, and `cef_browser_host_t::get_...` GPU status through `Browser.getVersion` and `SystemInfo.getInfo` over the C5 `cdp` op. · **Files (4):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`

A log file under Mini's logs folder with severity set by an environment variable (default fatal-only, as now). A renderer crash shows the existing load-error page with a reload button (`robust-1`); a GPU process crash restarts the browser's surface (`robust-2`); no frames for a set time while the tab is visible is treated as a hang (`robust-21`); the GPU status is reported in the engine info (`perf-2`). Network errors reach the person as the load-error text (`net-22`). The owner's load-error text "crashed" is kept. **Tests:** Rust inline: a missing-frame timeout fires for a visible tab and not for a hidden one. `pages.engines.test.ts`: crash shows the reload card. **Manual:** Kill a renderer process from Activity Monitor and see the reload page. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`. **Risk:** A hang detector that fires on a background tab wastes CPU. It runs only for visible tabs. **Back out:** Revert the four files.

### C27. Tab switch and startup latency

**Work items:** `latency-prewarm-timing` · **Waits on:** C3 (the `T1`, `T2` and `S1` numbers) and C23. · **Closes:** `perf-6`, `perf-13`, `perf-15` · **CEF API:** None new. `cef_browser_host_t::was_hidden` and `invalidate` as already used. · **Files (4):** `crates/mini-desktop/src/engine_warmup.rs`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.ts`, `crates/mini-host/src/engines/mod.rs`

Use the `T1`, `T2` and `S1` numbers recorded in `02a-baseline.md` by C3 as the "before", with the method in `02-PERFORMANCE.md`. Then: start the helper lazily on the first CEF tab (not at app start) unless the default engine is CEF, prewarm one blank browser when it is, and finish the owner's `beforeCefShow` and `measure(fresh)` work so a tab switch shows the last frame at once. Every change here needs a before and after number in the review. **Tests:** Rust inline for the prewarm decision. `pages.engines.test.ts` is not touched. **Manual:** Time tab switch and first navigation with and without the change. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `cargo clippy -p mini-desktop`, `cargo test -p mini-desktop --lib`, `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.ts`. **Risk:** Overlap: `pages.ts` carries the owner's `beforeCefShow` and `startVisible` edits. **Back out:** Revert the four files.

### C28. Frame delivery and resize

**Work items:** `frame-pipeline-resize-scale` · **Waits on:** C3. · **Closes:** `perf-3`, `perf-25`, `perf-5`, `page-22`, `x4-26` · **CEF API:** `cef_render_handler_t::get_screen_info` (scale factor), `cef_browser_host_t::notify_screen_info_changed`, `was_resized`, `cef_browser_host_t::set_windowless_frame_rate`, and `viewDidChangeBackingProperties` and `viewDidMoveToWindow` in `MiniCefView`. · **Files (5):** `crates/mini-desktop/src/cef_surface.rs`, `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `ui/shell/src/frame/sidebarSlide.ts`, `crates/mini-desktop/src/app.rs`

Resize and sidebar slide stay smooth (`perf-5`); moving a window between a retina and a plain monitor updates scale (`page-22`, `x4-26`); the Mach send that blocks the CEF UI thread for up to 5 ms (`perf-25`) moves off that thread; the frame rate follows the display (`perf-3`). The "120 Hz" in the label is not claimed until measured. **Gate:** `02a-baseline.md` (C3) records `F1` (delivered fps), `F2` (`mach_msg` stalls), `F3` (tearing and stale frames), `R1` (resizes and dropped frames during a slide) and `F4` (whether 120 Hz is reached) before this phase. The same five are re-run after it and both sets go in the review. The phase does not merge if `F3` shows more out-of-order or half-updated frames than the baseline. `sidebarSlide.ts` carries the slide marks that `R1` reads, and `app.rs` carries the bounds hand-off (`set_bounds_from_ipc`) that the slide drives, so both are in the file list. **Tests:** `cargo test -p mini-desktop --lib`: a backing-scale change sends one resize. `pnpm --filter @mini/shell test` and `pnpm test:browser` (the slide's browser test, `sidebarSlide.browser.mjs`) still pass. **Manual:** Drag the sidebar open and shut while a video plays; move the window across monitors. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `cargo clippy -p mini-desktop`, `cargo test -p mini-desktop --lib`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`. **Risk:** A dropped frame on resize shows as a white flash. **Back out:** Revert the five files and restore `HELPER_BUILD_REV`.

### C29. Background tabs: power and memory

**Work items:** `background-tab-power-memory` · **Waits on:** C3 (the `B1` and `B2` baselines) and C5. · **Closes:** `perf-8`, `robust-22`, `perf-10`, `perf-9`, `perf-12`, `perf-21` · **CEF API:** `cef_browser_host_t::was_hidden(true)`, `set_windowless_frame_rate(1)` for hidden tabs, per-tab memory figures through the C5 `cdp` op and the DevTools method `Performance.getMetrics`, and the owner's `on_memory_pressure` in `cef.rs`. · **Files (5):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/tabManager.ts`, `apps/browser/src/tabManager.test.ts`

Create background tabs hidden (`perf-8`; this is the `visible: false` change that `02-PERFORMANCE.md` ranks high, kept here rather than in the early cheap-wins phases because it touches `pages.ts` and changes first-frame timing, so it needs the `B1` and `B2` numbers first), keep exactly one discard decision (the owner's change already stops the host hibernating on a warning; finish `robust-22`), throttle timers and frames in hidden tabs (`perf-9`, `perf-21`), and make the discard order use per-tab memory (`perf-10`, `perf-12`). Real `eval` (C5) changes what `tabManager` sees, so the discard rules are rechecked. Phase 4 of the earlier plan covers `TabManager`; do not run both at once. Every claim needs a before and after number. **Tests:** `tabManager.test.ts`: the discard order. Rust inline: hidden tabs request the low frame rate. **Manual:** Open 20 tabs, leave them, and look at idle CPU and memory. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/tabManager.ts`, `apps/browser/src/tabManager.test.ts`. **Risk:** Overlap: `pages.ts`, `tabManager.ts`, `tabManager.test.ts`, `cef.rs` and the `.m` are all the owner's. **Back out:** Revert the five files.

### C30. Hide controls the engine cannot serve

**Work items:** `engine-capability-ui-gating` · **Waits on:** C6 (the flags). · **Closes:** `x1-15` · **CEF API:** None of CEF. Uses `automationOf` and `reportsUnsupported` from `engines/registry.ts` and the flags from C6. · **Files (5):** `apps/browser/src/engines/registry.ts`, `apps/browser/src/engines/registry.test.ts`, `apps/browser/src/agentActions.ts`, `apps/browser/src/ui/XraySection.tsx`, `apps/browser/src/automation.ts`

When the active tab's engine reports a feature as false, the Browser hides or disables the Labs and agent controls that need it (X-ray sections in `XraySection.tsx`, the agent actions in `agentActions.ts`, the automation helpers in `automation.ts`), with one line saying why ("Not available in this tab."; the Simple First rules allow one such line, not a banner per control), and does not offer them in search on that tab. Nothing new is added to a toolbar or menu, and no control is removed from the engines that support it. `docs/dev/SIMPLE_FIRST.md` requires that a moved or hidden feature stays reachable by search, route and shortcut, so this phase tests that. **Tests:** `registry.test.ts`: the gating follows the flags; and a reachability test that, for every control the phase can hide, a built-in tab still finds it by search, by its route and by its shortcut, while a CEF tab that reports the flag as false hides it from all three and shows the one line. **Manual:** On a CEF tab check that each hidden control is also hidden from search and that it returns on a built-in tab. **Checks (not run):** the set for these file types in the standard checks block, that is `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** None of the owner's eight files are edited. It does edit `apps/browser/src/agentActions.ts`, which has other uncommitted edits in `git status` (not in the owner's eight); check with its author first. **Risk:** A hidden control must stay reachable by search and shortcut on engines that support it. **Back out:** Revert the five files.

### C31. Find in page with a real count

**Work items:** `find-in-page` · **Closes:** `page-2`, `x4-2`, `x1-16`, `nav-23` · **CEF API:** `cef_browser_host_t::find(identifier, text, forward, match_case, find_next)`, `stop_finding(clear_selection)`, `cef_find_handler_t::on_find_result` (count, active ordinal, final update). Check the signature against the 156 headers; the helper uses `find` at `cef_helper_mac.m` line ~1123 today. · **Files (3):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/mod.rs`

`find` returns the real `{found, count, index}` by waiting for the final `on_find_result` through the request channel, so `wv.find` and the find bar need no app change. `find` with empty text calls `stop_finding`. `nav-23` (docCache and watch reported as success) is closed here after confirming C6 made both honest. `features.page.find` becomes true. **Tests:** Rust inline: the final-update rule; a new find cancels the old one. **Manual:** Find a word that appears 12 times; step through; clear. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`. **Risk:** Results arrive in several updates; only the final one resolves. **Back out:** Revert the three files.

### C32. Where a new window opens

**Work items:** `new-window-disposition` · **Closes:** `nav-3`, `nav-5`, `x4-10` · **CEF API:** `cef_life_span_handler_t::on_before_popup` (`target_disposition`, `user_gesture`, both unused today), `cef_request_handler_t::on_open_urlfrom_tab`, and the `CEF_WOD_*` values. · **Files (4):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`

The `newWindow` event carries the disposition and whether a gesture caused it, so command-click and middle-click open a background tab, shift-click a new window, and `target=_blank` a foreground tab; a pop-up with no gesture goes to the existing `askPopup` card. The app already opens tabs for `newWindow`; it gains the background and window cases. **Tests:** `pages.engines.test.ts`: each disposition opens the right tab kind. **Manual:** Command-click, middle-click, shift-click, `target=_blank`, `window.open` from a script with and without a click. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`. **Risk:** Overlap: `pages.ts` and `pages.engines.test.ts` carry the owner's edits. **Back out:** Revert the four files.

### C33. Pop-ups that keep their opener (sign-in flows)

**Work items:** `popup-adoption-opener` · **Closes:** `nav-4`, `page-26`, `net-26`, `robust-23` · **CEF API:** `cef_life_span_handler_t::on_before_popup` returning 0 with a windowless `cef_window_info_t`, `on_after_created` for the child, and `cef_browser_host_t::get_opener_identifier`. · **Files (5):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/mod.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`

Today every pop-up becomes a new tab with no `window.opener`, which breaks OAuth and single sign-on that use `postMessage` back to the opener. Let CEF create the child browser as a windowless browser, adopt it as a tab (event `popupAdopted`), and close it when the page calls `window.close()`. Pop-ups that do not need an opener keep the C32 path. Depends on C32. **Tests:** Rust inline: a child browser is registered under the opener. `pages.engines.test.ts`: the adopted tab appears next to its opener and closes with it. **Manual:** Sign in with a Google or GitHub pop-up on a test site that returns by `postMessage`. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`. **Risk:** High. The child must get a request context equal to the opener's (C13). **Back out:** Revert the five files.

### C34. Cursor, favicon and link preview events

**Work items:** `display-handler-events` (part 1 of 3) · **Closes:** `page-12`, `x4-16`, `nav-12`, `page-30`, `x1-8`, `x4-11` · **CEF API:** `cef_display_handler_t::on_cursor_change`, `on_favicon_urlchange`, `on_console_message`, `on_status_message` (link under the pointer). · **Files (5):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/icons.ts`, `apps/browser/src/pages.engines.test.ts`

Send `cursor` as a CSS cursor name (the app already reads `cursor` events with `setCursor`), `favicon` with the URL (so the app fetches it, instead of reading it by script at `icons.ts:69`), `console` lines for the agent, and `peekLink` and `peekDismiss` from the status message. `page-11` (tooltips) is C60 and `perf-26` is C40. **Tests:** `pages.engines.test.ts`: each event updates the tab; a favicon URL replaces the script read. **Manual:** Hover a link, a text field and a resizing edge; open a page with a favicon. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`. **Risk:** A favicon event per navigation is cheap; do not fetch twice. **Back out:** Revert the five files.

### C35. Fullscreen video: the host side

**Work items:** `fullscreen` (part 1 of 2) · **Moves forward but does not close:** `media-12`, `page-18`, `x4-28` · **CEF API:** `cef_display_handler_t::on_fullscreen_mode_change`. · **Files (3):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `crates/mini-desktop/src/cef_surface.rs`

A page's fullscreen request is reported and the page view can fill the window. The helper sends `fullscreen {on}` only when the `create` op carried `fullscreen: true`, so until the app side (C36) lands the host behaves as before; this is the shippable rule from the standard checks. `MiniCefView` resizes to the window content when told to, and restores on the next event. `features.page.fullscreen` and the `fullscreen` event are part of the C1 `CHANGE_REQUESTS` row. **Tests:** `cargo test -p mini-desktop --lib`: the view fills the window and restores. Rust inline: the event is not sent without the create flag. **Manual:** Play a video and enter fullscreen with the flag forced on in a debug build; press Esc. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `cargo clippy -p mini-desktop`, `cargo test -p mini-desktop --lib`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`. **Risk:** The view must restore its size if the tab closes while fullscreen. **Back out:** Revert the three files and restore `HELPER_BUILD_REV`.

### C36. Fullscreen video: the Browser side

**Work items:** `fullscreen` (part 2 of 2) · **Waits on:** C35. · **Closes:** `media-12`, `page-18` · **Reports as unsupported:** `x4-28` (its picture-in-picture half; fullscreen is built here and in C35) · **CEF API:** None. · **Files (3):** `apps/browser/src/pages.ts`, `apps/browser/src/ui/Main.tsx`, `apps/browser/src/pages.engines.test.ts`

`create` for a CEF tab now sends `fullscreen: true` when `features.page.fullscreen` is on. `pages.ts` turns the `fullscreen` event into a page state, and `Main.tsx` hides the chrome, the sidebar and the island (the floating toolbar) while it is set, and Esc leaves it. Picture-in-picture is reported as unsupported by C59 (D8). **Tests:** `pages.engines.test.ts`: the event toggles the chrome and Esc clears it; switching tabs while in fullscreen leaves it. **Manual:** Play a video and enter fullscreen; press Esc; switch tabs while in fullscreen. **Checks (not run):** the set for these file types in the standard checks block, that is `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `apps/browser/src/pages.ts` and `apps/browser/src/pages.engines.test.ts`; also touches `apps/browser/src/ui/Main.tsx`, which has other uncommitted edits in `git status` (not in the owner's eight). **Risk:** The sidebar and island overlays must hide too. **Back out:** Revert the three files.

### C37. Sound indicator and mute

**Work items:** `audio-state-events` · **Waits on:** C1 and C3 (the idle-wakeup baseline, `M1`, to compare against). · **Closes:** `media-8`, `media-9`, `x4-15` · **CEF API:** `cef_client_t::get_audio_handler`, `cef_audio_handler_t::get_audio_parameters`, `on_audio_stream_started` and `on_audio_stream_stopped`, and `cef_browser_host_t::set_audio_muted` with a real ack through the request channel. · **Files (4):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/mod.rs`, `apps/browser/src/pages.engines.test.ts`

Send `audible` from the audio handler instead of polling by script, and confirm `setMuted` with an ack so `muteState` is true (today `setMuted` is confirmed with no ack). The tab strip's existing sound glyph needs no change. **First check, before anything else is written:** `get_audio_parameters` decides whether the stream is captured at all. Returning 0 cancels the capture, so the started and stopped events never fire. Returning 1 proceeds with capture, and the header does not say whether the audio then still plays through the system output; with some CEF versions the host application must render a captured stream itself. Install a handler that returns 1 and check by ear that sound still plays and that both events arrive. If it does not, the fallback is not a handler: read the DevTools `Media` domain through the C5 `cdp` op, or the Chromium audible state, and drop the hidden-tab skip of C4 only once one of them works. **Tests:** `pages.engines.test.ts`: `audible` and `muteState` update the tab. Rust inline: a failed mute is reported. **Manual:** Play audio in two tabs; mute one. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.engines.test.ts`. **Risk:** Medium, not low. A handler that silences tabs is worse than the poll it replaces, and the header does not settle it, so the first check above gates the phase. Do not remove the C4 skip of the hidden-tab audio poll until the check passes. **Back out:** Revert the four files.

### C38. Keyboard shortcuts and focus between page and chrome: the host side

**Work items:** `keyboard-focus-routing` (part 1 of 2) · **Moves forward but does not close:** `page-19`, `x4-19`, `x4-20`, `page-13`, `page-20`, `x4-24` · **CEF API:** `cef_client_t::get_focus_handler` (`on_take_focus`, `on_set_focus`), `cef_keyboard_handler_t::on_pre_key_event` and `on_key_event`, `performKeyEquivalent:` and `flagsChanged:` in `MiniCefView`, `cef_browser_host_t::set_focus`. · **Files (3):** `crates/mini-desktop/src/cef_surface.rs`, `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`

Route keys and focus on the host: shell shortcuts (new tab, find, address bar) are offered to the app first while a CEF page has focus and the page still gets its own keys; Tab leaves the page for the chrome and back; modifier-only keys reach the page; copy, cut and paste follow the focused frame (`page-13`). Today `MiniCefView` handles first-responder methods only. The host sends the new `focus` event and the key hand-off only when `create` carried `shellKeys: true` (listed in the C1 `CHANGE_REQUESTS` row), so until C39 lands nothing changes. **Tests:** `cargo test -p mini-desktop --lib` for the key routing decisions; Rust inline: nothing is sent without the flag. **Manual:** With the flag forced on, press the shell shortcuts and Tab with focus in a page and in the address bar. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `cargo clippy -p mini-desktop`, `cargo test -p mini-desktop --lib`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`. **Risk:** A shortcut swallowed twice or not at all; test the full shortcut list by hand. **Back out:** Revert the three files and restore `HELPER_BUILD_REV`.

### C39. Keyboard shortcuts and focus between page and chrome: the Browser side

**Work items:** `keyboard-focus-routing` (part 2 of 2) · **Waits on:** C38. · **Closes:** `page-19`, `x4-19`, `x4-20`, `page-13`, `page-20`, `x4-24` · **CEF API:** None. · **Files (3):** `apps/browser/src/pages.ts`, `apps/browser/src/ui/Main.tsx`, `apps/browser/src/pages.engines.test.ts`

`create` for a CEF tab sends `shellKeys: true`. `pages.ts` handles the `focus` event and the key hand-off, and `Main.tsx` moves focus between the chrome and the page on Tab. **Tests:** `pages.engines.test.ts`: focus events move focus and a shortcut offered by the host runs once. **Manual:** Press the shell shortcuts and Tab with focus in a page and in the address bar. **Checks (not run):** the set for these file types in the standard checks block, that is `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `apps/browser/src/pages.ts` and `apps/browser/src/pages.engines.test.ts`; also touches `apps/browser/src/ui/Main.tsx`, which has other uncommitted edits in `git status` (not in the owner's eight). **Risk:** A shortcut swallowed twice or not at all; test the full shortcut list by hand. **Back out:** Revert the three files.

### C40. Text input: IME, dead keys, emoji

**Work items:** `native-input-ime`, `display-handler-events` (part 2 of 3 for display-handler-events) · **Closes:** `page-15`, `x4-22`, `robust-17`, `perf-26` · **CEF API:** `NSTextInputClient` on `MiniCefView`, `cef_browser_host_t::ime_set_composition`, `ime_commit_text`, `ime_finish_composing_text`, `cef_render_handler_t::on_ime_composition_range_changed`, `get_screen_point` (from C20). · **Files (3):** `crates/mini-desktop/src/cef_surface.rs`, `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`

Compose Japanese, Chinese and Korean text, use dead keys and the emoji picker in a CEF page, and keep first-responder state right when the window gains focus (`robust-17`). With C20 (pop-ups) and C34 (cursor), this closes `perf-26`. **Tests:** `cargo test -p mini-desktop --lib`: composition ranges map to the right rectangle. **Manual:** Type with the Japanese input method, press and hold `e` for accents, open the emoji picker with control-command-space. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `cargo clippy -p mini-desktop`, `cargo test -p mini-desktop --lib`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`. **Risk:** IME is easy to get subtly wrong; test two input methods. **Back out:** Revert the three files.

### C41. Screenshots and thumbnails

**Work items:** `capture-surface-snapshot` (part 1 of 2) · **Closes:** `perf-18`, `x1-3`, `x1-4`, `x1-5`, `x4-27` · **CEF API:** The DevTools method `Page.captureScreenshot` over the C5 `cdp` op (with `clip` for a region and `format: "jpeg"` for thumbnails). · **Files (3):** `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/mod.rs`, `apps/browser/src/pages.engines.test.ts`

`wv.capture` and `capturePageRect` work on CEF: the agent screenshot (`agentActions.ts`), region lasso and design pick, thumbnails and hover previews (`pages.ts`). Thumbnails use a small scaled JPEG. Measure the cost per capture before and after (`perf-18`). **Tests:** Rust inline: clip and scale mapping. `pages.engines.test.ts`: `capture` resolves an image. **Manual:** Take an agent screenshot, a lasso region and hover a tab for the preview. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.engines.test.ts`. **Risk:** Capture of a hidden tab needs the tab shown or a snapshot of the last frame; hidden tabs report `conflict`. **Back out:** Revert the three files.

### C42. Links to other apps and special URLs

**Work items:** `url-scheme-policy` · **Closes:** `nav-18`, `nav-19` · **CEF API:** `cef_request_handler_t::on_before_browse` and `cef_resource_request_handler_t::on_protocol_execution`. · **Files (5):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/ui/Prompts.tsx`, `apps/browser/src/pages.engines.test.ts`

`mailto:`, `tel:` and other app links ask "Open in Mail?" with the existing prompt card instead of doing nothing; `about:blank`, `view-source:`, `data:`, `blob:` and `file:` follow one written policy in the helper's navigate check. **Tests:** `pages.engines.test.ts`: the event shows one card; "Open" hands the URL to the system. **Manual:** Click a `mailto:` link and a `tel:` link. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`. **Risk:** An app-link prompt must not be a way to open arbitrary local files; `file:` stays blocked from web pages. **Back out:** Revert the five files.

### C43. Move a CEF tab between windows

**Work items:** `tab-adoption-multiwindow` · **Closes:** `x1-7`, `robust-18` · **CEF API:** None new in CEF. `MiniCefView` reparenting in `cef_surface.rs`. · **Files (5):** `crates/mini-host/src/engines/mod.rs`, `crates/mini-host/src/engines/cef.rs`, `crates/mini-desktop/src/cef_surface.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`

The `adopt` op (an error since C6) really moves the browser's view to another Mini window, so fenced adoption, `handoffClaim` and `kinReopen` work for CEF tabs. Check what the helper needs to know about the new window (screen info). **Tests:** `cargo test -p mini-desktop --lib`: reparenting keeps the surface. `pages.engines.test.ts`: the adoption path. **Manual:** Drag a CEF tab to a new window. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `cargo clippy -p mini-desktop`, `cargo test -p mini-desktop --lib`, `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`. **Risk:** The view must never show in two windows. **Back out:** Revert the five files.

### C44. Passwords and autofill

**Work items:** `fill-credentials` · **Closes:** `page-17` · **Reports as unsupported:** `net-17` (the passkey and WebAuthn half; saved passwords are built here) · **CEF API:** None of CEF. Uses the C5 eval channel. · **Files (4):** `apps/browser/src/loginOffer.ts`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`, `apps/browser/src/engines/model.ts`

Check first whether the Browser's own saved-password and autofill path (`loginOffer.ts`) already works once `eval` returns values; if so this phase only adds tests. Passkeys and WebAuthn are reported as unsupported (section 6). **Tests:** `pages.engines.test.ts`: a login form on a CEF tab is found and filled. **Manual:** Save a password on a test site and fill it. **Checks (not run):** the set for these file types in the standard checks block, that is `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`. **Risk:** Filling by script runs in the page's world; keep the existing origin checks. **Back out:** Revert the four files.

### C45. Blocking, Do Not Track

**Work items:** `request-handlers-blocking` · **Closes:** `net-11`, `net-15` · **Conditional on D10:** `net-12` (Safe Browsing is reported as unavailable unless D10 chooses to build something) · **CEF API:** `cef_request_handler_t::get_resource_request_handler`, `cef_resource_request_handler_t::on_before_resource_load` (block and header add), and the `Sec-GPC: 1` and `DNT: 1` headers. · **Files (5):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/mod.rs`, `apps/browser/src/xrayCuts.ts`, `apps/browser/src/pages.engines.test.ts`

`setBlocked` is real, so the X-ray Cut and the content blocker work (`net-11`); Do Not Track and Global Privacy Control are sent when the setting is on (`net-15`); Safe Browsing is reported as unavailable (`net-12`, D10). The `xrayCuts.ts` unsupported path stays for engines that do not. **Tests:** Rust inline: a blocked URL pattern is cancelled and counted. `pages.engines.test.ts`. **Manual:** Block a tracker with X-ray Cut and see the count. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.engines.test.ts`. **Risk:** A resource handler on every request costs CPU; measure. **Back out:** Revert the five files.

### C46. Spellcheck, secure DNS, proxy, dark mode, user agent

**Work items:** `cef-settings-preferences` · **Closes:** `net-20`, `page-16`, `page-23`, `net-6`, `net-14` · **CEF API:** `cef_request_context_t::set_preference` (`spellcheck.dictionaries`, `dns_over_https.mode`, `proxy`), `cef_settings_t.user_agent_product`, the DevTools method `Emulation.setEmulatedMedia` for `prefers-color-scheme`, and a minimal `cef_app_t` for `on_before_command_line_processing`. Depends on C13. · **Files (3):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/mod.rs`

Spellcheck follows the system language; secure DNS is `automatic`; proxy follows the system proxy; the page's colour scheme follows Mini's; the user agent and client hints are set so Google sign-in does not reject the browser (`net-14`). No setting row is added; if the owner wants controls they go under "Advanced". **Tests:** Rust inline: the preference map. **Manual:** Sign in to a Google account; turn Mini to dark and open a page that follows `prefers-color-scheme`. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`. **Risk:** A `cef_app_t` changes startup for every process; test all process types. **Back out:** Revert the three files.

### C47. Drag and drop

**Work items:** `drag-and-drop` · **Closes:** `page-14`, `nav-20` · **CEF API:** `cef_client_t::get_drag_handler`, `cef_render_handler_t::start_dragging` and `update_drag_cursor`, `cef_browser_host_t::drag_target_drag_enter`, `drag_target_drag_over`, `drag_target_drop`, `drag_source_ended_at`, and `NSDraggingDestination` in `MiniCefView`. · **Files (5):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `crates/mini-desktop/src/cef_surface.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`

Drag files and text into a page, and out of it, and drag a link to the tab strip to make a tab. **Tests:** `cargo test -p mini-desktop --lib` for the drag data conversion. **Manual:** Drag a file into a drop zone, text out of a page, a link to the tab strip. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `cargo clippy -p mini-desktop`, `cargo test -p mini-desktop --lib`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`. **Risk:** Drag data is untrusted; cap its size. **Back out:** Revert the five files.

### C48. Widevine

**Work items:** `widevine-drm` · **Conditional on D2:** `media-15` (closed only if D2 says yes and the spike below succeeds; otherwise reported as unsupported) · **CEF API:** none known. There is no `cef_register_widevine_cdm` in CEF 156.0.34 (the word `widevine` appears nowhere in the installed `include/` tree). A CDM has to be loaded another way, such as a `WidevineCdm` folder with its manifest placed where Chromium looks for it, and whether the Alloy runtime in this build honours that is unverified. · **Files (4):** `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/cef_helper_mac.m`, `scripts/package-macos.sh`, `packaging/macos/Mini.entitlements`

Only if D2 says yes: start with a spike that finds out whether this Alloy build can load a CDM at all, and how, before any code is written. If it can, bundle the CDM and load it so DRM sites play. If it cannot, the answer is the C59 routing and `media-15` is reported as unsupported. If D2 says no, this phase is dropped and `media-15` moves to section 6 with the C59 routing. Waits on D2, D3 and D5. **Tests:** Rust inline: the CDM step is skipped when the CDM is absent. **Manual:** Open a DRM test page. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, `bash -n scripts/package-macos.sh`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/cef_helper_mac.m`, `scripts/package-macos.sh`. **Risk:** Licensing; signed bundle layout; and the mechanism itself is unproven until the spike. **Back out:** Revert the four files.

### C49. History, scroll and form state across discard and reopen

**Work items:** `tab-history-page-state` · **Closes:** `nav-6`, `nav-7`, `nav-8`, `nav-10`, `x2-14` · **CEF API:** The DevTools methods `Page.getNavigationHistory` and `Page.navigateToHistoryEntry` over the C5 `cdp` op, plus the eval channel for scroll and form values. · **Files (5):** `apps/browser/src/pages.ts`, `apps/browser/src/tabManager.ts`, `apps/browser/src/tabManager.test.ts`, `apps/browser/src/pages.engines.test.ts`, `crates/mini-host/src/engines/mod.rs`

Duplicate, session restore, closed-tab reopen and discard restore keep the back list, scroll position and form state on CEF, including across engines (`reopenTab`). Depends on C5 and C29. **Tests:** `tabManager.test.ts` and `pages.engines.test.ts`. **Manual:** Discard a tab with a long page and a half-filled form, then return to it. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `apps/browser/src/pages.ts`, `apps/browser/src/tabManager.ts`, `apps/browser/src/tabManager.test.ts`, `apps/browser/src/pages.engines.test.ts`. **Risk:** Overlap: four of the five files carry the owner's edits. **Back out:** Revert the five files.

### C50. Agent automation by element reference

**Work items:** `agent-ref-automation` · **Closes:** `x1-1` · **CEF API:** The DevTools methods `Accessibility.getFullAXTree`, `DOM.resolveNode`, `Input.dispatchMouseEvent` and `Input.dispatchKeyEvent` over the C5 `cdp` op. · **Files (5):** `crates/mini-host/src/engines/mod.rs`, `apps/browser/src/automation.ts`, `apps/browser/src/agentActions.ts`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/automation.test.ts`

The agent's snapshot, click, fill, press, select, hover, scroll and wait-for work by reference on CEF. Depends on C5, C30 and C41. **Tests:** `automation.test.ts`: a snapshot yields stable references and a click lands. **Manual:** Run an agent task that fills a form on a CEF tab. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef.rs`. **Risk:** Reference stability across page changes. **Back out:** Revert the five files.

### C51. VoiceOver

**Work items:** `accessibility-voiceover` · **Closes:** `page-21` · **CEF API:** `cef_browser_host_t::set_accessibility_state(STATE_ENABLED)`, `cef_accessibility_handler_t::on_accessibility_tree_change`, and `NSAccessibility` on `MiniCefView`. · **Files (3):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `crates/mini-desktop/src/cef_surface.rs`

VoiceOver reads a CEF page. This is a large piece of work and may need its own design note before it starts. **Tests:** `cargo test -p mini-desktop --lib` for the tree mapping. **Manual:** Turn on VoiceOver and move through a page. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `cargo clippy -p mini-desktop`, `cargo test -p mini-desktop --lib`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`. **Risk:** Cost of the accessibility tree when it is on; enable it only when VoiceOver is running. **Back out:** Revert the three files.

### C52. Shell overlays over a CEF page

**Work items:** `capture-surface-snapshot` (part 2 of 2) · **Closes:** `robust-20`, `x1-6` · **CEF API:** None new in CEF. The last IOSurface frame as the snapshot for `Effect::Snapshot` in `native/overlays.rs`. · **Files (3):** `crates/mini-desktop/src/cef_surface.rs`, `crates/mini-desktop/src/native/overlays.rs`, `crates/mini-host/src/engines/cef.rs`

`Mode::Snapshot` works for `cef_` ids by showing the last frame while a shell overlay animates, then restoring the live view. Waits on the overlay design in Phase 5 of the earlier plan (D9). **Tests:** `cargo test -p mini-desktop --lib`. **Manual:** Open a menu over a playing video. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `cargo clippy -p mini-desktop`, `cargo test -p mini-desktop --lib`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef.rs`. **Risk:** A stale frame is visible if restore is late. **Back out:** Revert the three files.

### C53. Connection security state

**Work items:** `security-state-cert` (part 1 of 2) · **Closes:** `nav-14`, `x4-8` · **CEF API:** `cef_browser_host_t::get_visible_navigation_entry` and `cef_navigation_entry_t::get_sslstatus` (both checked against `cef_browser_capi.h` and `cef_navigation_entry_capi.h` in the installed 156 headers), `cef_request_handler_t::on_certificate_error`, and `on_render_process_terminated` mapped to a load error. · **Files (4):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`

Send the real security state on each navigation and redirect, so the address bar follows the final URL (`nav-14`), and report a crash as a load error with the right code (`x4-8`). The helper's `on_certificate_error` denies and sends `certError`. C54 shows it. **Tests:** `pages.engines.test.ts`: the state follows a redirect. **Manual:** Open a page that redirects from http to https. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`. **Risk:** Denying certificate errors with no card yet shows a blank error page; the load-error page covers it. **Back out:** Revert the four files.

### C54. Lock and certificate warning

**Work items:** `security-state-cert` (part 2 of 2) · **Closes:** `net-3` · **CEF API:** None of CEF. Uses the C53 events. · **Files (4):** `apps/browser/src/ui/Prompts.tsx`, `apps/browser/src/ui/Omnibox.tsx`, `apps/browser/src/ui/Omnibox.test.tsx`, `apps/browser/src/ui/Prompts.test.ts`

The omnibox lock shows the real state, and a certificate error shows one prompt card, "This site's certificate is not trusted", with "Go back" as the main button and "Continue anyway" behind "Advanced". The certificate details are one view from the lock. **Tests:** `Omnibox.test.tsx` and `Prompts.test.ts`. **Manual:** Open an expired-certificate test site. **Checks (not run):** the set for these file types in the standard checks block, that is `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** None of the owner's eight files are edited. **Risk:** "Continue anyway" must be per site and per session. **Back out:** Revert the four files.

### C55. Print and PDF

**Work items:** `print-pdf` · **Closes:** `page-5`, `page-6` · **CEF API:** `cef_browser_host_t::print_to_pdf` (with a callback), `print`, `cef_client_t::get_print_handler`. Depends on C10. · **Files (5):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/mod.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`

Print to PDF saves through the Downloads flow; the system print dialog opens through `get_print_handler`. PDFs open through the download flow or the "Reopen with standard browsing" route, because Alloy OSR has no PDF viewer extension (section 6). **Tests:** `pages.engines.test.ts`: print creates one download. **Manual:** Print a page to PDF; open a PDF link. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`. **Risk:** The print dialog needs a window; check it appears over the right window. **Back out:** Revert the five files.

### C56. Web notifications

**Work items:** `web-notifications-bridge`, `permission-handler` (part 2 of 3 for permission-handler) · **Closes:** `media-4`, `net-18` · **CEF API:** The DevTools methods `Page.addScriptToEvaluateOnNewDocument` and `Runtime.addBinding` over the C5 `cdp` op, with `Runtime.bindingCalled` events. This needs no `cef_app_t` or render-process handler. · **Files (5):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/mod.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`

`new Notification()` reaches the operating system notification centre through the host, after the C9 permission card. The notifications kind in the C9 table becomes live. `net-18` closes with the notification permission and push delivery on a service worker (check whether registration already works). **Tests:** Rust inline: the binding payload is size-capped. `pages.engines.test.ts`. **Manual:** Allow notifications on a test page and trigger one. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`. **Risk:** The injected script runs in the page world; keep it minimal. **Back out:** Revert the five files.

### C57. Autoplay and media keys

**Work items:** `playback-policy-keys` · **Closes:** `media-10`, `media-13` · **CEF API:** The `--autoplay-policy` switch (needs the minimal `cef_app_t` from C46) and the `HardwareMediaKeyHandling` feature. · **Files (3):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/mod.rs`

Autoplay follows the document-user-activation policy; media keys go to the page that is playing. Check first what the current build does; Now Playing metadata may end as reported-unsupported. **Tests:** Rust inline for the switch list. **Manual:** Play audio and press the media keys. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`. **Risk:** Switches change every process. **Back out:** Revert the three files.

### C58. Pinch, swipe and middle button

**Work items:** `gestures-scroll-input` · **Closes:** `page-4`, `page-24`, `page-25`, `x4-21` · **CEF API:** `magnifyWithEvent:`, `swipeWithEvent:`, `otherMouseDown:`, `cef_browser_host_t::set_zoom_level` and `send_mouse_click_event` with `MBT_MIDDLE`. · **Files (3):** `crates/mini-desktop/src/cef_surface.rs`, `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`

Trackpad pinch zooms the page, swipe goes back and forward, the middle button works, and scroll momentum matches the system. **Tests:** `cargo test -p mini-desktop --lib`. **Manual:** Pinch, swipe and middle-click a link. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `cargo clippy -p mini-desktop`, `cargo test -p mini-desktop --lib`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`. **Risk:** Swipe must not fight the page's own horizontal scroll. **Back out:** Revert the three files.

### C59. Media features CEF cannot serve

**Work items:** `unsupported-media-fallbacks` · **Reports as unsupported:** `media-6`, `media-11`, `media-19` (nothing is built; the controls are hidden and the tab says so) · **CEF API:** `on_show_permission_prompt` returning deny for device choosers (MIDI, USB, Bluetooth, serial, HID) and the `features.media` flags. · **Files (5):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `crates/mini-host/src/engines/mod.rs`, `apps/browser/src/engines/model.ts`, `apps/browser/src/ui/EngineLens.tsx`

Report picture-in-picture, casting and device choosers as unsupported, hide their controls on CEF, and show one line on the tab's lens ("This page needs something this tab cannot do.") with the action "Reopen with standard browsing". Depends on C30 (hidden controls), C35 and C36 (fullscreen, the half of `x4-28` that is built) and on the D8 answer for picture-in-picture. **Tests:** Rust inline for the flags. **Manual:** Open a page that offers casting. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`. **Risk:** Low. **Back out:** Revert the five files.

### C60. Tooltips

**Work items:** `display-handler-events` (part 3 of 3) · **Closes:** `page-11` · **CEF API:** `cef_display_handler_t::on_tooltip`. · **Files (5):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/ui/Main.tsx`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`

The page's `title` tooltips show at the pointer. **Tests:** `pages.engines.test.ts`. **Manual:** Hover an element with a `title`. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `apps/browser/src/pages.ts`, `apps/browser/src/pages.engines.test.ts`; also touches `apps/browser/src/ui/Main.tsx`, which has other uncommitted edits in `git status` (not in the owner's eight). **Risk:** Low. **Back out:** Revert the five files.

### C61. Screen sharing and location

**Work items:** `macos-capture-privacy`, `permission-handler` (part 2 of 2 for macos-capture-privacy; part 3 of 3 for permission-handler) · **Closes:** `media-2`, `media-3`, `page-28` · **CEF API:** `on_request_media_access_permission` for desktop capture, `on_show_permission_prompt` for geolocation, `NSLocationUsageDescription`, and the `com.apple.security.personal-information.location` entitlement. · **Files (5):** `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`, `packaging/macos/Mini.entitlements`, `packaging/macos/Info.plist.in`, `apps/browser/src/ui/Prompts.tsx`

A screen-share picker (a card listing screens and windows) and geolocation prompts. With C9 (clipboard), C18 (camera and microphone) and C56 (notifications), all five kinds of `page-28` are live. Waits on D4. **Tests:** Rust inline for the table of live kinds. **Manual:** Share a screen in a call page; ask for location. **Checks (not run):** the set for these file types in the standard checks block, that is `cargo fmt -p mini-host -- --check`, `cargo clippy -p mini-host --all-targets`, `cargo test -p mini-host`, `/usr/bin/clang -fsyntax-only -fobjc-arc -I "<installed CEF dir>" crates/mini-host/src/engines/cef_helper_mac.m`, `pnpm --filter @mini-app/browser typecheck`, `pnpm --filter @mini-app/browser test`, then `pnpm lint`, `pnpm check:case` and `tools/gate.sh --fast`. **Overlap:** Edits the owner's uncommitted `crates/mini-host/src/engines/cef_helper_mac.m`, `crates/mini-host/src/engines/cef.rs`. **Risk:** Screen capture needs the macOS Screen Recording permission; the denial path needs a clear message. **Back out:** Revert the five files.

### Work item to phase

| Work item | Phases |
| --- | --- |
| `perf-baseline-instruments` | C3 |
| `prompt-callback-plumbing` | C1, C8, C12 |
| `eval-result-channel` | C4, C5 |
| `honest-unsupported-ops` | C6 |
| `engine-capability-ui-gating` | C30 |
| `dialogs-filechooser-auth` | C8, C11, C12 |
| `permission-handler` | C9, C56, C61 |
| `macos-capture-privacy` | C18, C61 |
| `web-notifications-bridge` | C56 |
| `download-handler` | C10 |
| `context-menu` | C21, C22 |
| `find-in-page` | C31 |
| `new-window-disposition` | C32 |
| `popup-adoption-opener` | C33 |
| `popup-widgets-osr` | C20 |
| `display-handler-events` | C34, C40, C60 |
| `security-state-cert` | C53, C54 |
| `request-handlers-blocking` | C45 |
| `url-scheme-policy` | C42 |
| `native-input-ime` | C40 |
| `gestures-scroll-input` | C58 |
| `keyboard-focus-routing` | C38, C39 |
| `drag-and-drop` | C47 |
| `accessibility-voiceover` | C51 |
| `tab-adoption-multiwindow` | C43 |
| `fullscreen` | C35, C36 |
| `unsupported-media-fallbacks` | C59 |
| `proprietary-codecs` | C19 |
| `widevine-drm` | C48 |
| `playback-policy-keys` | C57 |
| `audio-state-events` | C37 |
| `print-pdf` | C55 |
| `capture-surface-snapshot` | C41, C52 |
| `request-context-per-store` | C13 |
| `cef-settings-preferences` | C46 |
| `cookie-manager-ops` | C14 |
| `fill-credentials` | C44 |
| `cef-sandbox` | C16 |
| `helper-prebuilt-signed` | C15 |
| `archive-verify-pin` | C17 |
| `install-progress-cancel` | C24 |
| `install-safety` | C25 |
| `uninstall-data-and-tabs` | C25 |
| `helper-listener-handshake` | C2 |
| `helper-shutdown-ordering` | C2 |
| `helper-crash-liveness` | C26 |
| `frame-pipeline-resize-scale` | C28 |
| `background-tab-power-memory` | C29 |
| `tab-history-page-state` | C49 |
| `latency-prewarm-timing` | C27 |
| `cef-create-preconditions` | C23 |
| `engine-switch-signin-warning` | C6, C7 |
| `host-test-coverage` | C2 |
| `diagnostics-logging` | C26 |
| `agent-ref-automation` | C50 |
| not planned (section 6) | `net-16`, `perf-17` |


## 4. What a person sees

The rule from `docs/dev/SIMPLE_FIRST.md`: one calm screen, one clear next step, plain words. Budgets: toolbar about 6 controls plus the primary action, menu about 10 rows, nav about 10, tabs about 5, settings card about 6 rows, one banner at a time with "N more". Extras go behind "More" or "Advanced". No codenames or ids as labels. `docs/dev/SIMPLE_FIRST.md` also retires "Engine (browser)" in favour of "How Mini browses", so the new copy below says "how Mini browses" and "standard browsing" and never "engine". No rule in `docs/dev/SIMPLE_FIRST.md` or `docs/dev/CONVENTIONS.md` names CEF, Chromium, Alloy or OSR today. Keeping those words out of labels is a ruling for the Simple First owner (D7); until it is made, the copy below avoids them. Every moved feature stays reachable by search, route and shortcut. Almost all work in this plan is invisible: pages start to do what pages do. New UI is listed here and nothing else is added.

`docs/design/default-surface.md` lists the labs that are on by default (nine today, with a limit of ten) and says a lab only goes on by default when it waits on nothing from the host. No phase here turns a lab on by default, so no phase edits that page. If one is ever changed, that change edits `docs/design/default-surface.md` and `ui/shell/src/state/defaultSurface.ui.test.ts` in the same commit.

| Phase | New piece | Where it appears | Budget check |
|---|---|---|---|
| C7 | A note in the confirmation for changing how Mini browses. It lists what the host reports (today "Sign-ins are not carried over yet.") and always says "Tabs that are already open keep browsing the way they do now." Buttons "Change how Mini browses" and "Keep as it is". | The existing card in Settings. | No new row. Replaces the current direct change. |
| C8, C11, C12 | Script dialogs, "Leave this page?", file chooser and sign-in. | The existing prompt cards in `Prompts.tsx`. | One card at a time with "N more". No new card type. |
| C9 | Permission request (clipboard now; camera and microphone in C18; notifications in C56; screen sharing and location in C61). | The existing permission card. | Same. Allow and block choices already exist. |
| C10 | Download starts in the existing Downloads list. | `Downloads.tsx` and the toolbar downloads button. | No new control. |
| C19 | One line on the tab's lens: "Some video may not play in this tab." with the action "Reopen with standard browsing". | The existing tab lens. | One line, only when it applies. |
| C22 | Right-click menu on a page. | The existing `PageContextMenu` (link, image, selection, editable text, spelling). | At most 10 rows. "Inspect" and "Reopen with standard browsing" sit behind "More". |
| C24 | Install progress and a Cancel button. "Connect to the internet to finish setting this up." when offline. | The existing install row in Settings. | No new row. |
| C25 | A plain note before removing the downloaded browsing component: "Sign-ins and site data for this way of browsing will be deleted." | The existing remove action. | A confirmation, not a banner. |
| C30 | One line when a control is hidden because this tab cannot do it: "Not available in this tab." The Labs and agent controls that need that feature are hidden or disabled on that tab. | The existing X-ray sections and agent actions. | At most one line per tab, no banner per control. Nothing is removed from standard browsing. Search, route and shortcut still reach each control, and a test in `registry.test.ts` checks that. |
| C31 | Find shows the real count ("3 of 12"). | The existing find bar. | No change to the bar. |
| C36 | Fullscreen video. | No chrome. Esc leaves it. | Nothing to count. |
| C37 | The speaker glyph on a tab that is playing sound. | The existing tab audio glyph. | Reuses it. |
| C39 | Tab moves focus between the chrome and the page. | No new control. | Nothing to count. |
| C42 | "Open in Mail?" for `mailto:` and other app links. | A new prompt card. | One card at a time. This is a new card type. |
| C44, C53 | Nothing visible. Passwords and security state use existing controls. | None. | No new row. |
| C46 | Nothing visible. Spellcheck, secure DNS and dark mode follow the system. | None. | No new settings row. If the owner wants controls, they go under "Advanced". |
| C54 | A certificate warning ("This site's certificate is not trusted") with "Continue anyway", and a real lock state. | A new prompt card, and the existing lock in the omnibox. | The lock exists. One new card type. |
| C56 | A page notification reaches the system notification centre after the existing permission card. | The existing permission card, then the operating system. | No new UI in Mini. |
| C59 | A one-line note on the tab's lens when the tab cannot play a format or cast: "This page needs something this tab cannot do." with the action "Reopen with standard browsing". | The existing tab lens. | One line. |
| C60 | Hover tooltip. | At the pointer, like any page. | No chrome. |
| C61 | A screen-share picker card listing screens and windows. | A new prompt card in `Prompts.tsx`. | One card at a time. This is a new card type. |

The existing "Engine lens" panel title and the Settings strings "Browser engine", "Default engine for new tabs" and "Ask before opening a tab in another engine" (in `ui/shell/src/pages/settings/engine.tsx`) and "Reopen in Built-in…" (in `PageContextMenu.tsx`) predate that rule. Renaming them is outside this plan and is part of D7.

## 5. Decisions the owner must make

**D1. Proprietary codecs and licensing** (`media-14`). Spotify's minimal CEF builds do not include H.264, AAC or MP3 decoders, so many video sites will not play. Options: (a) build CEF in Mini's own CI with `proprietary_codecs=true` and `ffmpeg_branding=Chrome`, which needs a review of the H.264 and AAC patent licences and an owner for that build; (b) ship without codecs and route those sites to standard browsing (the built-in way, which plays them natively); (c) wait. **Recommendation: (b) now, as C19 does, and (a) only after a licence review.** Waiting: C18 (video calls need the codecs) and C19 (the full fix only under (a)).

**D2. Widevine** (`media-15`). Netflix and Spotify web need the Widevine CDM, which is Google-licensed and comes with a signed bundle. Options: apply for the licence and bundle it, or do not support DRM and route those sites to standard browsing. **Recommendation: do not support it in this plan; route.** C48 stays blocked until the answer.

**D3. Signing, notarization and the prebuilt helper** (`robust-12`, `x3-5`). Today the helper is compiled on the person's machine with `/usr/bin/clang` and signed ad hoc. Options: ship a prebuilt helper signed with Mini's identity and keep an ad-hoc fallback for developers; or keep compiling. **Recommendation: ship it prebuilt.** It removes the Xcode requirement and the rebuild on every `HELPER_BUILD_REV` change. The downloaded framework is signed by someone else, so the helper needs the `com.apple.security.cs.disable-library-validation` entitlement unless the framework is re-signed at install. Waiting: C15, C16 and C48 (C18 waits on C15). This overlaps the owner's uncommitted signing edits in `scripts/package-macos.sh` and `cef.rs`.

**D4. Sandbox, entitlements and camera and microphone attribution** (`net-25`, `robust-13`, `media-1`). Enabling the Chromium sandbox needs `cef_sandbox_initialize` in every helper process, and it may need entitlements. Camera and microphone prompts depend on which process macOS blames (TCC, the privacy database): the helper or Mini. Options: spike both, then decide. **Recommendation: do the spikes first, in C16 and C18, and keep an explicit, logged, environment-only escape hatch for the sandbox for diagnosis.** Waiting: C16, C18, C61.

**D5. Which CEF build and how it is updated** (`robust-15`, `net-24`, `x3-7`). Today Mini downloads the latest "minimal" build from Spotify's CDN and never checks the SHA-1. Options: pin one version with a SHA-256 in source and bump it by hand on a fixed cadence; or follow "latest" with a signed manifest from Mini's own server. **Recommendation: pin in source, bump with each Mini release, and write the security-patch rule in the doc comment above the pin.** The owner must also say who computes the hash for each build. Waiting: C17 and C48 (C19 and C25 follow C17).

**D6. What happens when CEF is selected but cannot start** (`x2-4`, `x2-5`, `x2-10`). Options: fall back to standard browsing quietly and say so on the tab's lens; or show an error and stay. **Recommendation: fall back and say so.** C23 does this.

**D7. The person-facing name for the CEF way of browsing.** Today the label is "CEF (120Hz)" and the 120 Hz claim is unmeasured. `docs/dev/SIMPLE_FIRST.md` retires "Engine (browser)" in favour of "How Mini browses". No rule in `docs/dev/SIMPLE_FIRST.md` or `docs/dev/CONVENTIONS.md` names CEF or Chromium, so whether those words may appear in a label is a ruling for the Simple First owner, not something this plan can state. Options: a plain description of what the choice does (for example "Faster pages"), a brand-neutral name, or keep the current label. **Recommendation: ask the Simple First owner for the ruling, and drop the frame rate from the label until it is measured.** Until then the new copy in section 4 avoids the engine's name. The Settings strings and the lens title that still say "engine" are renamed under the same ruling. Waiting: C7 for the wording only.

**D8. Picture-in-picture** (`media-11`, `x4-28`). Chromium's picture-in-picture does not work in OSR. A mirrored OSR window could, at the cost of a second surface and its input. **Recommendation: do not build it; hide the control (C59).** Waiting: C36 and C59 (they report it as unsupported).

**D9. Overlays without snapshots.** Phase 5 of the earlier plan redesigns how shell overlays cover a native page. C52 changes the same code for CEF. Options: do C52 as part of that design, or first. **Recommendation: after it.** C52 waits on that design note.

**D10. Safe Browsing** (`net-12`). The Chromium service needs a Google API key and terms. Options: no service (report it as unavailable), or a Mini-hosted block list. **Recommendation: report unavailable.** C45 does this.

**D11. Existing CEF sign-ins.** C13 keeps the personal store as the global request context, so current sign-ins survive. **Recommendation: confirm**, because the alternative (a new context for personal) signs everyone out once.

## 6. Deliberately not planned

- **Extensions** (`net-16`). Mini runs no extensions on any engine, and Alloy OSR has no extension support.
- **Omnibox preconnect and prefetch** (`perf-17`). Not worth the complexity. It also needs a predictor that Mini does not have.
- **Windowed rendering and in-process CEF.** See section 2.
- **Linux and Windows CEF** (the part of `robust-14` after C23). C23 makes the engine report "not available on this system" and fall back. Porting the helper is a separate project.
- **Passkeys and WebAuthn** (part of `net-17`). CEF Alloy has no platform authenticator. C44 reports it as unsupported.
- **A client certificate picker UI** (part of `net-5`). C12 stops the engine from choosing a certificate on the person's behalf. A picker is for managed networks and can follow a request.
- **A real device chooser for MIDI, USB, Bluetooth, serial and HID** (part of `media-6`), **casting** (`media-19`) and **picture-in-picture** (`media-11`). C59 reports each as unsupported and hides the control.
- **A Mini-hosted Safe Browsing list** (part of `net-12`). See D10.
- **A built-in PDF viewer inside CEF** (part of `page-6`). Alloy OSR has no PDF extension. C55 sends PDFs to the download flow or to standard browsing.

## 7. Risks across the whole plan

- **Callback lifetime.** The helper holds CEF callbacks across the app's decision. A missed `release` leaks. A use after `release` crashes the helper. Mitigation: one prompt table, host-side deadlines of 60 s (dialog and permission) and 120 s (sign-in and file chooser), which are the existing `PromptKind::timeout` values and not measurements, release on tab close and on disconnect, and the fake-helper tests in C1 and C2.
- **Rebuild on every helper change.** Each `HELPER_BUILD_REV` bump rebuilds the helper on every machine until C15. A machine without the Xcode command-line tools fails to rebuild. Mitigation: do C15 before a release that contains many helper bumps; batch helper changes into releases.
- **Helper and app version skew.** C20 changes the Mach message (new `msgh_id`). The presenter must accept the old and new ids for one release.
- **Behaviour changes from real `eval`.** `tabManager.keepForForm` starts to see form state on CEF tabs, so tabs that were discarded before may now be kept. Favicons and audible polling start to run on CEF tabs, which costs CPU. Measure with the method in `02-PERFORMANCE.md` before and after C4 and C5; C3 records the baseline.
- **TCC attribution and the sandbox are unverified.** The plan puts spikes first and does not assume the result.
- **Overlap with the owner's uncommitted edits.** If C0 does not happen, each phase must be written against the working tree and reviewed with `git diff` open.
- **Perf plan interaction.** Phases 4 and 5 of the earlier plan (tab lifecycle, overlays) touch the same files as C27, C28, C29 and C52. Do not run them in parallel.
- **No measurements exist.** Every "slow" or "fast" claim is a reading of code. Phases that claim a speed-up (C27, C28, C29) require before and after numbers.

## 8. Links

- Matrix: [`01-FEATURE-MATRIX.md`](01-FEATURE-MATRIX.md)
- Performance note: [`02-PERFORMANCE.md`](02-PERFORMANCE.md)
- Findings data: [`findings.json`](findings.json)
- Earlier plan: [`../browser-perf-2026-12-05/00-PLAN.md`](../browser-perf-2026-12-05/00-PLAN.md)
