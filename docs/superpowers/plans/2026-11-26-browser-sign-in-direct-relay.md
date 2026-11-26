# Browser sign-in and direct Relay Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A headless Mini host answers at one configured `https://` address behind the deployer's reverse proxy, and an email and password sign-in opens the full shell.

**Architecture:** The Relay gateway gains a `direct` mode that starts no tunnel and checks Host/Origin against a configured `publicUrl`. A new gateway route `/_relay/login` checks the password by asking the accounts server (new `auth/verify-password`, called with the host's stored token), throttles failures in memory, and mints the same session a pairing link does.

**Tech Stack:** Rust (axum, tokio) in `crates/mini-portal`, `crates/mini-host`, `crates/mini`; React/TypeScript in `ui/shell`; Node e2e scripts with playwright-core in `tools/e2e`.

**Spec:** `docs/superpowers/specs/2026-11-26-browser-sign-in-direct-relay-design.md`

## Global Constraints

- Line numbers are pointers from a survey; re-read each file before editing it and again after.
- Each task touches at most five files. The user approved all tasks up front; do not stop for approval between them.
- The gateway keeps binding `127.0.0.1` only. No `X-Forwarded-*` header is read or trusted.
- `publicUrl`: `https://` only (`localhost` included), a host, optional port, no path/query/fragment.
- The host never stores or logs a password. No sign-in may create a device or token on the accounts server.
- Wrong email and wrong password give the identical response.
- Throttle: 5 free failures, then waits of 30 s doubling to a 900 s cap; global; a success resets it. Pairing links, remembered devices and live sessions are never affected.
- Existing tunnel modes (`quick`, `named`), pairing, remembered devices and environments behave exactly as before; `relay-pairing.e2e.mjs` and `relay-efficiency.e2e.mjs` pass unchanged.
- Verification per task: `cargo test -p <crate> --locked`, `cargo clippy --workspace --all-targets --locked` with no new warnings, `pnpm typecheck` and `pnpm lint` when TypeScript changed (lint counts may fall, never rise against `tools/lint-baseline.json`). Finish with `tools/gate.sh --fast`.
- Commit each task on its own with `git commit --only <paths>`; the working tree holds unrelated uncommitted work that must not be swept in.

## Review Focus

1. Direct mode with `publicUrl` on a non-default port (`https://mini.example:8443`): the Host check must compare host and port, not just host. Test in Task 2.
2. A `relay.config` saved before this change (no `publicUrl`/`signInAccount` keys) must still load. Test in Task 2.
3. Accounts server unreachable or slow during sign-in: answer 503 "unavailable", do not count a failure. Test in Task 4.
4. Email typed with different case or surrounding spaces must match. Test in Task 4.
5. Two sign-in posts racing at the throttle edge must not both get through after the fifth failure. Test in Task 4.

---

### Task 1: Accounts server `verify-password`

**Files:**
- Modify: `crates/mini-portal/src/http.rs` (router near `:361-377`, `login_inner` `:907`, `verify_password` `:297`)
- Create: `crates/mini-portal/tests/verify_password.rs`
- Modify: `docs/PORTAL_API.md`

**Interfaces:**
- Consumes: `Auth(pub Caller)` extractor (`http.rs:190`, refuses pending devices); `async fn verify_password(password: String, hash: String) -> MiniResult<bool>`; the per-account limiter calls `login` uses (`login_allowed` / `login_failed` / `login_succeeded`), keyed the same way `login` keys them; test helper `common::start() -> TestPortal` with `p.register(..)`, `p.request(method, path, token, body)`.
- Produces: `POST /portal/v1/auth/verify-password`, bearer token required, body `{"password": string}`. `200 {"valid": true|false}`. `401` without or with a bad token; `403 device_pending` for a pending device; `429` when the account's login limiter refuses; `400` when `password` is missing.

- [ ] **Step 1: Write failing tests** in `tests/verify_password.rs`: `right_password_is_valid`, `wrong_password_is_not_valid` (200, `valid:false`), `missing_token_is_401`, `missing_password_is_400`, `creates_no_device_or_token` (device and token lists for the user are identical before and after three calls), `repeated_wrong_passwords_hit_the_account_limit` (ends in 429, and a later `auth/login` for that account is limited too, proving the shared counter).
- [ ] **Step 2: Run** `cargo test -p mini-portal --locked --test verify_password` — expect failures with 404.
- [ ] **Step 3: Implement** handler `verify_password_route` and register it beside `/auth/login`. A wrong password records a login failure for the account and a right one records success. No audit row carries the password.
- [ ] **Step 4: Run** the test file, then `cargo test -p mini-portal --locked` — all pass.
- [ ] **Step 5: Document** the endpoint in `docs/PORTAL_API.md`; commit.

### Task 2: Direct mode in the host

**Files:**
- Modify: `crates/mini-host/src/relay/config.rs` (`Config`, `validate` `:44`)
- Modify: `crates/mini-host/src/relay/mod.rs` (`public_url` `:141`, `prepare` `:207`, `start` `:281`, snapshot `:162`, `update` `:482`)
- Modify: `crates/mini-host/src/relay/tests.rs`

**Interfaces:**
- Produces: `Config.public_url: String` (serde `publicUrl`, default empty) and `Config.sign_in_account: String` (serde `signInAccount`, default empty); `mode` accepts `"direct"`. `pub fn direct_origin(public_url: &str) -> anyhow::Result<String>` in `config.rs` returns the normalised origin (`https://host[:port]`, lowercase host, no trailing slash) or an error. `Relay::public_url()` returns that origin while a direct-mode Relay is started. The status snapshot carries `mode` and, in direct mode, `url` = the origin.

- [ ] **Step 1: Write failing tests**: `direct_origin_accepts_https_host_port_and_ip`, `direct_origin_refuses_http_localhost_path_query_fragment_and_userinfo`, `direct_mode_needs_a_public_url` (validate), `old_config_without_new_keys_loads`, `direct_start_spawns_no_tunnel_and_reports_the_url`, `direct_gateway_refuses_wrong_host_and_wrong_port`, `direct_gateway_refuses_foreign_origin`, `stopped_direct_relay_answers_503`.
- [ ] **Step 2: Run** `cargo test -p mini-host --locked relay::` — new tests fail.
- [ ] **Step 3: Implement.** In direct mode `prepare`/`start` skip the tunnel and sandbox entirely and still start the gateway listener; `stop` tears it down the same way. Tunnel-only settings are ignored, not rejected, in direct mode. The gateway's existing Host and Origin checks need no change if `public_url()` is right; confirm with the tests.
- [ ] **Step 4: Run** `cargo test -p mini-host --locked relay::` — pass; clippy clean.
- [ ] **Step 5: Commit.**

### Task 3: Direct mode in the CLI and the shell

**Files:**
- Modify: `crates/mini/src/relay.rs`
- Modify: `ui/shell/src/pages/relay/model.ts` (`mode: "quick" | "named"` `:2`, `validateRelay`, `relayBody`)
- Modify: `ui/shell/src/pages/relay/index.tsx` (mode select `:136`)
- Modify: the existing model test file beside `model.ts` if one exists

**Interfaces:**
- Consumes: `PUT /api/v1/relay` with `mode`, `publicUrl`, `signInAccount`, `autoStart`; `POST /api/v1/relay/start`.
- Produces: `mini relay start --direct <https-url> [--account <id>] [--auto]`: reads current config, writes `mode=direct`, `publicUrl`, optional `signInAccount`, `autoStart=true` when `--auto`, then starts. Plain `mini relay start` is unchanged. Shell: a third mode "Your own address" with a `publicUrl` field and an account picker listing connected accounts; tunnel fields hidden in that mode.

- [ ] **Step 1: Write failing tests**: CLI argument parsing (`start_direct_parses_url_account_and_auto`, `start_direct_without_url_is_a_usage_error`); model tests (`direct_mode_requires_https_url`, `direct_body_omits_tunnel_fields`).
- [ ] **Step 2: Run** `cargo test -p mini --locked relay` and `pnpm test --filter shell -- relay` (use the repo's actual shell test command) — fail.
- [ ] **Step 3: Implement.** `mini relay --help` text lists the new flags.
- [ ] **Step 4: Run** tests, `pnpm typecheck`, `pnpm lint` — pass, lint counts not above baseline.
- [ ] **Step 5: Commit.**

### Task 4: Sign-in core

**Files:**
- Create: `crates/mini-host/src/relay/login.rs`
- Modify: `crates/mini-host/src/portal.rs` (beside `token()` `:192`, `request` `:71`, `api` `:48`)
- Modify: `crates/mini-host/src/relay/sessions.rs` (beside `exchange_remembering`, private `mint` `:159`)
- Modify: `crates/mini-host/src/relay/mod.rs` (`mod login;`, throttle held in the Relay state)

**Interfaces:**
- Consumes: Task 1's endpoint; `Config.sign_in_account`; `state.store.account_list() -> MiniResult<Vec<AccountRow>>`; `AccountRow { id, portal_url, user: Value, status, token_item, .. }`.
- Produces:
  - `portal::verify_password(state: &S, acct: &AccountRow, password: &str) -> MiniResult<bool>` — posts `{password}` to `auth/verify-password` with the account's token.
  - `login::Throttle` with `fn check(&self, now: Instant) -> Result<(), Duration>`, `fn failed(&self, now: Instant)`, `fn succeeded(&self)`; constants `FREE_FAILURES = 5`, `BASE_WAIT = 30 s`, `MAX_WAIT = 900 s`.
  - `login::Readiness { Ready, NotSetUp, Locked }` and `login::readiness(state: &S, cfg: &Config) -> Readiness`.
  - `login::LoginError { Denied, Throttled(Duration), NotSetUp, Locked, Unavailable }`.
  - `login::sign_in(state: &S, cfg: &Config, throttle: &Throttle, email: &str, password: &str) -> Result<(), LoginError>`.
  - `Sessions::open_signed_in(&mut self, state: &S, device_name: Option<&str>, user_agent: Option<&str>, remember: bool) -> Result<(Session, Option<Issued>), ExchangeError>` — a `Full` session, with a remembered-device secret when `remember`, obeying the same session and device caps as pairing.

- [ ] **Step 1: Write failing tests** (unit tests in `login.rs` and `sessions.rs`): `five_failures_are_free_then_waits_double_to_the_cap` (30, 60, 120 … 900, 900), `success_resets_the_throttle`, `racing_attempts_at_the_edge_admit_only_one` (reserve the attempt inside `check`), `account_is_the_configured_one`, `single_account_is_used_when_unset`, `several_accounts_and_unset_is_not_set_up`, `email_match_ignores_case_and_spaces`, `other_email_is_denied_without_calling_the_portal_and_counts`, `portal_unreachable_is_unavailable_and_does_not_count`, `locked_vault_is_locked`, `open_signed_in_is_full_scope_and_respects_max_sessions`, `open_signed_in_remember_issues_a_device`.
- [ ] **Step 2: Run** `cargo test -p mini-host --locked relay::` — fail.
- [ ] **Step 3: Implement.** `sign_in` order: throttle check → readiness → email compare → `verify_password` → record result. `portal::request` is blocking; call it the way the rest of `portal.rs` does from async code. Log each failure and each lockout at warn level with no email or password in the line.
- [ ] **Step 4: Run** tests and clippy — pass.
- [ ] **Step 5: Commit.**

### Task 5: Sign-in route and form

**Files:**
- Modify: `crates/mini-host/src/relay/gateway.rs` (beside the `/_relay/session` branch `:124`, cookie `:156`, `PAIR_PAGE` replace `:311`)
- Modify: `crates/mini-host/src/relay/pair.html`
- Modify: `crates/mini-host/src/relay/tests.rs`

**Interfaces:**
- Consumes: everything Task 4 produces.
- Produces: `POST /_relay/login`, body ≤ 4096 bytes, `{email, password, deviceName?, remember?}`. Success: the same JSON and `Set-Cookie` as `/_relay/session`. Failures as JSON `{error:{code,message}}`: `401 denied` "Email or password is incorrect."; `429 throttled` with a `Retry-After` header in seconds; `503 signin_unset` "Sign-in is not set up on this Mini."; `503 locked` "Mini is locked."; `503 unavailable`. The page gets a new placeholder `__SIGNIN__` replaced with `ready`, `unset` or `locked`.

- [ ] **Step 1: Write failing gateway tests**: `login_sets_the_session_cookie_and_the_shell_token_works`, `wrong_password_is_401_with_the_fixed_message`, `throttled_login_is_429_with_retry_after`, `throttle_does_not_block_a_pairing_link`, `login_is_refused_with_a_foreign_origin`, `login_get_is_405`, `oversized_login_body_is_413`, `login_session_cannot_reach_relay_admin_or_environments`, `page_shows_form_state_for_ready_unset_and_locked`, `login_works_in_tunnel_mode_too`.
- [ ] **Step 2: Run** `cargo test -p mini-host --locked relay::` — fail.
- [ ] **Step 3: Implement.** The route sits after the Host and Origin checks and before the cookie lookup, like `/_relay/session`. In `pair.html`: when the URL has no `#pair=` and no remembered device, show the form (email, password, "Remember this device", submit); `unset` and `locked` show the message instead; a 429 shows the wait in minutes and seconds and disables submit until it passes. Inputs carry `autocomplete="username"` and `autocomplete="current-password"`. Reuse the page's existing error element and post helper.
- [ ] **Step 4: Run** `cargo test -p mini-host --locked` and clippy — pass.
- [ ] **Step 5: Commit.**

### Task 6: Packaging and deploy page

**Files:**
- Create: `packaging/systemd/mini-host.service`
- Modify: `packaging/docker/Dockerfile`
- Create: `packaging/docker/compose.example.yml`
- Create: `packaging/docker/Caddyfile.example`
- Modify: `docs/DISTRIBUTION.md` (after "Run your own Portal" `:51`)

**Interfaces:**
- Consumes: `mini serve`, `mini portal` connect, `mini relay start --direct … --auto`, `MINI_PASSPHRASE_FILE`, `MINI_HOME`.

- [ ] **Step 1: Write** the unit mirroring `mini-portal.service`'s hardening, running `mini serve` as user `mini`, with `Environment=MINI_PASSPHRASE_FILE=/etc/mini/passphrase` commented with what it is for.
- [ ] **Step 2: Add** a `host` final stage to the Dockerfile (the existing portal stage stays the default target); compose example with `portal`, `host` and `caddy`, two hostnames; Caddyfile with `reverse_proxy 127.0.0.1:17411` style upstreams and `flush_interval -1` for event streams. Because the gateway binds loopback, the example puts Caddy and the host in one network namespace (`network_mode: "service:host"`) and says why.
- [ ] **Step 3: Write** the "Run Mini on a server" section: the steps, the HTTPS-only rule, the Host-header rule with the nginx line, unattended unlock, the throttle and how to get in when locked out, and the list of what a browser does not get (spec §6).
- [ ] **Step 4: Check** `docker compose -f packaging/docker/compose.example.yml config` parses and `systemd-analyze verify` if available; say which of the two could not be run here.
- [ ] **Step 5: Commit.**

### Task 7: End-to-end script

**Files:**
- Create: `tools/e2e/relay-direct-login.e2e.mjs`
- Modify: `tools/e2e/lib.mjs` (only to move `selfSigned`/a TLS reverse proxy helper in from `tools/spike/client-transport/edge.mjs` if it is not importable as is)
- Modify: `tools/e2e/gate-list.txt`

**Interfaces:**
- Consumes: `startHost` (`lib.mjs:76`), `startPortal` as in `portal-members.e2e.mjs:87` (with `MINI_PORTAL_RATE_LIMIT=off` except in the throttle case), the playwright-core Chrome launch used by `relay-pairing.e2e.mjs`.

- [ ] **Step 1: Write** the script: start an accounts server, register a user, start a host, connect it, start direct mode at `https://localhost:<port>` behind a Node TLS proxy that forwards to `127.0.0.1:<originPort>` with Host unchanged. Assert: wrong password refused; right password loads the full shell in Chrome (same shell-loaded check as `relay-efficiency.e2e.mjs`); a direct `http://127.0.0.1:<originPort>` request and a wrong Host are refused; `/api/v1/relay` is 403 through the gateway; six wrong passwords give 429 while a `mini relay pair` link still opens a session; the accounts server shows no new device after sign-ins.
- [ ] **Step 2: Run** `node tools/e2e/relay-direct-login.e2e.mjs --binary target/release/mini` — pass.
- [ ] **Step 3: Run** `relay-pairing.e2e.mjs` and `relay-efficiency.e2e.mjs` if a tunnel is reachable; otherwise say they were not run.
- [ ] **Step 4: Add** to `gate-list.txt`; run `tools/gate.sh --fast`.
- [ ] **Step 5: Commit.**
