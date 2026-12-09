# Mini: architecture weaknesses and market positioning

Date: 2026-12-07. Read-only assessment; nothing in the repo was changed, built or run.

## How this was produced, and how far to trust it

Nine parallel reviewers each took one slice (host core, sandbox and trust, portal and data, desktop shell and shipping, app model and SDK, build and process, product intent, competitor research, design audit). Each read code and docs statically. None ran the app, a build, a test or a benchmark, so every performance statement below is a reading of the code, not a measurement.

I re-checked the claims marked **[checked]** against the source myself. Everything else is a reviewer's reading, with their own confidence noted. One reviewer claim was wrong and is excluded: "no accessibility markup" (there are about 5,000 ARIA attributes across 529 UI files).

Not covered at all: `mini-store`, `mini-seal` crypto internals, `ipc.rs`/`ws.rs`, `src/environments/`, the MCP server side of the host, desktop-to-portal sync and conflict handling, Chromium engine lifecycle, and Windows/Linux runtime behaviour.

---

## Part 1. Architecture: bottlenecks and weaknesses

### What Mini is, as built

- A tao/wry desktop shell. All UI is drawn by the OS webview (WKWebView, WebView2, WebKitGTK). The shell is browser-shaped: tabs, sidebar, command palette. Each tab or app page is its own native child webview.
- App logic runs in QuickJS workers on a small thread pool **inside the host process**. App UI is Preact in a sandboxed, opaque-origin webview. Capability calls go over HTTP to `/api/v1/cap/...`.
- One `HostState` struct holds the store, relay, capability map, worker executor, pty and vault. `dispatch.rs` routes every action.
- The Portal is an axum server on a single SQLite file, with background sweep and federation-outbox loops in the same process.
- Size: about 257k lines of Rust and 275k lines of non-test TypeScript, 1,951 commits between 2026-11-07 and 2026-12-07, 1,757 of them from one author.

### A. Trust model gaps (highest priority, because they contradict the product's pitch)

| # | Weakness | Evidence | Status |
|---|---|---|---|
| A1 | Package signing exists but is not on the install path. A package's integrity is its SHA-256 and its publisher is a self-declared string. | `crates/mini-host/src/apps/release_signature.rs:1` ("Normal package installs do not call it"); only other caller is `release_activation_fixture.rs`; `docs/design/app-distribution.md` §0 | **[checked]** |
| A2 | An action's `sideEffect` is declared by the app's own manifest, and that value decides whether an agent needs approval. `none` is always allowed for agent and external actors. A third-party app with a granted write, process or net capability can label an action `none` and be driven by an external agent with no prompt. | `dispatch.rs:1246`, `dispatch.rs:362`, `caps.rs:162-169` | Gating logic **[checked]**; that the worker's cap calls keep the agent actor end to end is inferred |
| A3 | No OS-level containment for `host.process` and `host.pty`. Allowlist is by command name, arguments are free-form, and only `cwd` is confined. Allowing `git`, `node` or `bash` gives that code the user's full file and network reach. | `process.rs:75`, `process.rs:216-220`; the only `sandbox-exec` use is `relay/sandbox.rs` | Reviewer-verified |
| A4 | Workers share the host process. A QuickJS bug is a host compromise. Limits exist (64 MiB heap, 1 MiB stack, deadline interrupt) but timeouts are app-declared up to 600 s, the pool is 2-4 threads, and there is no per-app CPU budget across calls, so a few looping apps can stall every other app. | `mini-runtime/src/lib.rs:112-126`, `:603`, `:739`, `:1770` | Reviewer-verified |
| A5 | Output returned to external agents (Claude Code, Codex, Cursor) carries no untrusted-content marking, so third-party app or web content reaches them as plain tool output. The wrapper exists only in the other direction. | `mini-mcp/src/lib.rs:298-301` vs `mcp_client.rs:1371` | Missing wrapper verified; impact inferred |
| A6 | Grants, rules and the CLI token are plaintext on disk; the key-file keystore is described as "weak" by its own source. | `docs/design/data-protection.md` §2-3, `keyfile.rs:1` | From docs |
| A7 | App CSP is built from declared capabilities, not granted ones, and allows `'unsafe-inline'`, popups and forms. | `assets.rs:209-240` | CSP content verified; declared-vs-granted gap inferred |
| A8 | Access control depends on each of about 209 handlers remembering its own check. | Heuristic scan; three spot checks all delegated correctly | Low confidence |

### B. Scaling and performance ceilings

| # | Weakness | Evidence | Status |
|---|---|---|---|
| B1 | The Portal is single-instance by design: one SQLite file, in-process rate limiter, sweep and outbox loops spawned unconditionally. A second instance would double-run the loops. | `sqlite.rs:1901`, `ratelimit.rs:187`, `lib.rs:269-271` | Verified; absence of a leader lock is inferred |
| B2 | Every Portal write goes through one connection behind a mutex. The reader pool blocks on a condvar with no timeout. | `sqlite.rs:1896-1904`, `:1923-1935` | **[checked]** for the writer |
| B3 | Tenancy is enforced query by query (`org_id` appears about 702 times in one file) with no scoped-transaction type. One missed `WHERE org_id` leaks across organisations. No concrete leak was found. | `store/sqlite.rs`, `tasks.rs:348-650` | Structural inference |
| B4 | Unbounded channels on the browser-engine (CDP) and terminal input paths, with a 256 MiB websocket frame limit. A stalled consumer grows memory with no backpressure. | `engines/cdp.rs:41-47`, `caps_adapters.rs:83` | **[checked]** for CDP |
| B5 | Synchronous SQLite on async workers, offloaded inconsistently: `dispatch.rs` has 72 store calls and 1 `spawn_blocking`; `schedule.rs` 14 and 0. | Counts by grep | Not confirmed call by call |
| B6 | One webview process per tab or page, no tab discard on memory pressure, eager session restore. The project's own doc says "Nothing was measured... every cost is an estimate". | `docs/research/browser-perf-2026-12-05/06-startup-memory.md`, `pages.ts:1053` | From docs |
| B7 | Binary is at 99.2% of its 25 MiB gate (26,011,392 bytes, 203,008 bytes of headroom), built at `opt-level="z"`. Every new bundled app or dependency now needs a size trade. | `impl-binary-size.md`, `tools/binary-budget.mjs` | **[checked]** |
| B8 | QuickJS has no JIT and every call crosses a serde boundary; with a 16-call per-app cap, CPU-heavy apps will contend. | `convert.rs`, `lib.rs:112-126` | Inferred |

### C. Shipping and operability

- **No updater.** Updates are manual and whole-binary; a one-app fix ships a ~25 MB release. (`docs/DISTRIBUTION.md:35`) **[checked]**
- **Unsigned distribution.** macOS is self-signed and not notarised; Windows executables are unsigned. (`docs/RELEASING.md`) Windows signing is an open decision.
- **Portal operability is thin.** No backup/restore path, no metrics endpoint, no API version prefix on routes. Logging was not found by grep, which may be a search miss.
- **Windows is the least independently exercised platform.** `native.rs` has about 70 macOS-only and 44 Linux-only gates and none that are Windows-only; there is a `macos.rs` but no `windows.rs`. Interpretation is inferred.

### D. Structure and process

- **God files.** 33 files over 2,000 lines: `sqlite.rs` 8,700, `http.rs` 5,640, `native.rs` 5,153, `apps/agent/src/ui/controller.ts` 5,126. The same files are also the churn hotspots (`sqlite.rs` 88 edits, `http.rs` 74, `controller.ts` 66), so they are where merge and review cost concentrate.
- **Lint baseline hides about 12,000 TypeScript findings** (11,956 across 79 rules in `tools/lint-baseline.json`). The ratchet stops growth; nothing shows it shrinking.
- **CI gaps.** No `cargo fmt`; RUSTSEC advisories and installer tests run with `continue-on-error: true` (`build.yml:61`, `:211`, `:218`); clippy appears to run on macOS only.
- **Bus factor of one**, with agent-written code reviewed by the person who prompted it, at about 65 commits a day.
- **SDK capability calls default to `any`** (`sdk/js/src/mini.ts:584-588`); type safety is opt-in.
- **Breadth over depth.** Agent, portal and browser hold about 60% of app source. Eleven apps are under 2k lines; capital, focus and vault are stubs.
- **Flake signals.** 898 sleep/timer calls in TS tests, 490 in Rust, 112 `#[ignore]`.

### Strengths worth keeping

- One checked capability path for both HTTP and workers; unknown operations fail closed.
- Careful network handling: no redirects, SSRF and DNS-rebinding guards.
- Federation has real replay defence (nonce stored in the same transaction as the delivery).
- Relay mux is bounded; CDP and MCP calls have timeouts and cancellation.
- Named, transactional migrations; signed checksums, SBOM and frozen lockfiles in CI.
- A shared UI kit that apps really use (320 imports), and high test ratios in the large apps.

---

## Part 2. Market positioning

### What the product can credibly claim today

The repo tells three different stories: README is organisation and catalog first, `docs/design/mini-vision/PRODUCT.md` is power-user and trust first, and the PRD is a release tracker. Ranked by how much built substance backs them:

1. **Governed agent workspace.** One permission, approval, vault and audit model across the built-in agent and external agents over MCP. The agent app (about 59k lines) and the trust layer are the deepest parts of the product.
2. **Organisation-controlled app platform.** A self-hostable Portal with policy, audit, catalog approval and federation. The Portal crate is as large as the host.
3. **Small personal workspace.** Browser, notes, terminal, reader. Least differentiated, and the personal apps are the thinnest.

### The landscape

Caveat: the competitor research rests almost entirely on third-party blogs, not vendor pages. Treat prices and traction numbers as indicative and re-verify before using them externally.

| Competitor | Their line | Weak spot relative to Mini |
|---|---|---|
| Claude Cowork, ChatGPT desktop | The agent that works on your computer | Closed, cloud-bound; the assistant is the product, not a platform you control |
| Raycast (now on Windows) | Launcher with AI and extensions | Closed; extensions are not sandboxed or agent-operable; not self-hostable |
| Agent IDEs | The agent IDE | Coding only; these are clients Mini wants to be driven by |
| Notion | Workspace with agents | Cloud only, per-credit agent pricing |
| Goose | Open-source local agent | Agent shell with no app catalog or team portal |
| Obsidian | Local-first extensible notes | Plugins run with full trust; no team layer |
| Retool | Governed internal apps | Web only, per-seat |

- **Crowded:** assistants, launchers, notes, agent IDEs. Competing as a personal workspace or "open Raycast" means a direct fight with funded incumbents.
- **Open, as far as the searches reached:** nothing found combines a small binary, capability-gated apps, MCP operability and a self-hostable federated portal.
- **Tailwinds:** agent permission overreach and sandboxing are widely reported as unsolved; MCP is multi-vendor.
- **Headwind:** "apps inside the assistant" (MCP Apps in the major assistants) is winning distribution, which is the inverse of Mini's model.

### Recommended positioning

**"The governed workspace where any agent can act, and every action is approved, contained and on the record."** Lead with story 1; use the self-hosted Portal (story 2) as the reason an organisation adopts it. Drop the personal-workspace story from the pitch.

The trade-off is a longer sales cycle than a power-user tool, which is hard for a very small team. The alternative, "open Raycast for the agent era", is easier to explain but undersells the two things that are hard to copy and picks the most crowded fight.

**The catch:** a governance pitch is only as good as the weakest trust claim. A1, A2, A3 and unsigned binaries are the first things a security-minded evaluator will find. Those are positioning blockers, not only engineering debt.

Two facts to settle before any public messaging: `docs/LICENSING.md` says Apache-2.0 but that the repository and releases "stay private for now", so "open source" cannot be claimed yet; and no pricing exists anywhere in the repo.

---

## Part 3. Design changes that would help the positioning

Ranked by market impact. Effort: S, M, L.

1. **One trust surface: a single approval card and a ledger (L).** Approvals are currently spread across five places per `TRUST-SPEC.md`, which itself says nothing in it is built. This is the product's signature; it should look like one.
2. **"What the agent did on my behalf" as a first-class timeline with undo (M).** `ChangeSetCard`, Activity and delivery receipts exist separately. Unify them and put them in the sidebar.
3. **Design the first screen around the hero story (M).** An external agent drives Mini over MCP and the user approves. MCP is currently only a README section.
4. **Cut first-five-minutes concepts from six to three (M).** Keep apps, agent, approvals. Defer workspaces, sidebar layouts and Portal accounts.
5. **No-terminal demo and a signed installer (M and L).** The demo currently needs `mini portal --seed-demo`; the install needs a manual minisign check and passes through Gatekeeper and SmartScreen warnings.
6. **A persistent run strip for long agent work (M).** Pause, resume and steer, visible across apps.
7. **A visual signature (M-L).** The project's own critique rates the concept work "polished-but-familiar". The seven theme packs and the approval card are the most distinctive assets; ship one distinctive idea and use it in every screenshot.
8. **Finish the design-system contract (M).** About 7,100 literal `px` values against 4,865 token uses; spacing is not tokenised. Add a visual-consistency gate.
9. **One guided team path in the Portal (M).** Create team, invite, share an app, review.
10. **Native affordances on Windows and Linux (M).** A tray and top-bar presence, not a mock notch.
11. **Publish accessibility proof (S-M).** The plumbing is solid; add screen-reader testing and a statement. Note that many of the 12k baselined lint findings are accessibility rules.

**Hide or remove:** the Island app, lock widgets and menu-bar customisation from default onboarding; the layout editor and Day/Stacks variants behind advanced settings; capital, sysmon, checkin, focus and vault behind a "labs" label. Fix naming collisions: "Island" means three things, "Portal" is both a server and an app, and the product is variously "Mini", "mini-platform" and "Mini Platform.app".

---

## Suggested order of work

1. Trust blockers: verify signatures on install (A1), derive side effects from capabilities used instead of the manifest (A2), contain spawned processes (A3), mark untrusted output to external agents (A5).
2. Shipping blockers: signing and notarisation, an updater.
3. Decide the positioning, the licence stance and the app lineup to hide.
4. Trust surface and activity timeline (design items 1-3).
5. Portal ceilings (B1-B3) before onboarding more than a pilot organisation.
6. Measure before optimising: startup, per-tab memory, worker contention. None of these has a number today.
