# `browser.wait_for`: a DOM-change signal while a wait is pending

Follow-up to `impl-phase5-overlays.md` §4. Before this change, `wait_for` checked again early only when the tab's page record changed (load, URL, title, progress). A change inside the page (text or an element added, removed or toggled) waited for the next backoff check (50 ms, doubling up to 400 ms).

## Design

The observer lives in the **agent bundle** (`assets/automation/page-agent.js`, isolated world). It only exists while a wait is armed. `page-hooks.js` runs in every frame of every page, so it gets only a small forwarder.

```
automation.ts until()  ──wv.watch(id, ms)──▶  host AutoOp::Watch (drive.rs)
                                               1. PageLogs.watch(lease): host accepts 'd' notices until the lease ends
                                               2. agent_call("watch", [ms, hooks_dom_event()])
page-agent.js  MutationObserver ──(≤ 1 per 50 ms, coalesced)──▶ document event `<ATTACH>:dom`
page-hooks.js  (top document only, ≤ 1 per 50 ms) ──{n: NONCE, b:[{k:'d'}]}──▶ nonce-checked hook channel
autostate.rs   parse_hook_message → HookEvent::Dom; PageLogs::dom_notice(): only when armed, ≥ 40 ms apart
autoshared.rs  hook() → emits webview event `domChanged`
automation.ts  watchDom(): wakes the pending nap → probe runs at once
```

- **Page (agent bundle)**: `__miniAutomation.watch(leaseMs, event)` arms or extends one observer on `document`. It watches childList, subtree, characterData, and attributes limited to `WATCH_ATTRS` (class, style, hidden, open, disabled, value, checked, selected, aria-hidden/expanded/busy/label). Mutations to the agent's own overlay host are ignored, so drawing the overlay doesn't wake the wait. Notices are coalesced: one at the leading edge and one trailing notice per 50 ms window. The lease is capped at 120 s and disarms by itself. `watch(0)` disconnects and clears all timers. Bad arguments return `bad_args`. A page without `MutationObserver` returns `unsupported`.
- **Page hooks**: a single listener for the per-launch `ATTACH + ':dom'` event name, in the top document only (sub-frames never forward, as with the logs, CONTRACT §3.1.1). It is throttled to one post per 50 ms, and each post carries the nonce. The page can't learn the event name, and a forged notice can only cause one extra check.
- **Host (Rust)**: `HookEvent::Dom` from `{k:'d'}`, at most one per message. `PageLogs` gets `watch_until` and `last_dom_event`, with `WATCH_MAX` = 120 s and `DOM_EVENT_GAP` = 40 ms. Notices outside an armed lease or without the nonce are dropped. The existing size caps on hook messages still apply. `AutoOp::Watch { id, ms }` was added to `AUTO_OPS`: it arms the host lease first so the first notice isn't dropped, and when the page can't watch, it undoes the lease. `native.rs` is **untouched**, because `domChanged` goes through the existing `autoshared::hook()` path.
- **Browser (TS)**: `webview.ts` adds the `domChanged` event and `wv.watch(id, ms)`. In `automation.ts`, `until(probe, what, dom)` calls `watchDom()` for the text, textGone and ref waits. Navigation and network-idle waits have their own signals and don't arm it. `changed` is cleared before each probe, so a change during a probe triggers a re-check instead of being lost. A load starting or ending re-arms the watch, because a navigation drops the old document's observer. `finally` always disarms with `watch(id, 0)`. That covers a match, a timeout, Stop and a take-over. Arm and disarm are best effort, so an engine without notices falls back to the backoff poll, which stays as the backstop.

## Files

`assets/automation/page-agent.js`, `page-hooks.js`, `test/page-agent.test.mjs`, `test/page-hooks.test.mjs`. `crates/mini-desktop/src/{autostate.rs, autoshared.rs, automation.rs, drive.rs, ops.rs}`. `apps/browser/src/{webview.ts, automation.ts, automation.test.ts}` and `src/test-support/blockingHost.ts`. The test fakes' `onEvent` now delivers to every subscriber, as the real one does, and has a `watch` stub.

## Verification

- `node --test assets/automation/test/*.mjs`: 20/20 pass. New: coalescing (one notice per 50 ms while armed, none once disarmed), overlay mutations ignored, lease expiry, bad args, forwarding with the nonce in the top document only.
- `cargo check -p mini-desktop`: clean. `cargo test -p mini-desktop --lib`: 428 passed, 0 failed (4 ignored). New: Dom notices need the nonce and count once per message; they reach the app only while armed and at most every 40 ms; the host lease is capped and `0` disarms; `watch` arms the host and then the page, and undoes the lease when the page can't watch.
- `apps/browser`: `npx tsc -p tsconfig.json --noEmit` clean. `npx vitest run`: 1298 passed, 1 skipped. New wait_for tests: arm only while waiting, wake on a notice, disarm after; notices from another page or after the wait are ignored; a change during a check isn't lost; disarm on timeout; polling still works when `watch` is unsupported; navigation waits don't arm.

## Follow-ups

- ~~Add the `watch` op and the `domChanged` event to `docs/CONTRACT.md` §3.1.1.~~ Done, see "Chromium engine" below.
- ~~Engines with their own automation (`crates/mini-host/src/engines/**`) don't implement `watch` yet.~~ Chromium packs now do (below). No other engine under `engines/**` has a DOM; those engines aren't in `ENGINE_OPS`, so `watch` stays `unsupported` and waits on them poll.
- Not measured on a real window: wake latency from a DOM change to the probe, which should be about one IPC hop plus ≤ 50 ms.

## Chromium engine

`watch` and `domChanged` now work on Chromium engine packs (CDP), so `browser.wait_for` on those tabs wakes on a change rather than polling. `apps/browser/src/automation.ts` is unchanged, because the event has the same shape (`webview.event {event: "domChanged"}`) and the op has the same `{id, ms}` → `{ok, armed}` contract.

### Path

page-agent.js `watch(leaseMs, event)` (the same bundle, already in the isolated world `Page.createIsolatedWorld`) → DOM event with a per-page random name → a forwarder in the same world (`autoplan::watch_forwarder_js`, idempotent, installed by `ensure_world`) → CDP binding `__mw_<nonce>` (`Runtime.addBinding` with `executionContextName: WORLD_NAME`, so it exists only in the agent's world and never in the main world) → `Runtime.bindingCalled` → `watch_binding` in `chromium/automation.rs` → `PageAuto::dom_notice` → `page_event(.., "domChanged", {})`.

### Arm / coalesce / disarm (host state in `autostate::PageAuto`)

- `watch_op` (`chromium/agentops.rs`) arms the host first (`WatchArm {session, frame, until}`, lease capped at `WATCH_MAX` = 120 s) so the first notice isn't lost, then calls the agent. If the agent fails or doesn't answer `armed: true`, the host disarms again. `ms: 0` disarms the host and makes a best-effort agent call; if that call doesn't arrive, the agent's own lease ends the observer.
- A notice is taken only while armed and inside the lease. It must come from the armed session and from that frame's *current* agent world (`worlds[(session, frame)].ctx`), and carry exactly the payload `"d"`. Notices from any other world, a stale document or another session are dropped. A lapsed arm is cleared, not revived.
- Coalescing: the page agent sends at most one notice per 50 ms, and the host has a floor of `DOM_EVENT_GAP` = 40 ms, matching mini-desktop.
- Navigation: `Page.frameNavigated` on the main frame calls `disarm_frame`. The new document's world gets a new ctx anyway, so the old observer's notices couldn't pass. A caller still waiting re-arms on its next loop.
- Bindings that aren't ours (`watch_bind` mismatch) fall through to the media and permission handlers unchanged.

### Security

The binding name and the event name are per-page secrets: the binding comes from the page nonce and the event from `random_token`, not derived from the nonce. Both are JSON-quoted into the forwarder. The binding exists only in the isolated world, the payload is a single fixed letter (so nothing from the page reaches the host), and rate and lease are enforced host-side. Page script gets nothing new: the observer and forwarder live in the isolated world, as on the native path.

### Files

- `crates/mini-host/src/engines/autostate.rs`: `WatchArm`, `watch`/`watched`/`disarm_frame`/`dom_notice`, `watch_bind`/`watch_event`, `DOM_EVENT_GAP`, `WATCH_MAX`; tests.
- `crates/mini-host/src/engines/autoplan.rs`: `parse_watch`, `WATCH_NOTICE`, `watch_forwarder_js`; tests.
- `crates/mini-host/src/engines/chromium/agentops.rs`: `watch_op`; the forwarder installed with the world check.
- `crates/mini-host/src/engines/chromium/automation.rs`: the binding added per session, `watch_binding`, disarm on main-frame navigation.
- `crates/mini-host/src/engines/mod.rs`: `"watch"` in `ENGINE_OPS` and the dispatch.
- `docs/CONTRACT.md` §3.1.1: a `watch` op row, a `domChanged` event line, and a Chromium note.

### Verification

- `cargo check -p mini-host`: clean.
- `cargo test -p mini-host --lib engines`: 160 passed. New tests: a notice needs an armed watch from the current world (not another session, world or stale document); coalescing (100 ms of notices yields two events at 40 ms spacing); disarm on `watch(0)`, lease end (not revived) and main-frame navigation (another frame's navigation leaves it armed); the lease is capped and re-arming extends it; the names are per-page and unrelated to the nonce; `parse_watch` caps and rejects bad args; the forwarder JSON-quotes hostile names and sends only `"d"`.
- `cargo clippy -p mini-host --all-targets`: no warnings in the new code. The remaining ones were already there (`snap_frame` too_many_arguments, `parse_policy` bool_assert_comparison, `launchcheck.rs`).
- `apps/browser`: `npx tsc -p tsconfig.json --noEmit` clean, `npx vitest run` 1298 passed, 1 skipped (no TS change).
- Not run: an end-to-end test against a live Chromium. Wake latency on a pack tab is unmeasured.
