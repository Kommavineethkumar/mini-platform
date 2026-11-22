# Prompt 4 — independent Mini app release pilot (2026-11-22)

**Result: the lifecycle works and is repeatable on the one host version that exists (0.1.1-beta.1, macOS arm64).** Install, upgrade in place, rollback, a refused bad upgrade and a reviewed permission upgrade all keep data, settings and placement. A live neighbouring Terminal session and the host process were never restarted. **One release blocker:** uninstall does not stop work the package started. A process the app spawned keeps running after its app is gone. Stop does end it. There are also three contract gaps: no upper version bound, no migration contract, and no package signature.

Nothing was published. Everything ran against a throwaway `MINI_HOME` and a throwaway `mini portal` on 127.0.0.1. Both were deleted at the end of every run. The real `~/Library/Application Support/Mini` profile was never touched, and the scenario refuses to run against it.

## How to repeat

```sh
pnpm --dir apps/notes build && pnpm --dir apps/terminal build
node tools/pack-apps.mjs --apps notes,terminal --out /tmp/mini-pkgs        # keeps packages/catalog.json as committed
MINI_LOCAL_PACKAGES=/tmp/mini-pkgs MINI_SHELL_DIST=<dir with index.html> cargo build -p mini --no-default-features
node tools/app-release-pilot.mjs --scratch /tmp/mini-release-pilot --bin target/debug/mini        # existing pilot: 28 checks
node tools/e2e/app-release.e2e.mjs --binary target/debug/mini --evidence out.json                # new scenario: 56 checks + 3 GAP probes
```

- **Pilot app:** Notes (`apps/notes`), repackaged as the third-party app `com.pilot.notes` from publisher `pilot`. First-party `dev.mini.*` ids never come from a portal, so a third-party id is the only realistic release path.
  - Notes was chosen because its state is easy to inspect: notes in `storage.kv` and a settings object.
  - It has headless actions (`notes.create.v1`, `notes.list.v1`).
  - It already has unit and browser tests.
- **What changes between versions:** each version is built from the same `dist/`. Only the manifest changes, plus one emptied file for the broken version. No host rebuild happens between versions.
- **Results file:** [prompt-04-app-release-evidence-2026-11-22.json](prompt-04-app-release-evidence-2026-11-22.json) is the scenario's own output from the run recorded here.
- **Repeatability:** the scenario passed 56/56 on four runs in a row, and the existing pilot passed 28/28. A known gap prints as a `GAP` line and does not fail the run. If the host's behaviour on a gap changes, the line prints as `CHANGED` so this page gets updated.

## Lifecycle steps (`tools/e2e/app-release.e2e.mjs`)

| Step | What was checked | Result |
|---|---|---|
| Trust | Install with a wrong catalog checksum is refused (409) | pass |
| Install 1.0.0 | Permission review lists `host.pty`; confirmed with `host.pty` allowed | pass |
| Headless action | `mini call notes.create.v1` works with no UI open | pass |
| Upgrade 1.0.0 → 1.1.0 | Offered by `/updates`, installed in place with no review (no permission added), put on probation | pass |
| Survives upgrade | Notes, the `sort` setting, and the saved layout (pilot pane beside the Terminal pane) | pass |
| Rollback | The shell reports a failed start while on probation → 1.0.0 is back, grants are restored, history says `rolled-back`. The note 1.1.0 wrote is still readable by 1.0.0 | pass |
| Failed verification | 1.2.0 with an empty `worker.js` passes the archive check, fails the start check, and is refused (`update_failed`). 1.0.0 still runs | pass |
| Upgrade that adds a permission | 1.3.0 adds `net.fetch` → the update opens a review and installs nothing until it is confirmed. After confirming, `host.pty` is still allowed and `net.fetch` is denied | pass |
| Package-owned work | A PTY spawned by the pilot app is killed by `POST /apps/{id}/stop`. The Terminal's PTY is untouched | pass |
| Uninstall (keep data) | The app's actions and app token stop working. Reinstalling 1.0.0 brings the notes back. Uninstalling with purge works | pass |
| Uninstall stops owned work | A PTY spawned by the pilot app is **still running** after uninstall | **GAP** |
| Neighbour | The Terminal's install record, its PTY session id and its process id are unchanged across all of the above | pass |
| Host | Same host process throughout. No restart and no rebuild | pass |

The existing `tools/app-release-pilot.mjs` adds three refusals, all passing:
- a file with `minHost` 99.0.0;
- a reserved `dev.mini.*` id from a file;
- a truncated archive.

## Compatibility matrix

The host under test is `mini 0.1.1-beta.1`: a debug build without the window, on macOS 27.2, arm64. It is the only host version in the repository, so the matrix varies the package's declared range instead of the host.

| Package declares | Installs on 0.1.1-beta.1 | Note |
|---|---|---|
| no `minHost` | yes | |
| `minHost` 0.1.0 | yes | |
| `minHost` 0.1.1-beta.1 (equal) | yes | |
| `minHost` 0.1.1 | **no** ("needs Mini 0.1.1 or newer") | Correct semver: a beta comes before its final release. Authors who target "0.1.1" lock out beta testers |
| `minHost` 99.0.0 | no | |
| `maxHost` 0.1.0 (not a manifest field) | **yes, silently** | There is no upper bound or API range. `KNOWN_FIELDS` (`crates/mini-contract/src/schema.rs:15`) only makes `mini app check` warn |
| Same version, different publisher or source | refused | `begin_update`, `crates/mini-host/src/updates.rs:454` |
| Version not newer than the installed one | refused | same function |

| Platform | Status |
|---|---|
| macOS arm64, headless debug host | **run** (this page) |
| macOS desktop app (wry/tao), release, signed | not run. The Update button (`frame/UpdateButton.tsx`) and the shell's own `/started` report were not driven. The scenario makes the shell's call itself |
| Windows, Linux | not run. Assumed to behave the same: the lifecycle code is platform-neutral Rust. PTY ownership on Windows (ConPTY) is the part most likely to differ |
| Older or newer host builds | none exist to test against |

## Rollback result

Rollback works without a rebuild or a host restart:
- `POST /apps/{id}/started {ok:false}` during the 24-hour probation brings back the previous files, the install record and the grants (`updates.rs:716`).
- Data is not rolled back. It is shared by app id, which is why the note written by 1.1.0 is still there under 1.0.0.

A broken package never gets that far. The start check before going live (`apps.rs`, `finish_install_with`) refuses it and leaves the old version exactly as it was.

## Gaps, ranked

1. **Uninstall leaves package-owned work running. This is a release blocker for independent app releases.**
   - `apps::uninstall` (`crates/mini-host/src/apps.rs:1039`) deletes tokens and sessions. It never calls what `stop_app` (`apps.rs:1094`) does: `worker.stop`, `pty.kill_owned`, cancelling pending UI calls and expiring questions.
   - The scenario's GAP probe proves a PTY started by the app outlives it.
   - Fix: run the `stop_app` teardown inside `uninstall`. Then turn the probe into a check.
2. **No upper version bound or host-API range.**
   - Only `minHost` exists. A package cannot say "not on Mini 2", and an unknown `maxHost` key is ignored at install.
   - Decide whether there should be a `hostApi` range, and whether unknown fields should be refused at install for third-party packages.
3. **No migration contract.**
   - The host neither runs nor records data migrations.
   - Rollback keeps the old code but not old data. A version that changes its storage shape cannot be safely rolled back unless the older version can read the newer data.
   - The pilot proves the safe case only: two versions with the same storage shape.
   - Needs one of: a `migrations` field with down steps, a snapshot of the app's namespace on update, or a rule written into CONTRACT.md that apps must stay forward-compatible for one version.
4. **Package trust is a checksum, not a signature.**
   - A portal install is checked against the catalog's sha256, the publisher id and the source the app came from, and the reserved namespace is enforced.
   - An install from a file has no checksum at all.
   - Signed packages (the CDN catalogue, DIST1–DIST3, noted at `apps.rs:530`) are not built. Prompt 48 signs catalog *bundles* for a private portal, not individual packages.
5. **Not exercised:**
   - the 24-hour probation running out (`finalise`);
   - the `auto-safe` update policy;
   - the org's version pins.

   They are covered by unit tests in `updates.rs` only.
