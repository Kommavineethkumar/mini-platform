# mini-desktop

The Mini desktop window: a Tao window with a WRY webview on the shell, plus native child webviews for the
`host.webview` capability (the Browser app's tabs). macOS (WKWebView) is the primary target; Linux
(WebKitGTK) compiles and runs.

## Using it

```rust
// crates/mini/src/main.rs (default role)
let builder = HostBuilder::new(profile)
    .capabilities(mini_host::default_capabilities())   // storage.kv, host.fs, … (not host.webview)
    .worker(worker)                                    // QuickJsExecutor
    .extra_routes(mcp_routes);
mini_desktop::run(builder, mini_desktop::DesktopOptions { title: "Mini".into(), dev_tools: false })?;
```

```rust
pub struct DesktopOptions { pub title: String, pub dev_tools: bool }
pub fn run(builder: mini_host::HostBuilder, opts: DesktopOptions) -> anyhow::Result<()>
```

`run` adds the `host.webview` capability and `role("desktop")` to the builder, builds and serves the host on a
tokio runtime (worker threads in the background), then runs the Tao event loop on the **main thread**. It
returns when the window is closed (or on Ctrl-C / SIGTERM), after closing every child webview, saving the
window state and calling `RunningHost::stop`. With no display (Linux without `DISPLAY`/`WAYLAND_DISPLAY`) it
returns an error that tells the person to use `mini serve`.

`run_with(builder, opts, on_ready)` is the same with a callback (it gets a `Ready` with the capability, the
`HostEnv`, the runtime handle, the host URL and shell token); the smoke example and tests use it.

## The window

* Size is remembered in `<profile>/window.json` (logical pixels, position only if still on a screen). Minimum 960 x 600.
* macOS: transparent full-size title bar, hidden title; the traffic lights float over the sidebar and the shell
  draws the rest of the title bar. Linux: normal decorations.
* The shell webview loads the host URL. An initialization script (main frame only, so app iframes never see it) sets
  `window.__MINI__ = { token, hostUrl, desktop: true, platform: "macos" | "linux" }`. The token is never in a URL.
* The context menu is disabled except with `dev_tools`; the web inspector is only available with `dev_tools`
  (and, for macOS release builds, wry's `devtools` feature, which uses a private API and is not enabled).
* The shell can only navigate within the host origin. `target="_blank"` links in the shell open in the system
  browser; plain cross-origin links are blocked (use `openExternal`).
* Child webviews are never given the token or any IPC channel.

### macOS menu bar (hand-rolled `NSMenu`, no `muda`)

Mini: About, Settings… (⌘,), Hide, Hide Others, Show All, Quit (⌘Q). Edit: Undo, Redo, Cut, Copy, Paste, Select
All. View: Reload (⌘R, dev only), Toggle Sidebar (⌘\\), Enter Full Screen. Window: Minimize, Zoom.

* **Settings** emits the host event `{type:"view.open", appId:"core", viewId:"settings", slot:"pane"}`, which the shell
  already handles (the same path as `POST /views/open`).
* **Toggle Sidebar** evaluates `window.__MINI_SHELL__ && window.__MINI_SHELL__.command && window.__MINI_SHELL__.command("toggleSidebar")`
  in the shell. **The shell must define `window.__MINI_SHELL__.command(name)`** (shell-frame; see the change request).
* **Reload** reloads the shell (dev only).

## Shell to desktop IPC

The shell calls `window.ipc.postMessage(JSON.stringify(message))`. Messages are accepted only from pages on the
host origin; anything else is ignored.

| message | effect |
| --- | --- |
| `{"type":"window","op":"minimize"}` | minimize the window |
| `{"type":"window","op":"zoom"}` | toggle maximized (macOS zoom) |
| `{"type":"window","op":"close"}` | quit the app cleanly |
| `{"type":"window","op":"startDrag"}` | start moving the window (call from `mousedown` on a custom title-bar area; `-webkit-app-region` is not supported by WKWebView) |
| `{"type":"openExternal","url":"https://…"}` | open the link in the system browser (`open` / `xdg-open`); only `http` and `https` |

Note: WRY injects `window.ipc` into every frame it controls, and on Linux WebKitGTK reports the main frame's URL
for iframe messages. App iframes could therefore post these same messages. They cannot do more than the table
above; no secret is reachable through them.

## `host.webview`

Ops (CONTRACT § 3.1; apps call `POST /api/v1/cap/host.webview/{op}`). All coordinates are window CSS pixels,
which equal logical pixels because the shell fills the window.

| op | args | result | notes |
| --- | --- | --- | --- |
| `create` | `{url?, bounds:{x,y,w,h}, private?, agent?, viewInstance, visible?}` | `{id}` | `url` defaults to `about:blank`; `private` and `agent` are exclusive |
| `navigate` | `{id, url}` | `{}` | |
| `setBounds` | `{id, bounds}` | `{}` | |
| `show` / `hide` | `{id}` | `{}` | |
| `back` / `forward` / `reload` / `stop` | `{id}` | `{}` | |
| `close` | `{id}` | `{}` | emits `closed` |
| `closeAll` | `{viewInstance?}` | `{closed}` | **extension**: closes all of the caller's pages, or those of one view instance |
| `eval` | `{id, script}` | `{result}` | `script` is a synchronous expression; the value must be JSON-serializable; exceptions and syntax errors come back as `invalid_input`. Promises are not awaited |
| `find` | `{id, text, backwards?}` | `{found}` | macOS 11+: `WKWebView.findString`; otherwise `window.find` |
| `fillCredentials` | `{id, username, password, appId}` | `{filled}` | host-internal: only `Actor::System`, and `appId` must own `id`; the page must be http(s); fills the focused or first visible login form in the top frame; secrets are never logged and never returned |
| `zoom` | `{id, factor}` | `{}` | factor clamped to 0.25 to 5 |
| `list` | `{}` | `{webviews:[{id,url,title,loading}]}` | only the caller's own pages |

Side effects: `navigate`, `eval`, `fillCredentials` are `external`; the rest `none`.

* **URLs**: only `http`, `https` and `about:blank` may be opened by an app. Inside a page, links to `file:`, `javascript:` and custom schemes are blocked.
* **Ownership**: a page belongs to the app that created it (`appId` from the call, plus `viewInstance`). Other apps get `forbidden`.
* **Limits**: 24 pages per app, 64 in total (`conflict`).
* **Stores**: `personal` and `agent` are persistent and separate; `private` is non-persistent. Linux: persistent
  `WebContext`s under `<profile>/webdata/{personal,agent,shell}`. macOS: `WKWebsiteDataStore` identifiers
  (macOS 14+); on older macOS the personal and agent pages share the default store.
* **Lifetime**: pages close on `close`/`closeAll`, when the app is uninstalled, disabled or loses the capability (a
  janitor asks the host every 5 s while pages exist), and on quit. Apps should call `closeAll {viewInstance}` when
  their view goes away.

### Events

Delivered as host events `{type:"webview.event", appId, id, event, …}` to the owning app (and the shell):

| event | fields |
| --- | --- |
| `navigated` | `url` (main frame URL changed; also catches single-page-app navigation within about 0.5 s) |
| `title` | `title` |
| `loading` | `url` (a load committed) |
| `loaded` | `url`, `title` |
| `newWindow` | `url` (a `window.open` or `target=_blank`; no native window is opened, the Browser app opens a tab) |
| `download` | `state` (`started`, `completed`, `failed`), `url`, `path`, `filename` (saved to `~/Downloads`) |
| `closed` | |

## Threads

Capability calls arrive on tokio threads. Each is validated and ownership-checked there, then sent through the
`EventLoopProxy` to the main thread with a oneshot reply (10 s limit; 20 s for `eval`, `find`, `fillCredentials`).
All window and webview objects live on the main thread. The routing sits behind the `MainThread` trait so it is
unit tested without a window.

## Smoke test (Linux)

```
crates/mini-desktop/scripts/smoke-linux.sh [output-dir]
```

Builds `examples/smoke.rs`, runs it under `xvfb-run` (real window, real WebKitGTK), installs a tiny app through the
host API, drives a child webview through the capability (create, eval, find, fill, navigate, setBounds, zoom,
uninstall closes pages), checks that shell IPC reaches a fake `xdg-open`, and saves `screenshot.png` when ImageMagick's
`import` exists.

## Layout

| file | what |
| --- | --- |
| `src/app.rs` | `run`, `run_with`, the event loop, shutdown |
| `src/native.rs` | main-thread window and webview code (macOS `build_as_child`, Linux `GtkOverlay`) |
| `src/cap.rs` | the `host.webview` capability, routing, janitor |
| `src/ops.rs` | op parsing and validation, bounds, URL policy |
| `src/registry.rs` | ownership and page state |
| `src/scripts.rs` | injected JavaScript (init, eval wrapper, find, fill) |
| `src/events.rs` | `webview.event` |
| `src/ipc.rs` | shell IPC messages, `openExternal` |
| `src/window_state.rs` | `window.json` |
| `src/macos.rs` | menu bar (`cfg(target_os = "macos")`) |
