# Standalone Products — Phase 0 (Decide and De-risk) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prove or disprove the six risky assumptions behind standalone single-app products, and write the results down, before any packaging or shell work starts.

**Architecture:** Phase 0 builds no product feature. Each task is one probe with a recorded result: characterization tests that pin existing behaviour (kept and merged), and throwaway prototypes that answer a yes/no question (kept on the spike branch only). Every result lands in one findings file that the phase 1 plan is written from.

**Tech Stack:** Rust (`mini-host`, `mini-relay`, `mini-seal`), TypeScript/Preact (shell, Browser, Agent apps), Python drill scripts (`tools/portal-drill`), macOS `codesign`/`security`, `cloudflared`.

**Spec:** `docs/superpowers/specs/2026-12-11-standalone-products-design.md`

This is the first of several plans. Phases 1–4 and the Canvas track each get their own plan, written after this one reports.

## Global Constraints

- Work in a git worktree on a new branch `spike/standalone-phase0` cut from the tip of `eng/architecture-hardening`. The main checkout has someone's uncommitted work: never stage, stash, reset or commit anything there.
- Never run `cargo build --workspace` or `cargo test --workspace` (`docs/dev/SETUP.md:92`). Scope to a crate: `cargo test -p mini-host --test <file> <name>`.
- Every run uses a scratch profile: `MINI_HOME` set to a directory under `$(mktemp -d)`. No probe may start a host without `MINI_HOME` set.
- Internal ids stay fixed: `dev.mini.*` app ids, profile folder, keychain service `dev.mini.Mini.seal` (`crates/mini-seal/src/osstore/mod.rs:44`).
- Signing for the macOS probe is the stable self-signed identity that releases use today (`docs/RELEASING.md:3`). The probe is repeated when Developer ID signing arrives; that repeat is not part of this plan.
- Tunnel probe uses the free (quick) mode only.
- Prototype code (Tasks 3 and 4) is never merged. Characterization tests (Tasks 1 and 6) and the drill script (Task 5) are merged.
- Before reporting any task done: `cargo clippy -p <crate>` for touched crates, `pnpm --filter <package> typecheck` for touched packages, and `pnpm lint`.
- Time box: 3 weeks total. A probe that overruns its own box is recorded as "not answered" with what blocked it.

## Review Focus

1. **A probe touches the real profile or keychain.** Expected: impossible. Task 5's script exits non-zero when `MINI_HOME` is unset or outside the scratch root; Task 4's checklist starts with that check.
2. **Keychain items and bundles left behind after the macOS probe.** Expected: the machine is as it was. Task 4 ends with a cleanup step and a `security find-generic-password` check that returns "not found".
3. **A public tunnel URL left open onto a local Portal.** Expected: the Portal holds scratch data only (no `--seed-demo`), and the tunnel is stopped before the task ends. Task 6 verifies the URL no longer answers.
4. **The tunnel drops in the middle of an edit.** Expected: the edit is resent when the link returns, nothing is lost. Task 6 pauses the connector mid-exchange, and separately restarts it to see whether the public address survives.
5. **A second product is launched while the first holds the profile.** Expected: the second hands off instead of failing. Today it fails with "This Mini profile is already in use by another Host" (`crates/mini-host/src/lib.rs:412`). Task 4 records what the user sees; Task 7 defines the handoff request.

---

## File Structure

| File | Responsibility | Kept |
|---|---|---|
| `docs/superpowers/specs/2026-12-11-standalone-phase0-findings.md` | One section per task: question, method, result, decision | yes |
| `crates/mini-host/tests/host.rs` | One new characterization test (dormant app) | yes |
| `tools/portal-drill/alone.py` | Boots a fresh profile with exactly one app and reports gaps | yes |
| `tools/portal-drill/tunnel_collab.py` | Two hosts collaborate through a local Portal behind a quick tunnel | yes |
| `ui/shell/src/frame/embedSpike.ts` | Dev-only hook that places one app's frame over a rectangle in another | no |
| `apps/agent/src/ui/WatchSpike.tsx` | Placeholder rectangle in the Agent run view | no |

Findings file section template, used by every task:

```markdown
## N. <question>
- Method: <what was run>
- Result: <what happened, with file:line or command output>
- Decision: <go | go with change | no-go> — <one line>
- Changes to the spec: <none | exact section and new text>
```

---

### Task 1: Dormant apps stay visible to the shell

Answers: can an app be present but not launchable, and can the shell still get a frame token for it (which the hidden mount needs)?

**Files:**
- Modify: `crates/mini-host/tests/host.rs` (add one test after `one_row_per_app_with_every_install_scope`)
- Create: `docs/superpowers/specs/2026-12-11-standalone-phase0-findings.md`

**Interfaces:**
- Consumes: the harness already in `host.rs`: `start(false) -> T`, `T::install(&pkg, scope, accept)`, `T::get`, `T::post`, `t.shell`, `t.pkgs`, `simple_pkg(dir, id, extra_caps)`.
- Produces: findings section 1, with the exact status and error code the host gives the shell when it asks for a frame token for a disabled app. Phase 1's `activation` column and "consent required" result are designed against it.

- [ ] **Step 1: Create the worktree and the findings file** with the title, the spec path, and the section template above.

```bash
git worktree add ../mini-platform-spike-phase0 -b spike/standalone-phase0 eng/architecture-hardening
```

- [ ] **Step 2: Write the test**

```rust
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn disabled_app_stays_listed_and_its_token_request_is_pinned() {
    let t = start(false).await;
    let pkg = simple_pkg(&t.pkgs, "dev.test.dormant", json!([]));
    t.install(&pkg, json!({ "kind": "user" }), &[]).await;
    let (st, _) = t.post("/api/v1/apps/dev.test.dormant/disable", &t.shell, json!({})).await;
    assert_eq!(st, 200);

    let (st, apps) = t.get("/api/v1/apps", &t.shell).await;
    assert_eq!(st, 200);
    let row = apps.as_array().unwrap().iter().find(|a| a["id"] == "dev.test.dormant").expect("disabled app is still listed");
    assert_eq!(row["enabled"], false);
    assert_eq!(row["manifest"]["entry"]["ui"], "ui/index.html");
    assert_eq!(row["manifest"]["views"][0]["id"], "main");

    // The hidden mount needs a frame token. Can the shell get one for a disabled app?
    let (st, r) = t.post("/api/v1/apps/dev.test.dormant/token", &t.shell, json!({ "instance": "i1" })).await;
    println!("DORMANT_TOKEN {st} {}", r["error"]["code"]);
}
```

- [ ] **Step 3: Run it**

Run: `cargo test -p mini-host --test host disabled_app_stays_listed -- --nocapture`
Expected: either PASS with a `DORMANT_TOKEN <status> <code>` line, or a failing assertion. A failure on the list assertions is itself the finding (the shell cannot see dormant apps) and is recorded, not "fixed".

- [ ] **Step 4: Pin what was observed.** Replace the `println!` with `assert_eq!` on the status and error code that were printed. If a list assertion failed, change it to assert the observed shape and say so in the findings.

- [ ] **Step 5: Re-run, then write findings section 1.** Include: whether the row is listed, the fields present, the refusal status and code, and `ui/shell/src/state/store.ts:281-283` (the launcher already hides rows that are not enabled).

- [ ] **Step 6: Commit**

```bash
git add crates/mini-host/tests/host.rs docs/superpowers/specs/2026-12-11-standalone-phase0-findings.md
git commit -m "test(host): pin how a disabled app is listed and refused"
```

---

### Task 2: Browser's agent actions run without the Browser ever being shown

Answers: does the Browser need a "headless" entry of its own, or does the hidden mount already serve agent actions? Also sizes the action set and the `pages.ts` seam.

**Files:**
- Modify: `docs/superpowers/specs/2026-12-11-standalone-phase0-findings.md`

**Interfaces:**
- Consumes: a desktop dev build; `POST /api/v1/actions/invoke` (`{ "action": <id>, "input": {…} }`); the shell's hidden mount (`ui/shell/src/frame/uiInvoke.ts:90-103`).
- Produces: findings section 2 with (a) a pass/fail per action below, (b) the capability action list, (c) the seam size. Phase 1's manifest `exports` for the Browser is copied from (b).

- [ ] **Step 1: Start a desktop dev build on a scratch profile** with only `dev.mini.browser` and `dev.mini.agent` installed. Do not open the Browser view at any point.

- [ ] **Step 2: Invoke, in order, through `/api/v1/actions/invoke` with the shell token:** `browser.open.v1` (`{"url":"https://example.com"}`), `browser.read.v1`, `browser.snapshot.v1`, `browser.click.v1` on the page's one link, `browser.screenshot.v1`, `browser.tabs.list.v1`. Record status, time taken, and whether a Browser view appeared on screen.

Expected: every call returns 200 and no Browser view becomes visible. A timeout with "did not start in time" (`uiInvoke.ts:95-98`) is a fail for that action.

- [ ] **Step 3: Open the Browser view afterwards.** Record whether the tab created in step 2 is present with its history entry.

- [ ] **Step 4: Classify the 28 action ids in `apps/browser/manifest.json`** into three lists in the findings: capability (what another app may call), app-only (meaningless without the Browser's own UI, such as `browser.widget.tabs.v1`), and undecided with the reason.

- [ ] **Step 5: Size the seam.** For each import in `apps/browser/src/agent.ts:3-22`, record whether the module it names imports anything under `apps/browser/src/ui/`. List the modules that do. That list is the seam; record its length and the functions crossing it.

- [ ] **Step 6: Write findings section 2 and commit** with message `docs: phase 0 finding on Browser actions without its UI`.

---

### Task 3: A Browser page can be shown inside the Agent's view

Answers: can the shell place a provider-owned native page inside a rectangle that belongs to another app, and what happens on pop-out? Prototype; not merged.

**Files:**
- Create: `ui/shell/src/frame/embedSpike.ts`
- Create: `apps/agent/src/ui/WatchSpike.tsx`
- Modify: `docs/superpowers/specs/2026-12-11-standalone-phase0-findings.md`

**Interfaces:**
- Consumes: the shell's frame mounting used by `mountHidden` in `ui/shell/src/frame/uiInvoke.ts`; the Browser's own `wv.setBounds` (`apps/browser/src/webview.ts`); `mini.occlude` (`sdk/js/src/occlude.ts`).
- Produces: `window.__embedSpike(providerAppId: string, viewId: string, rect: { x: number; y: number; width: number; height: number }): Promise<{ frameId: string }>` in dev builds only, and findings section 3.

- [ ] **Step 1: Add `__embedSpike`** in `embedSpike.ts`. It mounts the provider's view as a normal shell frame (so it gets the bridge and a token), positioned absolutely at `rect` above the active frame, with no shell chrome around it. Register it from the shell entry only when `import.meta.env.DEV`.

- [ ] **Step 2: Add `WatchSpike`**, a fixed 640×400 placeholder in the Agent run view that reports its screen rectangle to the console as JSON on mount and on resize.

- [ ] **Step 3: Run the four experiments** on a scratch profile, each after a fresh `browser.open.v1` from Task 2:

| # | Action | Pass means |
|---|---|---|
| E1 | Call `__embedSpike("dev.mini.browser", "main", <rect from WatchSpike>)` | The live page is drawn inside the placeholder, aligned to within 2 px |
| E2 | Resize the window and scroll the Agent view | The page follows the placeholder |
| E3 | Open an Agent menu over the placeholder | The menu is visible above the page once `mini.occlude` is called; record what happens without it |
| E4 | Pop the Agent view out into its own window | Record exactly what happens to the page (`crates/mini-desktop/src/cap.rs` returns `adopted: false` with reason `cross_window` for a cross-window adopt) |

- [ ] **Step 4: Record whether the embedded frame showed the Browser's full UI or could be limited to the page.** State what the Browser needs to render page-plus-control-bar only (a view parameter, a second view id, or a separate entry).

- [ ] **Step 5: Write findings section 3** with a screenshot path for each experiment, then commit the prototype to the spike branch with message `spike: embed a provider frame over a consumer rectangle (not for merge)`.

---

### Task 4: Two branded bundles, one profile, on macOS

Answers owner question 3: can products be branded as separate apps while being the same app to the keychain and to OS permissions?

**Files:**
- Modify: `docs/superpowers/specs/2026-12-11-standalone-phase0-findings.md`
- Temporary, never committed: the `name` and `bundle-id` keys under `[package.metadata.mini-release]` in `crates/mini/Cargo.toml` (read by `meta` in `scripts/package-common.sh:48-51`, used at `scripts/package-macos.sh:59,117`).

**Interfaces:**
- Consumes: `scripts/package-macos.sh`; the documented keychain behaviour in `crates/mini-seal/src/osstore/macos.rs:12-24` (the item trusts the creating application; with the self-signed identity the requirement is `identifier "dev.mini.Mini" and certificate leaf = H"…"`).
- Produces: findings section 4 with one row per experiment and the chosen packaging: **same-identifier bundles**, **launcher over a shared core**, or **per-product identities**.

Three bundles from one build of the binary:

| Bundle | Display name | `CFBundleIdentifier` | Signing identifier |
|---|---|---|---|
| A | Spike Workspace | `dev.mini.Mini` | `dev.mini.Mini` |
| B | Spike Browser | `dev.mini.spike.browser` | `dev.mini.spike.browser` |
| C | Spike Browser | `dev.mini.spike.browser` | `dev.mini.Mini` (re-signed with `codesign --force --identifier dev.mini.Mini` and the same self-signed certificate) |

- [ ] **Step 1: Confirm the scratch profile.** `export MINI_HOME="$(mktemp -d)/spike-home"`; confirm `echo "$MINI_HOME"` is not the default data dir. Stop here if it is.

- [ ] **Step 2: Build the three bundles** and print each one's requirement with `codesign -d -r- <bundle>`. Record the three lines.

- [ ] **Step 3: Run the experiments,** launching each bundle with the same `MINI_HOME`, one at a time unless stated. Record for each: prompt shown or not, the exact app name in the prompt, and the result after choosing the listed button.

| # | Sequence | Question |
|---|---|---|
| K1 | A creates the profile; quit; launch B | Does the keychain prompt appear? (Expected yes.) |
| K2 | In K1's prompt choose Always Allow; quit; launch B again; then A | Is the prompt gone for both? |
| K3 | Fresh profile; A creates it; quit; launch C | Does the keychain prompt appear? (Hoped: no.) |
| K4 | In K1's prompt choose Deny | What does B show? Is it recoverable without deleting data? |
| P1 | From C, start anything that asks for the microphone | Which name is in the prompt? Does A have to ask again afterwards? |
| N1 | From C, trigger a notification | Which name and icon does Notification Centre show? |
| D1 | Launch A, then C while A runs | What does the user see for C? Which Dock icon owns the window? |
| G1 | Download C's zip through a browser and open it | What does Gatekeeper say, compared with A's? |

- [ ] **Step 4: Apply the decision rule and record it.**
  - K3 shows no prompt, and P1 and N1 show "Spike Browser": choose **same-identifier bundles**. This is the simplest form of "separate branding, same app".
  - K3 prompts, or P1/N1 show the wrong name: build variant D — bundle B's executable is a 20-line launcher that starts A's binary from A's bundle and exits — and re-run K3, P1, N1, D1 once. If D passes, choose **launcher over a shared core**.
  - Neither passes: choose **per-product identities** and record the prompts users will meet.

- [ ] **Step 5: Clean up and verify.** Delete the three bundles and the scratch profile. Run `security find-generic-password -s dev.mini.Mini.seal -a <account printed in the host log for the scratch profile>`; expected: "could not be found". Run `git status --short crates/mini/Cargo.toml`; expected: no output.

- [ ] **Step 6: Write findings section 4** (the experiment table filled in, the decision, and the text of every prompt seen) and commit with message `docs: phase 0 finding on macOS identity for branded bundles`.

---

### Task 5: Each focal app boots alone

Answers: what breaks when Browser, Agent or Canvas is the only app installed?

**Files:**
- Create: `tools/portal-drill/alone.py`
- Modify: `docs/superpowers/specs/2026-12-11-standalone-phase0-findings.md`

**Interfaces:**
- Consumes: `tools/portal-drill/scratch.py` (`check_scratch`, `prepare`) and the boot-and-call pattern of `tools/portal-drill/solo.py`; install body `{"source": {"kind": "catalog", "from": "local", "packageId": <id>}, "scope": {"kind": "user"}}` then `/apps/install/confirm` (`solo.py:73-75`).
- Produces: `alone.py SCRATCH BINARY APP_ID` → exit 0 and a line `ALONE <app_id> apps=<n> actions_declared=<n> actions_listed=<n> missing=<comma-separated action ids>`; exit 2 with a message when `SCRATCH` fails `check_scratch`. Findings section 5.

The three manifests declare no `consumes` or `provides`, so the host cannot report what each app needs. Dependencies on siblings are app ids written into the source; Step 4 covers those by hand.

- [ ] **Step 1: Write `alone.py`.** It prepares `SCRATCH/alone-home`, starts `BINARY serve --port 7426` with `MINI_HOME` set to it, installs exactly `APP_ID` from the local catalogue, then checks:
  1. `GET /api/v1/apps` lists exactly one app, enabled (`apps=1`).
  2. Every action id in that row's `manifest.actions` is listed by `GET /api/v1/actions`; the ones that are not go into `missing`.
  It stops the host in a `finally` block.

- [ ] **Step 2: Check the guard.** Run `python3 tools/portal-drill/alone.py / target/debug/mini dev.mini.browser`. Expected: exit 2, no host started.

- [ ] **Step 3: Run it for the three apps.**

```bash
S=$(mktemp -d)
for app in dev.mini.browser dev.mini.agent dev.mini.canvas; do python3 tools/portal-drill/alone.py "$S" target/debug/mini "$app"; done
```

Expected: three `ALONE` lines. A non-empty `missing=` is a finding, not a failure.

- [ ] **Step 4: Sibling pass.** For each of the three, list the other apps its source names:

```bash
for a in browser agent canvas; do echo "-- $a"; grep -rhoE "dev\.mini\.[a-z.]+" apps/$a/src --include=*.ts --include=*.tsx | grep -v "dev.mini.$a" | sort | uniq -c | sort -rn; done
```

Expected today: Browser names `dev.mini.engine.chromium`, `dev.mini.engine.webkit`, `dev.mini.editor`, `dev.mini.recipes`, `dev.mini.agent`; Agent names `dev.mini.recipes`, `dev.mini.capital`, `dev.mini.browser`, `dev.mini.voice`, `dev.mini.terminal`, `dev.mini.teamforum`, `dev.mini.teamboard`, `dev.mini.editor`; Canvas names none. Then open the app's view in a desktop dev build on the `alone.py` profile, use the feature behind each named sibling once, and record for each: what the user sees with the sibling absent (nothing, a clear message, or an error), with the `file:line` of the reference.

- [ ] **Step 5: Write findings section 5 and commit**

```bash
git add tools/portal-drill/alone.py docs/superpowers/specs/2026-12-11-standalone-phase0-findings.md
git commit -m "test(drill): boot a profile with exactly one app"
```

---

### Task 6: Two people edit through a local Portal behind a free tunnel

Answers: does live collaboration work in the tunnel's free mode, which carries no server-sent events?

**Files:**
- Create: `tools/portal-drill/tunnel_collab.py`
- Modify: `docs/superpowers/specs/2026-12-11-standalone-phase0-findings.md`

**Interfaces:**
- Consumes, on the host (`crates/mini-host/src/api.rs`): `POST /api/v1/portal/local/start` (handler `local_portal_start`, line 116; options `listen`, `dataDir`, `seedDemo` from `local_portal.rs:19-23`), `GET /api/v1/portal/local` (line 115), `POST /api/v1/accounts` (handler `connect_account`, line 43), the Portal proxy `/api/v1/portal/{account}/{*path}` (line 46), and the collab routes `GET /api/v1/collab/{scope_kind}/{scope_id}/{room}` and `POST …/{action}` (lines 47-48). On the Portal (`crates/mini-portal/src/http.rs`): `POST /orgs/{org}/invites` (line 392) and `POST /invites/accept` (line 397). Read each handler for its body. A new Portal prints a one-time `Setup code:` that the first account must enter. The connector binary is found the way `ensure_cloudflared` does (`crates/mini-relay/src/bootstrap.rs:18`, search paths at lines 48-50). Boot pattern and scratch guard as in `tools/portal-drill/solo.py`.
- Already known: the host falls back to polling when a Portal answers without server-sent events (`crates/mini-host/tests/portal_sse_sync.rs`, test `json_only_portal_automatically_uses_the_poll_fallback`). This task measures that path over a real tunnel.
- Produces: `tunnel_collab.py SCRATCH BINARY CLOUDFLARED` → a line `TUNNEL_COLLAB ops_delivered=<n>/<n> median_ms=<m> max_ms=<m> resent_after_pause=<yes|no> sse=<yes|no> address_changed_on_restart=<yes|no>`. Findings section 6.

- [ ] **Step 1: Write `tunnel_collab.py`.** In order:
  1. Start two hosts with separate `MINI_HOME` under `SCRATCH` on ports 7427 and 7428.
  2. On host A, start the local Portal through `POST /api/v1/portal/local/start` with `dataDir` under A's profile and no `seedDemo`; read its loopback address from `GET /api/v1/portal/local`.
  3. Start `CLOUDFLARED tunnel --url <that loopback address>` and read the public `https://…trycloudflare.com` address from its output.
  4. Host A connects an account to the Portal by the loopback address, enters the setup code, creates an org and an invite. Host B connects by the **public** address and accepts the invite.
  5. A posts 20 ops to room `spike` in the org scope, one second apart; B reads the room and records the arrival time of each.
  6. After op 10, pause the connector for 15 seconds (`SIGSTOP`, then `SIGCONT`) while A posts ops 11–15. The public address stays the same across a pause.
  7. After op 20, stop the connector and start it again; record whether the public address changed and whether B still receives a 21st op.
  8. Print the result line. Stop the connector, the Portal (`POST /api/v1/portal/local/stop`) and both hosts in a `finally` block.

- [ ] **Step 2: Run it** with `python3 tools/portal-drill/tunnel_collab.py "$(mktemp -d)" target/debug/mini "$(command -v cloudflared)"`.

Expected: `ops_delivered=20/20` and `resent_after_pause=yes`. `address_changed_on_restart=yes` is likely in free mode and means a join link dies whenever the sharer restarts; record it either way. Any other result is recorded as is.

- [ ] **Step 3: Verify the tunnel is closed.** `curl -s -o /dev/null -w '%{http_code}' <public address>/` after the script exits. Expected: not `200`.

- [ ] **Step 4: Record three facts found on the way:** which sync path host B used (`sse=` in the result line); what address the invite link carried, given that `local_portal.rs:168-177` starts the Portal without `--public-url`; and whether the connector had to be installed by hand or was found by the search paths.

- [ ] **Step 5: Write findings section 6 and commit**

```bash
git add tools/portal-drill/tunnel_collab.py docs/superpowers/specs/2026-12-11-standalone-phase0-findings.md
git commit -m "test(drill): collaborate through a local portal behind a quick tunnel"
```

---

### Task 7: What a second launch sends to the running host

Answers: what must be added so that launching a second product opens it in the running host?

**Files:**
- Modify: `docs/superpowers/specs/2026-12-11-standalone-phase0-findings.md`

**Interfaces:**
- Consumes: `ProfileLock::acquire` (`crates/mini-host/src/lib.rs:403-415`), `read_runtime` and the `runtime.json` contents (`lib.rs:812-826`), `open_requests()` (`crates/mini-host/src/background.rs:243`) and its consumer (`crates/mini-desktop/src/bgrun.rs:68`).
- Produces: findings section 7, containing the request shape phase 1 will implement:

```rust
pub struct OpenRequest { pub edition: String, pub target: Option<OpenTarget> }
pub enum OpenTarget { Url(String), File(std::path::PathBuf) }
```

- [ ] **Step 1: Trace the current path** from a second process start to the running window coming forward. Record each hop as `file:line`, what `open_requests()` carries today (it is a `broadcast::Receiver<()>`: no payload), and how the second process authenticates.

- [ ] **Step 2: Record the `runtime.json` fields** and whether any of them is a protocol or build version a second, older binary could check.

- [ ] **Step 3: Write findings section 7:** the hops, the missing pieces (payload, version check), and the `OpenRequest` shape above with where it would be sent and received. Commit with message `docs: phase 0 finding on second-launch handoff`.

---

### Task 8: Decisions and spec update

**Files:**
- Modify: `docs/superpowers/specs/2026-12-11-standalone-phase0-findings.md`
- Modify: `docs/superpowers/specs/2026-12-11-standalone-products-design.md`

**Interfaces:**
- Consumes: findings sections 1–7.
- Produces: a summary table at the top of the findings file, and a spec whose "Risks and open items" and "Phases" sections match what was found.

- [ ] **Step 1: Add the summary table** to the top of the findings file: one row per task with columns Question, Answer, Decision, Effect on phase 1.

- [ ] **Step 2: Update the spec.** For each finding with "Changes to the spec" other than none, make that edit. Replace the "OS identity (open, settled by the phase 0 spike)" item with the packaging chosen in Task 4. Move anything in "Not verified in code" that is now verified into "Constraints found in the code", with its `file:line`.

- [ ] **Step 3: Check every decision has an owner.** Any decision that is a product or business choice, not an engineering one, goes into a short "For the owner" list at the top of the findings file, each with a recommendation.

- [ ] **Step 4: Run the gates** for everything merged from this branch:

```bash
cargo test -p mini-host --test host disabled_app_stays_listed
cargo clippy -p mini-host
pnpm lint
```

Expected: test passes, no new clippy or lint findings.

- [ ] **Step 5: Commit** with message `docs: phase 0 decisions for standalone products`, and stop. Phase 1 is planned only after the owner has read the findings.
