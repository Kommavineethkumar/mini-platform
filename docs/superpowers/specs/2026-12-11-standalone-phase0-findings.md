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
