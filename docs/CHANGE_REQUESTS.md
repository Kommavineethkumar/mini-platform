# Change requests

Agents append requests here for changes outside their own paths. The integrator applies them and marks them done.

| # | From | Needs | Status |
| --- | --- | --- | --- |
| C1 | capabilities | `docs/CONTRACT.md` § 7 (events) and `sdk/types`: add event type `badge` `{appId, count}`. `notify/badge` emits it (scoped to the app with `Event::for_app`) and also stores the count in kv `core:badges` / `<appId>` so the shell can restore badges after a reload. | open |
| C2 | capabilities | `mini-desktop` / `host.webview`: implement op `fillCredentials` `{id, username, password, appId}` (called by `vault/fill` as `Actor::System`; `appId` is the app that asked, so the desktop can check it owns webview `id`; ignore if you do not need it). Add it to the op list but mark it host-internal (not callable by apps directly). | open |
| C3 | capabilities | `docs/CONTRACT.md` § 3 `vault` row: `use` is host-internal. `vault/use {itemId, field?}` returns `{value}` only for `Actor::System`; apps get `forbidden`. Hosts resolve provider keys through `HostEnv::vault_secret`, which should call `mini_caps::vault::Vault::open(profile_dir)?.secret(id, field)`. `Vault::open` returns handles that share one state per profile directory, so the host's REST handlers and the `vault` capability always agree on lock state. | open |
| C4 | capabilities | `docs/CONTRACT.md` § 3 / HOST_API: result shapes the capabilities actually return, for the SDK typings: `host.fs/stat` → `{exists, name?, kind?, size?, mtime?, readonly?}` (missing path is `exists:false`, not an error); `host.process/run` → `{code, signal, stdout, stderr, timedOut, truncated:{stdout,stderr}}` (a timeout is a normal result with `timedOut:true`); `host.pty/list` → `{sessions:[…]}`; `model/models` → `{models:[{provider, kind, id, default}]}`; `model/complete` also accepts `stream:false` and then returns `{text, toolUses, stopReason, usage}`; `net.fetch/request` also returns `url` (final URL after redirects). | open |
