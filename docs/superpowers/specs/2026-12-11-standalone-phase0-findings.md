# Standalone single-app products — phase 0 findings

Spec: `docs/superpowers/specs/2026-12-11-standalone-products-design.md`
Plan: `docs/superpowers/plans/2026-12-11-standalone-products-phase-0.md`

All `file:line` references are to branch `spike/standalone-phase0`, cut from commit `9177d8935`.
Line numbers in the main checkout differ while its in-flight refactor is uncommitted.

Each section follows this shape:

```markdown
## N. <question>
- Method: <what was run>
- Result: <what happened, with file:line or command output>
- Decision: <go | go with change | no-go> — <one line>
- Changes to the spec: <none | exact section and new text>
```

## 1. Can an app be present but not launchable, and where does "consent required" hook in?

- Method: new host test `disabled_app_stays_listed_and_its_token_request_is_pinned`
  (`crates/mini-host/tests/host.rs`). It installs a one-view package, turns it off with
  `POST /api/v1/apps/{id}/disable`, reads `GET /api/v1/apps` as the shell, then asks for a frame token with
  `POST /api/v1/apps/{id}/token`. Run with
  `cargo test -p mini-host --test host disabled_app_stays_listed -- --nocapture`: 1 passed.
- Result:
  - The turned-off app is still listed for the shell, with `enabled: false` and its full manifest
    (`manifest.entry.ui` and `manifest.views[0].id` both asserted). `list_apps` returns every row and only trims
    fields for overview readers (`crates/mini-host/src/api.rs:660-674`).
  - The launcher already hides it: `launchable` keeps only rows with `a.enabled`
    (`ui/shell/src/state/store.ts:281-283`).
  - The shell cannot get a frame token for it: `403`, code `forbidden`, message
    `"dev.test.dormant is turned off."` (`crates/mini-host/src/api.rs:953-955`).
  - Its actions do not run either: `find_action` skips apps that are not enabled
    (`crates/mini-host/src/dispatch.rs:914-916`). Read in code, not exercised by the test.
- Decision: go with change — today's `enabled: false` is "off", not "capability only". It keeps the row and the
  manifest visible, but it refuses both the frame token and every action, so it cannot carry the dormant state.
  Phase 1 needs the separate `activation` value the spec already describes, with `enabled` left meaning what it
  means today.
- Changes to the spec: section 6 "Capability and UI sharing", add after the sentence that introduces the
  activation column: "Activation is a new field beside `enabled`, not a reuse of it. A package that is turned off
  is refused a frame token (`api.rs:953`) and its actions are skipped (`dispatch.rs:914`). A capability-level
  package stays `enabled: true`; the launcher filter (`store.ts:283`) and the Library add an activation check, and
  the two host checks stay as they are." The "consent required" result hooks in at `find_action`
  (`dispatch.rs:911`), which is where a provider is chosen for an action id and where a dormant provider would
  be found.

## 7. What must be added so that launching a second product opens it in the running host?

- Method: read the code path from a second process start to the running window, at this branch's commit. Nothing
  was run; the lock refusal itself is covered by the existing test
  `one_host_owns_a_profile_through_shutdown` (`crates/mini-host/tests/profile_lock.rs:4-10`).
- Result:
  - **The sending half does not exist.** A second desktop process goes `main` → `desktop()`
    (`crates/mini/src/main.rs:265-271`) → `builder.build()` (`crates/mini-desktop/src/app.rs:371`) →
    `ProfileLock::acquire` (`crates/mini-host/src/lib.rs:243`, `388-394`), which fails with
    "This Mini profile is already in use by another Host". `main` prints that and exits with status 1
    (`crates/mini/src/main.rs:88-92`). Nothing in the repository calls `POST /api/v1/background/open`; the only
    mentions are its route, its module comment and `docs/HOST_API.md:207`, which describes it as "what a second
    launch does".
  - **The receiving half exists.** `POST /api/v1/background/open` (`crates/mini-host/src/background.rs:312`,
    handler `324-328`) → `request_open` (`248-250`) → a `broadcast` channel of `()` → `open_requests`
    (`243-245`) → the desktop watcher (`crates/mini-desktop/src/bgrun.rs:67`, `91-94`) →
    `UserEvent::OpenRequest` (`crates/mini-desktop/src/app.rs:237`, handled at `1056`) → `bgrt.open`
    (`bgrun.rs:195-198`), which shows the Dock icon and focuses the main window.
  - **It carries no payload.** The channel type is `()`, so the running host learns only "show a window": not
    which product asked, and no link or file to open.
  - **macOS, same bundle:** opening the same app again does not start a second process; the running one gets
    `Event::Reopen` (`app.rs:1059-1062`). A second bundle with its own id is a separate app to the OS, so it
    does start a second process and reaches the lock.
  - **How a second process can authenticate:** `runtime.json` in the profile folder holds `port`, `pid`,
    `shellToken` and `cliToken` (`lib.rs:769-770`, read by `read_runtime` at `804-808`). The file is written
    with mode `0600` (`lib.rs:776-789`) and removed on shutdown (`lib.rs:621`). The CLI already uses it this way
    (`crates/mini/src/main.rs:476-482`), and the open route accepts the CLI token (`need_sc`,
    `crates/mini-host/src/auth.rs:51-57`).
  - **Version check:** `runtime.json` has no version, build or edition field. `GET /api/v1/status` returns
    `version`, `api` (`HOST_API_VERSION`) and `shellBuild` (`crates/mini-host/src/api.rs:186-197`), so a second
    binary can compare versions over HTTP before it hands off. `RuntimeInfo` does not reject unknown fields
    (`lib.rs:794-802`), so adding fields to the file does not break an older reader.
- Decision: go with change. The handoff is new work on the sending side and a payload change on the receiving
  side, not an extension of something a second launch already does. It is small: the route, the channel, the
  event and the window-focus call are all in place.
- What phase 1 adds:
  1. On the lock error, the second process reads `runtime.json`, calls `GET /api/v1/status` with the CLI token,
     and refuses with a clear message if `api` differs from its own `HOST_API_VERSION`.
  2. It then sends `POST /api/v1/background/open` with this body, and exits 0:

     ```rust
     pub struct OpenRequest { pub edition: String, pub target: Option<OpenTarget> }
     pub enum OpenTarget { Url(String), File(std::path::PathBuf) }
     ```

  3. The channel in `background.rs` changes from `()` to `OpenRequest`; `UserEvent::OpenRequest` carries it;
     `bgrt.open` uses `edition` to pick which window to bring forward and passes `target` to that product's app.
     An empty body keeps today's meaning (show the main window), so the CLI and older callers still work.
  4. The lock is taken at `lib.rs:243` and `runtime.json` is written later, at `lib.rs:508`. A second process that
     starts in that gap finds the lock held and no file, so it must retry the read for a short time before it
     reports an error.
- Not settled here: no URL scheme or file type is registered in `scripts/` or `packaging/` (searched for
  `CFBundleURLTypes` and `CFBundleDocumentTypes`: no matches), so nothing delivers a `target` from the OS yet.
  Task 4 records what the person sees when two bundles are started.
- Changes to the spec, two places:
  - "Constraints found in the code", the line "A second launch hands off to the running host, but the handoff
    carries no open request." becomes: "The running host accepts an open request
    (`POST /api/v1/background/open`) that carries no payload, but no second launch sends one: a second process
    exits with a profile-in-use error."
  - Section 5 "Journeys", item 6 "Two products, one machine", the sentence "This extends the existing handoff,
    which today only brings the window forward." becomes: "The receiving side of this exists and today only
    brings the window forward. The sending side is new in phase 1, with a version check against
    `GET /api/v1/status` and a payload naming the edition and an optional link or file."
