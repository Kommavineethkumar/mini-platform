# mini-desktop

The Mini desktop window: a Tao window with a WRY webview on the shell, plus native child webviews for the
`host.webview` capability (the Browser app's tabs). macOS (WKWebView) is the primary target; Linux
(WebKitGTK) runs and is tested under Xvfb; Windows (WebView2) is built and cross-compiled but has not run on a
Windows machine yet (see "Windows" below).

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
* macOS: a glass window. The window and the shell webview are transparent and an `NSVisualEffectView` (sidebar
  material, behind-window blending, follows the window's active state and appearance) sits under everything, so
  the sidebar shows vibrancy and the panes are opaque inset cards. Transparent full-size title bar, hidden title;
  the traffic lights are moved to the sidebar's first row (centre 25 pt below the top, 16 pt from the left; the
  title bar container is grown to 50 pt) and put back after every resize (not in full screen). The shell's theme
  sets the window's `NSAppearance` (`{type:"window",op:"appearance"}`). WebKit's automatic content insets are switched
  off on the shell webview so CSS `y = 0` is the window's top. Linux: normal decorations, opaque.
* The shell webview loads the host URL. An initialization script (main frame only, so app iframes never see it) sets
  `window.__MINI__ = { token, hostUrl, desktop: true, platform: "macos" | "linux" | "windows", vibrant }` and the classes
  `mini-desktop mini-<platform>` (plus `mini-vibrant` on macOS) on `<html>` before the first paint. The token is never in a URL.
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
| `{"type":"window","op":"appearance","value":"system\|light\|dark"}` | macOS: the window's appearance (glass, traffic lights); no-op elsewhere |
| `{"type":"openExternal","url":"https://…"}` | open the link in the system browser (`open` / `xdg-open`); only `http` and `https` |
| `{"type":"occlude","on":bool}` | pop-ups over native pages: hold (repeated every second as a lease) or release; see below |
| `{"type":"occlusionPainted","seq":n}` | the shell painted the snapshots of occlusion `seq`; the pages are hidden |
| `{"type":"viewport","w":n,"h":n}` | the shell's CSS viewport, so the desktop can detect a top inset and place pages under it |

The per-launch nonce is added by wrapping `UserMessageHandler.prototype.postMessage` in the shell's own realm
(WebKit may hand out a fresh `messageHandlers` namespace after a garbage collection, which silently dropped later
messages when only that object was patched). App iframes are other realms: their messages carry no nonce and are dropped.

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
| `capture` | `{id}` | `{png}` | base64 PNG (no `data:` prefix) of the page as it is on screen: macOS `takeSnapshotWithConfiguration:`, Linux `webkit_web_view_get_snapshot` (CR B3a) |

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

### Where pages go

`bounds` are the app iframe rect the shell reports (window CSS px at zoom 1; the shell multiplies by any zoom of its
own and rounds edges, `ui/shell/src/frame/rect.ts`) plus the app's container offset. The desktop maps them with
`src/geometry.rs`: `Viewport::to_window` (shell page zoom and the top inset learned from the shell's `viewport`
message, normally 0), `snap` to whole device pixels at the backing scale, and on macOS `appkit_frame` (bottom-left
origin unless the parent view is flipped), set directly with `setFrame` in f64. Pages are re-placed on every window
resize. Linux: each page is a `GtkOverlay` child whose exact rect is returned from `get-child-position` (with FILL
alignment; START alignment let the webview's natural width win, so pages could not shrink). The shell re-sends the
rect on every layout change: ResizeObserver, layout and sidebar signals, drags, CSS transitions, window resize and
full screen, coalesced per animation frame and only when it changed.

### Pop-ups over native pages (occlusion)

Protocol in CONTRACT § 5. `src/occlusion.rs` is the state machine (pure, unit tested): `on` snapshots the visible
pages, hands them to the shell (`window.__MINI_SHELL__.occlusion({seq, pages})`), waits for `occlusionPainted`
(at most 600 ms), then hides the views; `off` shows them first and then clears the pictures. While hidden, shown
and new pages stay hidden and `setBounds` moves the picture. A lease (no `on` for 3.5 s), a shell reload and slow
snapshots (1.5 s) can never leave pages hidden.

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

### Cookies (`cookies.export`, `cookies.import`)

Host-internal ops for the engine router (CONTRACT § 3.6). Only `Actor::System` may call them; every other actor gets
`forbidden` before the arguments are read. `store` is `personal` or `agent`; `private` is refused (`invalid_input`).

| op | args | result |
| --- | --- | --- |
| `cookies.export` | `{store}` | `{cookies:[Cookie]}` (sorted by domain, path, name) |
| `cookies.import` | `{store, cookies:[Cookie]}` | `{imported, skipped}` |

`Cookie` = `{name, value, domain, path, expires, httpOnly, secure, sameSite, partitionKey?}`: `expires` is Unix
milliseconds or `null` (session cookie); `sameSite` is `"strict" | "lax" | "none" | null`. The reader is lenient so
the router's own shape also works (`expires` in seconds, `"Lax"`, `partitionKey` as an object). At most 20 000 cookies
per call. Expired and malformed cookies are skipped and counted. Cookies with a `partitionKey` are skipped too: none of
the built-in engines can store a partitioned cookie, and storing it unpartitioned would send it to other sites.
Values are never logged, `Debug` redacts them and errors never contain them.

| platform | export | import |
| --- | --- | --- |
| macOS | `WKHTTPCookieStore.getAllCookies` (store = the `WKWebsiteDataStore` of the profile) | `setCookie:` per cookie, `NSHTTPCookie` with `SameSite` |
| Linux | `webkit_cookie_manager_get_all_cookies` (raw FFI, WebKitGTK 2.42+, the same floor wry already needs) | `add_cookie` per cookie on the store's `WebContext` |
| Windows | `CoreWebView2CookieManager.GetCookies(null)` (all cookies) | `AddOrUpdateCookie` |

On Linux and Windows a store's cookie manager is reached through a hidden "keeper" webview that exists only for this,
so the ops work with no page open. Linux `libsoup` stores `expires` in whole seconds, so imports round up.

## Windows

Built with `cfg(windows)` in `src/win.rs` and branches in `native.rs`, `scripts.rs`, `ipc.rs`. Needs the WebView2
runtime (Evergreen; on Windows 11 and updated Windows 10 it is there); without it Mini shows an error with the
download link instead of failing silently.

* **Webviews.** The shell webview and every page are WebView2 controls (`build_as_child` HWNDs, `set_bounds`) that
  share one environment and one user data folder, `<profile>/webdata/webview2`. Stores are separated by WebView2
  *profiles* in that environment: `mini-shell`, `mini-personal`, `mini-agent`; `private` uses an InPrivate profile.
* **Window.** Native title bar (dark when the shell theme is dark: `set_theme`). Mica or Acrylic behind the shell is
  opt-in with `MINI_WINDOWS_BACKDROP=mica|acrylic` (`window-vibrancy`; the window becomes transparent, which is why it
  is not the default). Without it the window is opaque and the shell paints its own background. Minimum size 960 x 600,
  state in `window.json` like the other platforms. No native menu bar; the shell's command palette and the usual
  accelerators cover it.
* **IPC.** `window.chrome.webview.postMessage` is wrapped with the same nonce as on the other platforms.
  WebView2 runs initialization scripts in *every* frame, so the whole shell init script is guarded with
  `window.top === window.self`; the token and the nonce never reach an app iframe.
* **Occlusion.** Pages are snapshotted with `CapturePreview` (PNG into an `IStream`), then hidden.
* **`capture`** uses the same call. **`find`** uses `window.find` through eval (WebView2's native Find API needs
  runtime 142+ and its own COM handlers; not used yet). **`fillCredentials`**, **`zoom`** (`ZoomFactor`) and
  **`newWindow`** (`NewWindowRequested` is cancelled and reported as the event) behave as elsewhere.
  **Downloads** go to the Known Folder "Downloads" (`SHGetKnownFolderPath`) and report `download` events.
* **Links** open with `ShellExecuteW` (no command line is built from the URL).
* **Console.** A release `mini.exe` is a console program; when it is the only process on its console it detaches so
  double-clicking does not leave a black window. `MINI_KEEP_CONSOLE=1` or `dev_tools` keep it.
* **Display detection** is skipped (there is always a desktop session).
* **Building.** `scripts/build.ps1` (or `Run Mini.cmd` for the demo). `x86_64-pc-windows-msvc` links WebView2's loader
  statically. A `x86_64-pc-windows-gnu` (mingw) build links `WebView2Loader.dll` dynamically: ship the DLL
  (`target/<triple>/<profile>/build/webview2-com-sys-*/out/x64/WebView2Loader.dll`) next to `mini.exe`.
* **Verified:** `cargo check -p mini --target x86_64-pc-windows-msvc` (with a C compiler stub), a real
  `cargo build -p mini --target x86_64-pc-windows-gnu`, `cargo clippy` for windows-gnu, and the platform-neutral unit
  tests. Nothing has run on Windows.

Environment variables: `MINI_WINDOWS_BACKDROP` (`none` | `mica` | `acrylic`), `MINI_KEEP_CONSOLE`.

## Threads

Capability calls arrive on tokio threads. Each is validated and ownership-checked there, then sent through the
`EventLoopProxy` to the main thread with a oneshot reply (10 s limit; 20 s for `eval`, `find`, `fillCredentials`).
All window and webview objects live on the main thread. The routing sits behind the `MainThread` trait so it is
unit tested without a window.

## Alignment and occlusion check (Linux)

```
crates/mini-desktop/scripts/align-linux.sh [output-dir]
```

Runs `examples/align.rs` under Xvfb with the real shell (`ui/shell/dist`) and a tiny app that covers its iframe
with a native page the way the SDK does. Drags the sidebar, collapses it (rail, hidden, full), splits into two and
three panes and drags a pane grip; after each step the page's real GTK frame must match the iframe rect within
1 px. Then checks `capture`, opens the palette and a pane menu (the page is swapped for its snapshot and comes back),
and the lease. Screenshots `1-page.png`, `2-palette.png`, `3-menu.png`, `4-after.png`. `Ready::shell_eval` and
`Ready::frames` exist for this.

## Smoke test (Linux)

```
crates/mini-desktop/scripts/smoke-linux.sh [output-dir]
```

Builds `examples/smoke.rs`, runs it under `xvfb-run` (real window, real WebKitGTK), installs a tiny app through the
host API, drives a child webview through the capability (create, eval, find, fill, navigate, setBounds, zoom,
uninstall closes pages), checks that shell IPC reaches a fake `xdg-open`, and saves `screenshot.png` when ImageMagick's
`import` exists. It also covers cookies: the page sets one, `cookies.export` lists it, the store is cleared, `cookies.import`
restores it and the page sees it again; HttpOnly, SameSite and expiry survive; apps and `private` are refused. Only
names and counts are printed.

## Layout

| file | what |
| --- | --- |
| `src/app.rs` | `run`, `run_with`, the event loop, shutdown |
| `src/native.rs` | main-thread window and webview code (macOS `build_as_child`, Linux `GtkOverlay`) |
| `src/cap.rs` | the `host.webview` capability, routing, janitor |
| `src/ops.rs` | op parsing and validation, bounds, URL policy |
| `src/geometry.rs` | shell CSS rect → native frame (zoom, inset, device pixels, AppKit flip), traffic light origins |
| `src/occlusion.rs` | the pop-ups-over-native-pages state machine |
| `src/registry.rs` | ownership and page state |
| `src/scripts.rs` | injected JavaScript (init, eval wrapper, find, fill) |
| `src/events.rs` | `webview.event` |
| `src/ipc.rs` | shell IPC messages, `openExternal` |
| `src/window_state.rs` | `window.json` |
| `src/cookies.rs` | cookie type, validation, JSON and per-engine conversions (platform neutral, unit tested) |
| `src/gtk_cookies.rs` | Linux cookie export/import (`cfg(target_os = "linux")`) |
| `src/win.rs` | Windows: backdrop, title bar theme, snapshots, cookies, folders, links, random bytes (`cfg(windows)`) |
| `src/macos.rs` | menu bar, glass (`NSVisualEffectView`), traffic lights, appearance, page frames, snapshots (`cfg(target_os = "macos")`) |
