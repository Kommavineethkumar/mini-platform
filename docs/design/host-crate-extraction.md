# Host crate extraction (design)

Date: 2026-12-06. Status: proposal, not started. Branch of record: `eng/architecture-hardening`.

## Goal

`mini-host` is ~78k LOC in one crate, with three large subsystems that read like separate products:

| Subsystem | LOC | What it is |
| --- | --- | --- |
| `src/engines` | 13,121 | Browser engines (CONTRACT § 3.6): system engine + downloadable engine packs behind one `host.webview` op set; registry, artifact downloads, switching, lifecycle |
| `src/relay` | 12,321 | Host-owned relay service: one multiplexed WebSocket link between a Mini client and server; devices, DNS, credentials |
| `src/environments` | 8,638 | Remote environments: records per environment in the profile, device credential in the OS keystore |

Extracting them into workspace crates (`mini-engines`, `mini-relay`, `mini-environments`) would make the dependency direction enforceable by Cargo instead of by convention, and let each subsystem be tested and released independently.

## Why it is not a move

Measured coupling (every `use crate::…` inside the three subsystems):

- `relay` → `auth::Caller` ×45, `state::S` ×11, `grants` ×11, `assets` ×6, `apps` ×4, `api` ×2
- `engines` → `state` ×11, `env` ×5, `apps` ×2, plus `ws`, `service`, `policy`, `error`, `dispatch`, `auth`, `api`
- `environments` → `grants` ×11, `relay` ×10, `auth` ×10, `assets` ×5, `state` ×3, `delivery` ×2, `error`

And the direction back: 8 core files (`api.rs`, `auth.rs`, `state.rs`, `grants.rs`, `assets.rs`, `dataapi.rs`, `metrics.rs`, `lib.rs`) reference `engines::`, `relay::` or `environments::`. The coupling is bidirectional and goes through three shared abstractions — `state::S` (host state), `auth::Caller` (the authenticated caller), and `grants` (permission asks). A crate move without first cutting these wires would just relocate the tangle.

`relay` and `environments` are also mutually coupled (environments uses the relay link), so their extraction order is fixed: relay before environments.

## Phased plan

Each phase must leave `cargo check --workspace` and `cargo test --workspace --exclude mini-desktop` green.

### Phase 1 — cut the seams (no moves)

Define the three boundary traits in `mini-host` and re-point the subsystems at them:

1. `StatePort` — the slice of `state::S` the subsystems read/write (accessors only, no `S` itself).
2. `CallerPort` — identity + scope checks replacing the 45+ direct `auth::Caller` uses in relay.
3. `GrantPort` — the grant/ask operations replacing `grants::{asker, Asker, Package, GRANT_PREFIX}`.

The host implements the traits for the real types; subsystem code keeps compiling against the trait objects. This is the bulk of the risk and should land as one reviewed PR with no behaviour change.

### Phase 2 — extract `mini-relay`

With the seams cut, move `src/relay` → `crates/mini-relay`. Deps: `mini-contract`, `mini-store` (for persistence), the Phase-1 traits. `mini-host` depends on `mini-relay` and registers it. Environments stays behind for now (still coupled to relay via re-exports).

### Phase 3 — extract `mini-engines`

`engines` needs `state`, `apps`, `ws`, `policy`, `dispatch`. Move after Phase 1; the `host.webview` capability registration stays in `mini-host`, the registry and routing move. Engine-pack download/unpack logic (`autokeys`, `autostate`, `autoplan`, `autolog`) moves with it.

### Phase 4 — extract `mini-environments`

Last, because it depends on relay. Move `src/environments` → `crates/mini-environments`; keystore access and `environments.json` profile handling move with it.

### Phase 5 — delete the shims

Remove the re-export shims in `mini-host`, update `docs/ARCHITECTURE.md` component table, and record the outcome in `docs/DECISIONS.md`.

## Risks

- **Test surface.** 128 integration test files exercise these subsystems through the host binary; the traits must not change observable behaviour, or the suite churns.
- **Binary budget.** Crate boundaries add no code, but the 25 MiB budget (CI-enforced since `eng/architecture-hardening`) leaves ~2 MiB headroom today; watch for duplicated deps across crates during extraction.
- **Scope creep.** Phase 1 alone touches `state`, `auth`, `grants` — the host core. If a phase grows beyond its seam, stop and re-scope rather than pushing through.

## Recommendation

Do not extract in a single burst. Phase 1 is a self-contained PR that is worth landing even if Phases 2–5 stall, because it makes the eventual move mechanical. Revisit priority once the portal work settles.