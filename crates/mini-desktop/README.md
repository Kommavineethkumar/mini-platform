# mini-desktop

The Mini desktop window: a Tao window with a WRY webview on the shell, plus native child webviews for the
`host.webview` capability (the Browser app's tabs), plus pop-out windows: any app view can live in its own native
window. macOS (WKWebView) is the primary target; Linux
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

## Desktop capabilities

Use `ready.capabilities.snapshot()` in Rust or `await mini.desktopCapabilities()` in an app view.
The host holds a weak reference to the desktop registry. Each snapshot reads in-memory tray and notification
reports and the latest global shortcut status. A pending Wayland portal check gives `None` for
`global_shortcuts`. GTK reports its actual display, so an XWayland window can report X11 while
shortcuts still use the Wayland portal.

The browser flags cover Mini's built-in webview. Page capture works independently of whole-screen
capture, which Mini does not provide through this interface. These facts grant no permissions.
See the [host API](../../docs/HOST_API.md#desktop-session-support) for the fields and headless behavior.

On Linux, run `crates/mini-desktop/scripts/display-linux.sh` from the repository root with
Xvfb, xauth and Weston installed. It opens a GTK window on X11 and then on a Wayland compositor
running inside Xvfb. Each backend runs in its own process because GTK selects a display at startup.
Add `--smoke` to run the WebKitGTK example under both backends with private session buses. It checks the
host report against the actual window, verifies the cookie round trip and tests app isolation and shell IPC.

## The window

* Size is remembered in `<profile>/window.json` (logical pixels, position only if still on a screen). Minimum 960 x 600.
* macOS: a glass window. The window and the shell webview are transparent and an `NSVisualEffectView` (sidebar
  material, behind-window blending, follows the window's active state and appearance) sits under everything, so
  the sidebar shows vibrancy and the panes are opaque inset cards. Transparent full-size title bar, hidden title;
  the traffic lights are moved to the sidebar's first row (centre 25 pt below the top, 16 pt from the left; the
  title bar container is grown to 50 pt) and put back after every resize (not in full screen). The shell's theme
  sets the window's `NSAppearance` (`{type:"window",op:"appearance"}`). WebKit's automatic content insets are switched
  off on the shell webview so CSS `y = 0` is the window's top.
* Linux: normal decorations, opaque (`src/gtk_window.rs`, `src/gtk_appearance.rs`).
  * A frame the desktop draws (KDE, X11) is never touched. Where GTK draws the title bar (GNOME on Wayland) it keeps its height
    and buttons and takes the colour of the shell's top edge (`edge` of `{type:"window",op:"ground"}`), as does the area behind
    the web view, so nothing of the GTK theme's grey shows.
  * The title is what is open, then the window's name: "Notes - Mini" (`op:"title"` from the main window; other systems ignore it).
  * Sizes come from `gtk_window_get_size`: tao's `inner_size` counts a client-side title bar and its shadow. On Wayland no
    position is saved, since there is none to read.
  * Light or Dark chosen in Mini holds whatever the desktop prefers; System follows the settings portal, or GNOME's own setting
    where no portal runs. System accent is the desktop's accent colour (portal `accent-color`, GNOME 47 `accent-color`), shown as
    the nearest of Mini's accents.
  * The palette and tray popover are dialogs with no taskbar entry on the pointer's monitor. On Wayland the desktop places them:
    over Mini's window when it has the keyboard, else where the desktop puts a new window.
  * A second launch hands its activation token over (`<profile>/activation-token`, one use), so the running window may take the keyboard.
  * Fields are spell checked when a dictionary for the desktop's language is installed (enchant: hunspell, aspell).
* The shell webview loads the host URL. An initialization script (main frame only, so app iframes never see it) sets
  `window.__MINI__ = { token, hostUrl, desktop: true, platform: "macos" | "linux" | "windows", vibrant, windowId, windows: true }`
  (`windowId` is `main` here; `windows: true` says the desktop can open pop-outs) and the classes
  `mini-desktop mini-<platform>` (plus `mini-vibrant` on macOS, `mini-pop` in a pop-out) on `<html>` before the first paint.
  The token is never in a URL.
* The context menu is disabled except with `dev_tools` and, on macOS and Windows, on editable or selected text; the web inspector is only available with `dev_tools`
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

### Pop-out windows

An app view can be moved into its own native window (pane menu "Open in new window", the pane's "Pop out" button,
`POST /views/open` or `openView` with `slot: "window"`). Before this the shell asked the browser engine for a popup,
which a native window refuses, and showed "Your browser blocked the new window."

* **Flow.** The main shell sends `{type:"window.open", appId, viewId, params, title, nonce}`. The desktop creates a Tao
  window with its own WRY shell webview on `<host>/?pop=<app>%2F<view>[&params=<json>]` (params are percent-encoded and
  capped at 6 KB; the id characters are validated), and answers the shell with `windowResult {nonce, ok, windowId, reused}`
  or `{nonce, ok:false, error}` (plain language; the shell toasts it). A view that already has a window (same app, view,
  params) is brought to the front (`reused`). Only the main window may open pop-outs; at most 12 are open at once.
* **Token.** The pop shell gets the token like the main shell: an init script (top frame only), its own IPC nonce, never
  in the URL. Each window has its own `windowId` (`win_1`, `win_2`, ...; `main` for the main window).
* **Shell side.** `?pop=` renders only that view with a slim 38 px title bar (icon, app name and live view title, a
  "Window options" menu with "Move back to main window" and "Close window"; Ctrl/Cmd+W closes). It handles theme, context
  changes, the token push and the bridge like the main shell, never saves the layout, and forwards `openView` to the main
  window. Moving a view out or back **reloads the app frame** (the view's own saved state, params and the host's data
  survive; transient in-memory UI state does not). In `mini serve` (a browser) the same URL opens as a browser popup.
* **Geometry.** Size and position are remembered per `app/view` in `<profile>/windows.json` (capped at 200 entries).
  Defaults 980 x 700, minimum 420 x 280, cascaded 28 px from the last window, always clamped onto a monitor.
* **Chrome.** The title is the app's name (plus the live view title). macOS uses the same glass as the main window
  (transparent title bar, vibrancy) with the traffic lights centred 19 pt down and 14 pt in; on Windows the shell draws the
  caption buttons; Linux uses the window manager's title bar.
* **Closing.** Closing a pop-out (its close button, Ctrl/Cmd+W, "Close window") closes just that view and its native
  pages. "Move back to main window" closes it and opens the view in the main window (`popBack`). Closing the main window
  quits and the pop-outs close with it.
* **Pages follow their window.** A frame's `viewInstance` decides where its `host.webview` pages go. The pop-out's frame
  instance is `pop_<windowId>` (`ui/shell/src/state/popWindows.ts`, `popFrameId`); the registry maps it to the window, so
  an app must pass `view.instance` (from its `init`) as `viewInstance`. A closed pop-out's instance is `not_found`; it
  never falls back to the main window. See "Where pages go".
* **UI actions.** `action.ui_invoke` runs in exactly one shell (`shouldAnswerUi`): the pop-out that shows the app, else the
  main window. Shells learn the open windows from `__MINI_SHELL__.windows(list)`, which the desktop pushes after every
  open and close (and on `{type:"windows"}`).

## Shell to desktop IPC

The shell calls `window.ipc.postMessage(JSON.stringify(message))`. Messages are accepted only from pages on the
host origin; anything else is ignored.

| message | effect |
| --- | --- |
| `{"type":"window","op":"minimize"}` | minimize the window |
| `{"type":"window","op":"zoom"}` | toggle maximized (macOS zoom) |
| `{"type":"window","op":"close"}` | main: quit the app cleanly; pop-out: close just that window and its pages |
| `{"type":"window","op":"startDrag"}` | start moving the window (call from `mousedown` on a custom title-bar area; `-webkit-app-region` is not supported by WKWebView) |
| `{"type":"window","op":"appearance","value":"system\|light\|dark"}` | macOS: the window's appearance (glass, traffic lights); no-op elsewhere |
| `{"type":"window.open","appId","viewId","params"?,"title"?,"nonce"}` | main only: open the view in a pop-out window; the answer is `__MINI_SHELL__.windowResult({nonce, ok, windowId?, reused?, error?})` |
| `{"type":"window","op":"moveBack"}` | pop-out only: close it and open its view in the main window (`__MINI_SHELL__.popBack({appId, viewId, params})` in the main shell) |
| `{"type":"window","op":"title","value":"…"}` | set the window's native title (the shell sends app name and live view title) |
| `{"type":"windows"}` | ask for the open pop-outs; answered with `__MINI_SHELL__.windows([{id, appId, viewId}])` |
| `{"type":"openExternal","url":"https://…"}` | open the link in the system browser (`open` / `xdg-open`); only `http` and `https` |
| `{"type":"occlude","on":bool}` | pop-ups over native pages: hold (repeated every second as a lease) or release; see below. Per window: the message belongs to the window that sent it |
| `{"type":"occlusionPainted","seq":n}` | the shell painted the snapshots of occlusion `seq`; the pages are hidden |
| `{"type":"viewport","w":n,"h":n}` | the shell's CSS viewport, so the desktop can detect a top inset and place pages under it |

Every window has its own nonce, and every message is handled for the window it came from (a pop-out cannot act on the
main window). The per-launch nonce is added by wrapping `UserMessageHandler.prototype.postMessage` in the shell's own realm
(WebKit may hand out a fresh `messageHandlers` namespace after a garbage collection, which silently dropped later
messages when only that object was patched). App iframes are other realms: their messages carry no nonce and are dropped.

The nonce is 32 random bytes in hex, made fresh for each shell window when it opens (`new_nonce` in `src/ipc.rs`). Only
the shell's init script knows it, and that script runs in the main frame only. The desktop unwraps
`{"n": nonce, "m": message}` and drops anything else without an answer (`open_envelope` in `src/ipc.rs`, called from
`src/native/shell.rs`, which logs the drop at debug level). WRY injects `window.ipc` into every frame it controls, and on
Linux WebKitGTK reports the main frame's URL for iframe messages, so the origin check alone cannot tell an app iframe
from the shell; the nonce does.

**Rule for shell code.** Post only through `window.ipc.postMessage` in the shell's main frame. Do not post through a copy
of the handler taken in a subframe: a subframe is another realm, its handler is not wrapped, and the message is dropped.

**Tested.** On Linux (WebKitGTK), `scripts/smoke-linux.sh` runs `examples/smoke.rs`, whose sandboxed iframe posts bare
through `messageHandlers.ipc`, through `window.ipc` and with a guessed nonce; the script fails unless only the shell's own
link reaches `xdg-open`. Unit tests: `only_messages_with_the_nonce_are_accepted` (`src/ipc.rs`) and
`windows_script_runs_in_the_top_frame_only_and_wraps_webview2_ipc` (`src/scripts.rs`). macOS and Windows have not been
run yet; item 8 of the macOS checks below covers it.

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
  janitor asks the host every 5 s while pages exist), when their window closes, and on quit. Apps should call `closeAll {viewInstance}` when
  their view goes away.

### Where pages go

A page goes into the window of the frame that creates it: `viewInstance` `pop_<windowId>` is that pop-out, anything
else is the main window (`Registry::route`). Bounds, the occlusion state machine, the viewport inset, focus and
z-order are all per window, and `frames()` reports each page's `window`. A pop-out that is gone answers `not_found`, so
a late call from its dying frame cannot create a page in the main window.

`bounds` are the app iframe rect the shell reports (window CSS px at zoom 1; the shell multiplies by any zoom of its
own and rounds edges, `ui/shell/src/frame/rect.ts`) plus the app's container offset. The desktop maps them with
`src/geometry.rs`: `Viewport::to_window` (shell page zoom and the top inset learned from the shell's `viewport`
message, normally 0), `snap` to whole device pixels at the backing scale, and on macOS `appkit_frame` (bottom-left
origin unless the parent view is flipped), set directly with `setFrame` in f64. Pages are re-placed on every window
resize. Linux: each page is a `GtkOverlay` child whose exact rect is returned from `get-child-position` (with FILL
alignment; START alignment let the webview's natural width win, so pages could not shrink); there is no top inset, and the zoom
is the desktop's text scale (GNOME's Large Text, a font DPI over 96), by which WebKitGTK draws every page larger. The shell re-sends the
rect on every layout change: ResizeObserver, layout and sidebar signals, drags, CSS transitions, window resize and
full screen, coalesced per animation frame and only when it changed.

Full screen from the shell: `{type:"window", op:"fullscreen", value}` (the palette's "Full screen" and F11 on Windows and Linux). The
desktop acts only when the window differs from `value`, and refuses to enter while it is hidden, minimized or the launcher strip.
macOS uses the same AppKit toggle as the View menu; elsewhere the window goes borderless on its own monitor. The shell never
assumes it worked: it follows `__MINI_SHELL__.fullScreen(on)`. The Windows and Linux paths compile only on those systems and have
not been run on a real machine.

### Pop-ups over native pages (occlusion)

Protocol in CONTRACT § 5. Each window has its own state machine: a menu in a pop-out hides only that window's pages. `src/occlusion.rs` is the state machine (pure, unit tested): `on` snapshots the visible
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

### Automation (CONTRACT § 3.1.1)

The system engine implements the automation ops (`snapshot`, `input`, `frames`, `console`, `network`, the capture
areas, `answerDialog`, `answerPermission`, `answerAuth`, `answerFileChooser`, `inspect`, `setStorePolicy`, `overlay`)
and the events `dialog`, `permission`, `authRequest`, `fileChooser` and `console` (errors). `features.automation` in
`crates/mini-host/src/engines/mod.rs` reports only what a platform really does; anything else returns `unsupported`.

- One engine-neutral script, `assets/automation/page-agent.js`, runs in an isolated world (named `WKContentWorld` on
  macOS, a `UserScript` world on WebKitGTK, `Page.createIsolatedWorld` on Windows). Refs are `<docTag>-<n>` and die with
  the document (`stale_ref`). `page-hooks.js` feeds console and network logs where the engine cannot (see `autostate.rs`).
- Native input: Linux synthesizes GdkEvents for mapped pages (hidden pages use the script and report `trusted:false`);
  Windows uses CDP `Input.dispatch*`; macOS has none yet, so it reports `trustedInput:false`.
- Prompts wait in a shared table (`autoshared.rs`). Unanswered, they resolve safely: dialog dismissed and permission
  denied after 60 s, auth and file chooser cancelled after 120 s. Remembered permissions live in
  `<profile>/webdata/site-permissions.json` (memory only for `private`). Passwords from `answerAuth` are never logged.
- Third-party cookies default to blocked, per store (`create.thirdPartyCookies`, `setStorePolicy`).
- macOS: script ops, frames, overlay, console, timing-only network, viewport PNG capture and the cookie policy. Native
  input, dialogs, permissions, auth, file chooser and `inspect` are not done. Windows has no file chooser.
- Tests: `cargo test -p mini-desktop --lib`, `node --test assets/automation/test/page-agent.test.mjs`, and on Linux
  `tools/automation-check.sh` (Xvfb; fixtures in `tools/fixtures/automation/`; `MINI_WEBVIEW_MOCK_MEDIA=1` gives mock
  capture devices).

## Windows

Built with `cfg(windows)` in `src/win.rs` and branches in `native.rs`, `scripts.rs`, `ipc.rs`. Needs the WebView2
runtime (Evergreen; on Windows 11 and updated Windows 10 it is there); without it Mini says so in a message box and
offers the download page. What the Windows look decides (icon sizes, menu entries, messages, sizes) is plain code in
`src/winlook.rs`, tested on every system.

* **Webviews.** The shell webview and every page are WebView2 controls (`build_as_child` HWNDs, `set_bounds`) that
  share one environment and one user data folder, `<profile>/webdata/webview2`. Stores are separated by WebView2
  *profiles* in that environment: `mini-shell`, `mini-personal`, `mini-agent`; `private` uses an InPrivate profile.
* **Pop-outs.** Each pop-out has its own `build_as_child` shell control in the shared environment (profile `mini-shell`),
  and its pages are children of its own window. Not run on Windows yet; check that a pop-out opens, its pages follow it
  and closing it closes them.
* **Window.** No native frame: the shell draws the drag strip and the caption buttons (`titlebar.rs`). Shadow, rounded
  corners, the thin border (dark when the shell theme is dark: `set_theme`), Aero Snap and the left, right and bottom
  resize edges stay Windows' own, and tao keeps a maximized window off the taskbar. `src/win_frame.rs` adds what a window
  whose inside is all web view lacks: the top resize edge (a see-through strip over the web view, gone while maximized),
  whether the window is in front (from `WM_ACTIVATE`; tao's `Focused` follows the keyboard into the web view, so on Windows
  it is ignored), a smallest size that never exceeds the screen, and icons in the display's own sizes. The shell hears
  `__MINI_SHELL__.windowKey(on)` and `__MINI_SHELL__.maximized(on)` (on every change and with `{type:"windows"}`). The first
  window opens in the middle of the main screen, inside its work area (the screen less the taskbar), which is also what
  tiling and the menu bar window go by. The window itself has the shell's ground colour, so a resize or a new window never
  flashes white. Mica or Acrylic behind the shell is opt-in with `MINI_WINDOWS_BACKDROP=mica|acrylic` (`window-vibrancy`;
  the window becomes transparent, which is why it is not the default). Minimum size 960 x 600, state in `window.json` like
  the other platforms. No native menu bar; the shell's command palette and the usual accelerators cover it.
* **Moving between displays.** A window carried to a display with another scale keeps its logical size, so
  `resize_window` also looks at the scale (`geometry::same_layout`) and lays the web views out again in the new pixels.
* **Taskbar.** The process takes the name `dev.mini.Mini` (`winlook::AUMID`) before its first window (`src/win_start.rs`), and
  a background thread puts the same name on the installer's Start menu shortcut and on Mini pinned to the taskbar, so the pin,
  the window and the notifications are one program. Waiting requests put a blue dot on the main window's button (the
  Dock badge of macOS) with "3 requests waiting" for screen readers. A Store package is left alone.
* **Right-click.** Editable and selected text keep WebView2's menu, as on macOS (`assets/shell/text-context-menu.js`).
  `win::plain_context_menu` takes a browser's entries (Back, Reload, Save as, Print, Share, Inspect) out of it, also in app
  frames, and shows no menu where nothing else is left. Not with `dev_tools`, and not on Browser pages.
* **When Mini cannot start** (no WebView2, a profile another Mini holds, a window that will not open) and nobody would see
  the printed text, a message box says so (`winlook::start_message`); for WebView2, OK opens Microsoft's page. From a
  terminal, at sign-in and for a standalone app's engine there is no box.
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
  tests. The crate's unit tests, the Windows ones too, pass under Wine 9 (`cargo test -p mini-desktop --lib --no-run --target
  x86_64-pc-windows-gnu`, then the exe with `WebView2Loader.dll` beside it under `xvfb-run wine`). `-- --ignored by_hand`
  drags a real window's top edge, and shows the start messages. WebView2 does not run there: nothing with a
  web view in it has run on Windows.

Environment variables: `MINI_WINDOWS_BACKDROP` (`none` | `mica` | `acrylic`), `MINI_KEEP_CONSOLE`.

## File dialogs, held prompts and system-wide shortcuts

* **File upload.** `picker.rs` is the system open dialog (GTK `FileChooserNative`, `NSOpenPanel` as a sheet, `IFileOpenDialog`). The
  host-internal op `files.pick {viewInstance, multiple?, accept?}` (`Actor::System` only; the router blocks `files.` for apps) shows it
  over the window of that view and returns `{paths}` to the host, which gives them to a Chromium page (`Engines::set_file_picker`);
  the app never sees a path. The built-in engine's `answerFileChooser {pick: true}` uses the same dialog on Linux (WebKitGTK),
  Windows (CDP `Page.setInterceptFileChooserDialog` + `DOM.setFileInputFiles`, `auto_win.rs`) and macOS (`runOpenPanel` override in
  `auto_mac_ui.rs`). An agent's `pick: true` is refused here (`file_pick_gate`) as well as in the host.
* **`holdPrompt {id, requestId}`** pushes a pending prompt's backstop out by a full period, never past 30 minutes from when it was
  raised (`Prompts::hold`). `MINI_PROMPT_BACKSTOP_MS` shortens the backstops for tests.
* **macOS delegates (`auto_mac_ui.rs`).** Mini's `WKUIDelegate` and `WKNavigationDelegate` sit in front of wry's on page views
  (not on the shell, which keeps wry's media-capture grant for voice recording). They answer JavaScript dialogs, camera and microphone
  (`requestMediaCapturePermissionForOrigin`), location (WebKit's private `_webView:requestGeolocationPermissionForFrame:`), HTTP
  Basic, Digest and NTLM logins and the open panel by raising the usual prompts, and forward every other selector to wry's object
  (`respondsToSelector:` and `forwardingTargetForSelector:`), so navigation, downloads, new windows and the IPC still go to wry.
  WebKit holds delegates weakly, so the page keeps them. Native input is `NSEvent`s sent to the view; scrolling and keys without a
  hardware code return `unsupported` and the caller uses the page script.
* **System-wide shortcuts (`shortcuts.rs`).** IPC `{type:"shortcut.register", name, accelerator}` (native form
  `Control+Alt+Shift+Super+KeyM`) and `{type:"shortcut.unregister", name}`, main window only. Press and release go to
  `__MINI_SHELL__.shortcut(name, "down"|"up")`, the answer to `shortcutResult({name, ok, reason?})`, and the session's ability to
  `globalShortcuts({supported, reason?})` (pushed before each register answer). macOS, Windows and X11 use the `global-hotkey` crate;
  a Wayland session uses the `org.freedesktop.portal.GlobalShortcuts` portal (a grab through XWayland would register and never fire),
  one portal session per shortcut (a session binds once), and says `supported: false` when the portal or its backend is missing. There is no Hyper key: all four modifiers held together is
  the chord. Windows refuses F12 and the Office chords (Ctrl+Alt+Shift+Win with W, T, Y, O, P, D, L, X, N, Space), and any shortcut
  needs a modifier except F-keys. Test: `xvfb-run -a cargo test -p mini-desktop --test shortcuts_x11` (real X server, `xdotool`)
  and `--test shortcuts_portal` (the Wayland path against a stand-in portal on a private bus; needs `dbus-daemon`).
* **Inspector.** Checked under Xvfb with developer mode on: Chrome's DevTools frontend draws in Mini's inspector window ("Developer Tools — <page title>") for a
  Chromium page (Elements panel and a mirror of the page). `tools/desktop-check.sh` takes a screenshot (`6-inspector.png`). Loading the
  frontend can take longer than the 10 s answer limit of the `inspect` call on a loaded machine; the window still opens.

### Checks for the owner's Mac and Windows machine

Nothing below has run on real hardware; the code is compiled with `cargo check -p mini --target aarch64-apple-darwin` and
`x86_64-pc-windows-gnu`/`msvc` only. Run Mini, install the Browser, and:

macOS
1. In a native page run `alert("a")`, `confirm("b")`, `prompt("c", "d")` from the console of a test page: each raises a `dialog`
   event; `answerDialog` accept/dismiss gives the page the right result; no answer for 60 s dismisses.
2. A page calling `getUserMedia({audio:true, video:true})` raises `permission` for camera, then microphone; allow with `remember`
   and reload: no second prompt. Same for `navigator.geolocation.getCurrentPosition` (private delegate method: if it does nothing, WebKit
   renamed it).
3. A URL behind HTTP Basic auth raises `authRequest`; `answerAuth` with credentials loads it; cancel gives the 401 page. A site with a bad
   certificate still shows WebKit's own error (server trust is not intercepted).
4. A page with `<input type=file>`: clicking it raises `fileChooser`; `pick: true` as the person shows a sheet on the window and the
   file arrives; an agent's `pick: true` is `forbidden`.
5. `input` actions (`click`, `type`, `press Enter`, `hover`) on a visible page report `trusted: true` events (`isTrusted` in a test
   page); `scroll` falls back to the script; a page in a hidden tab falls back to the script.
6. Navigation, a download (Downloads folder), `window.open` and the shell's voice recording (microphone allowed without a prompt)
   still work, which shows the delegate wrappers forward to wry.
7. `Control+Alt+Shift+Cmd+M` registered as the voice shortcut fires from another app, down on press and up on release; Cmd+Shift+Space too.
8. Pop-out windows (`slot: "window"`) open, follow the title, move back, and close with their page; the shell rejects an IPC message
   without the launch nonce (an app iframe cannot post one).

Windows
1. `<input type=file>` on a built-in page: `fileChooser` event, `pick: true` shows the Windows open dialog, the file arrives; cancel
   clears the input. Same for a Chromium page (`files.pick`).
2. `Ctrl+Alt+Shift+Win+M` as the voice shortcut fires from another app with press and release (the crate polls for the release every
   50 ms); the recorder refuses `Ctrl+Alt+Shift+Win+W` (Microsoft 365) and F12.
3. Pop-outs and the IPC nonce as in the macOS list (items 8); `setStorePolicy` may answer `unsupported` on an older WebView2 runtime.
4. A Chromium pack started from a signed artifact with `publisher` set: the PowerShell Authenticode check passes; a changed binary refuses
   to start with reason `signature`.
5. The window's frame: drag the very top edge up and the top corners outwards (the pointer turns into a resize arrow); all four edges at
   100, 150 and 200 %. Maximize: the taskbar stays visible (also when it hides itself), and the top edge no longer resizes.
6. Click another program: the title bar and side bar of Mini fade; click back: they return. Press Ctrl+Shift+K in another program: the
   palette opens on the screen with the pointer, takes typing, and closes with a click elsewhere. With Mini in front, no toast appears.
7. Carry the window between a 100 % and a 150 % display: the shell and an open Browser page fill the window and are sharp at once. On a
   1366 x 768 screen at 125 %, start with a new profile: the whole window is above the taskbar.
8. Right-click in the Agent's text field: spelling, Undo, Cut, Copy, Paste, Select all, and nothing of a browser's. Right-click an empty part
   of Mini and of an app: no menu.
9. Taskbar and Alt+Tab: the icon is sharp at 100, 125 and 150 %. Pin Mini, quit, start it from the pin (twice, if the pin is from an
   older Mini): one button, not two. With a request waiting the button has a blue dot; answer it and the dot goes.
10. Dark theme: open a pop-out and drag the window's edge fast: no white or black shows. The first start of the day too.
11. Rename the WebView2 Runtime's folder (or use a Windows without it) and double-click `mini.exe`: the message comes, OK opens
    Microsoft's page. The same from a terminal prints the text and shows no box.
12. The menu bar window of the notification-area icon opens above the taskbar, on the taskbar's own screen.

## Background Mini (AK20, D27)

Settings > General > Background has two switches, both **off** by default: *Keep Mini running in the background* and *Start Mini at login*. The org policy `background.allow` (`false`) locks both off. Code: `background.rs` (decisions, icon menu model), `login.rs` (login items), `tray.rs` (the icon, `tray-icon` crate, MIT or Apache-2.0), `bgrun.rs` (watcher and main-thread glue), `mini-host/src/background.rs` (settings, policy, glance counts, pause).

| | macOS | Windows | Linux |
| --- | --- | --- | --- |
| Icon | menu-bar extra (`NSStatusItem`, template image) | notification-area icon | StatusNotifierItem over D-Bus (`ksni` backend; needs a tray host; GNOME needs the AppIndicator extension) |
| Click | left click opens the menu bar window, right click shows the menu | same | the host's "activate" opens the menu bar window; the host draws the menu, which has "Chat, build or note…" for hosts that never send it (GNOME) |
| Start at login | `SMAppService.mainApp` (macOS 13+); LaunchAgent plist `~/Library/LaunchAgents/dev.mini.Mini.login.plist` only when `SMAppService` cannot work | `HKCU\...\Run` value `Mini` = `mini.exe [--profile DIR] --background` | `$XDG_CONFIG_HOME/autostart/mini.desktop` |
| Dock | hidden (activation policy accessory) while no window is open, back with the next window | - | - |
| Tested here | compile-only (`aarch64-apple-darwin`) | compile-only (`x86_64-pc-windows-gnu`) | run under Xvfb (process lifetime, schedule fires), file formats on disk |

* **Closing the last window** with the setting on and the icon up hides the main window (its shell and pages stay alive, so showing it again restores everything and reloads nothing); pop-outs stay open. With the setting off, or no icon on screen, Mini quits as before. "Quit Mini" in the icon menu (and Cmd-Q, SIGTERM) ends the host, helpers and workers.
* **The icon cannot be hidden** while the setting is on: the app has no switch for it. If the desktop has no tray host (Linux), the switch is disabled with the reason, and a stored `true` makes Mini quit with its last window rather than run invisibly.
* **Icon menu** (`background::menu_model`): Open Mini, on Linux "Chat, build or note…" (the menu bar window), a status line (counts of routines and helpers), approvals waiting, Pause background work for 1 hour / Resume, Settings, Quit Mini. Counts only; while Mini is locked only Open, "Mini is locked" and Quit. The tooltip is the constant `Mini`. Pause: routines skip their turns, helpers are stopped and cannot start, until the hour ends or Resume (in memory, so Quit ends it).
* **Login launch**: Windows, Linux and the LaunchAgent pass `--background`; with the setting on Mini then opens with no window. `SMAppService.mainApp` cannot pass an argument, so on macOS Mini counts as login-launched when the item is enabled and the process started within 2 minutes of the console login (`utmpx`). A wrong guess is safe (a window shows, or Mini waits in the menu bar).
* **Unregistering**: turning the switch off removes the entry. `mini` has no uninstall hook of its own: the Windows installer deletes the Run value, `install.sh --uninstall` deletes the autostart file, and for macOS a removed `Mini.app` takes its `SMAppService` item with it (a LaunchAgent plist, if the fallback was used, is removed by turning the switch off before uninstalling; the Homebrew formula has no hook for it).
* **`SMAppService` and signing.** Apple's pages (SMAppService, `mainApp`, `register()`, `Status`, read 2026-11-08) say that `mainApp` is macOS 13+, that the app launches at later logins "subject to user approval", that `register()` throws `kSMErrorAlreadyRegistered` / `kSMErrorLaunchDeniedByUser`, and that `requiresApproval` means the person must act in System Settings. They say **nothing** about ad-hoc or self-signed apps; a third-party implementation reports it needs a real `.app` bundle. Mini therefore calls it only from inside a `.app` bundle, shows `requiresApproval` as "Allow Mini in System Settings > General > Login Items", and falls back to the LaunchAgent when the class is missing, Mini is not in a bundle, or the service is `notFound`. How an ad-hoc or self-signed build behaves is not verified: check it (list below).
* **Notifications with no window.** Delivered through the host's notification channel (next section) when the person has turned on Settings > Notifications; with no window nothing is "focused", so they are not held back.

### Checks for background Mini

Automated: `cargo test -p mini-desktop --lib` (close decision, Dock rule, icon menu, login rules per backend, file formats, policy lock in `mini-host`), and `crates/mini-desktop/scripts/background-linux.sh` (Xvfb + a private session bus; `MINI_TRAY_HOST=assume`).

Manual on a Mac (a signed `Mini.app`; repeat with an ad-hoc signed build):
1. Settings > General > Background: both switches are off. Turn on *Keep Mini running*; the Mini mark appears in the menu bar. Close the window: the Dock icon disappears, the menu-bar icon stays. Left click the icon: the window returns exactly as it was (no reload) and the Dock icon returns. Right click: the menu shows counts only.
2. With a routine due, close the window and wait: it still runs (Settings > Activity later). *Pause background work for 1 hour* then Resume. *Quit Mini* ends the process (Activity Monitor).
3. Turn on *Start Mini at login*: Mini is listed in System Settings > General > Login Items & Extensions. Switch it off there: Settings shows "Allow Mini...". Log out and in with Keep running on: Mini starts with no window. Turn the switch off: the item is gone from Login Items.
4. Org `background.allow = false` (Portal > Policies > Background): both switches are locked off, and closing the window quits.
5. Launch Mini again (Spotlight) while it is hidden: the window opens.

Manual on Windows: the same, with the icon in the notification area (Win11 may put it in the overflow; drag it out), left click opens, right click shows the menu; Startup apps (Settings > Apps > Startup) lists Mini; uninstall removes the Run value (`reg query HKCU\Software\Microsoft\Windows\CurrentVersion\Run /v Mini` fails afterwards); the window opens hidden after sign-in with the setting on; WebView2 works in a window that was never shown.

Manual on a Linux desktop: KDE/XFCE/Cinnamon show the icon; on stock GNOME the switch is disabled with the reason, and works after installing the AppIndicator extension; `~/.config/autostart/mini.desktop` exists exactly while *Start at login* is on.

## Native notifications (P3d, D27)

Settings > Notifications (off by default) lets Mini tell the person about a pending request, an app's alert (`notify/toast` with `deliver: true`, an activity at `high` or `urgent`) or a finished long task through the operating system, when no Mini window has their attention, including in background Mini. The host decides (`mini-host/src/delivery.rs`: focus, Do Not Disturb, rate limits, coalescing, privacy level, click route; CONTRACT § 3.11 "Native notifications"); this crate draws (`src/notifications/`). The app reports its windows to the host (`Delivery::set_windows`, from the `Focused` events and the hide/show of the main window) and wires a platform backend to the host's channel at start (`notifications::start`, on the main thread).

| OS | Mechanism | Click | Permission and Do Not Disturb | Status |
| --- | --- | --- | --- | --- |
| Linux | freedesktop Notifications over D-Bus with `zbus` (already a dependency; `notify-rust` would add a second D-Bus stack, so it is not used). `replaces_id` updates a banner in place, `desktop-entry = mini`, urgency 2 for urgent. The XDG portal (`org.freedesktop.portal.Notification`) is only needed in a sandbox and is not used | `ActionInvoked` (`default`) when the server lists `actions` | no per-app permission; KDE `Inhibited` property or GNOME `show-banners` (`gsettings`) for Do Not Disturb, else unknown | tested against a mock server on a private bus (`cargo test -p mini-desktop --lib notifications`; skipped without `dbus-daemon`) |
| Windows | WinRT toasts under the AppUserModelID `dev.mini.Mini`; one thread owns the WinRT objects. Same tag and group replace a toast | `Activated` event (while Mini runs) | `ToastNotifier.Setting`; `SHQueryUserNotificationState` for busy, presentation and Focus assist | compile-checked only (`cargo check -p mini --target x86_64-pc-windows-gnu`) |
| macOS | `UNUserNotificationCenter` from a `.app` bundle (bundle id `dev.mini.Mini`). A bare binary has no bundle and the framework would raise an exception, so it uses `osascript display notification` (glance text, no click, no update in place, attributed to Script Editor) | delegate `didReceiveNotificationResponse` | `requestAuthorization(alert, sound)` the first time it is turned on; the system holds banners back during a Focus (not readable, so unknown) | compile-checked only (`cargo check -p mini --target aarch64-apple-darwin`) |

**AppUserModelID (Windows).** Windows files a toast under an AppUserModelID: it gives the toast its name and icon and the "Mini" entry in Settings > System > Notifications. The installer (`packaging/windows/mini.nsi`, `AUMID`) writes `HKCU\Software\Classes\AppUserModelId\dev.mini.Mini` (`DisplayName`, `IconUri`, `ShowInSettings`) for the current user and removes it on uninstall; no administrator rights. A portable `mini.exe` that was never installed writes the same key itself the first time notifications are used and calls `SetCurrentProcessExplicitAppUserModelID`. Keep the three in step: the NSIS define, `AUMID` in `notifications/windows.rs`, and the macOS bundle id. The Start menu shortcut gets the same id (`System.AppUserModel.ID`) from Mini itself at its next start (`src/win_start.rs`).

**macOS signing.** No `Info.plist` key is needed for notifications. The permission is keyed on the bundle id, which stays stable because the D12 self-signed identity gives a stable designated requirement. An ad-hoc build works but the system may forget the permission when the code hash changes; that is what check 4 below looks at. The state is shown in Settings > Notifications ("Turned off for Mini ... System Settings > Notifications > Mini").

**Privacy.** Default text is the app's name and a neutral line ("1 approval waiting", "3 new notifications", "Task finished"). The request summary, toast text or activity title (120 characters) appears only with Show details (global or per app) and when the org's `notifications.details` is not `never`. While Mini is locked or Presenting is on, a notification says only "Something needs you". Never `expanded` text, rows, chats, terminal text or vault content. Third-party apps are muted until allowed per app; requests and Mini's own apps are on.

### Checks for notifications

Automated: `cargo test -p mini-host --lib delivery` (focused vs unfocused vs no window, privacy level to text, per-app and org choices, coalescing, rate limits, Do Not Disturb, test notification, click routes, event rules), `cargo test -p mini-host --test delivery` (a real host: off by default, authorisation on first use, glance text, click opens the app's view, focus holds it back, Mini's Do Not Disturb), `cargo test -p mini-desktop --lib notifications` (Linux D-Bus mock server; Windows toast XML escaping runs on Windows), and `ui/shell` `notificationsLogic.test.ts`.

Manual on a Mac (a signed `Mini.app` built with the self-signed identity of D12; repeat with an ad-hoc build, and once from the bare `target/release/mini` for the fallback):
1. Settings > Notifications: the switch is off. Turn it on: macOS shows the "Mini would like to send you notifications" prompt once. Allow. The line reads "Your computer allows notifications from Mini."
2. System Settings > Notifications lists Mini (not "Script Editor"). Choose Banners or Alerts. *Send a test notification*: a banner "Mini / This is a test notification" appears even though Mini is frontmost; click it: Mini comes forward on Settings > Notifications.
3. Switch to another app (Mini unfocused), have an agent action raise a request: after about two seconds the banner "Notes / 1 approval waiting" appears; a second request within ten seconds changes the same banner to "2 approvals waiting" without a second banner; clicking it opens Requests. Decide the requests in Mini: the banner leaves Notification Centre.
4. Deny the prompt (or switch Mini off in System Settings > Notifications, or reset with `tccutil reset All dev.mini.Mini`): Settings shows the "turned off for Mini" line with the System Settings path and nothing crashes. Install an update over the app and check the permission is kept (self-signed identity) or is asked again (ad-hoc).
5. Show details on: the request text appears in the banner. Presenting on, or Mini locked: "Mini / Something needs you". Turn on a Focus mode: no banners except what Focus allows.
6. Close the window with *Keep Mini running* on (Dock icon gone): a request still produces a banner and clicking it brings the window back on Requests. Org `notifications.details = never`: Show details is locked off.
7. Bare binary: *Send a test notification* shows a banner attributed to Script Editor; clicking does nothing (known).

Manual on Windows (the NSIS installer, then the portable exe):
1. Install with `Mini-setup.exe`; `reg query HKCU\Software\Classes\AppUserModelId\dev.mini.Mini` shows `DisplayName = Mini`. Settings > Notifications: turn on, *Send a test notification*: a toast titled Mini with the Mini icon; Windows Settings > System > Notifications lists "Mini". Click the toast: Mini opens on Settings > Notifications.
2. With another window focused, raise a request: "Notes / 1 approval waiting"; raise another: the same toast updates in the action center. Click: Requests.
3. Turn on Focus assist (Priority only or Alarms only): no toast for a normal item (`SHQueryUserNotificationState` reports it); an urgent one is still sent and Windows decides. Turn Mini off in Windows Settings: Mini shows "Notifications are turned off for Mini on this computer."
4. Run the portable `mini.exe` (not installed): the first use creates the registry key and the toast shows "Mini"; uninstalling the installed copy removes the key (portable runs recreate it).
5. Close the window with *Keep Mini running*: a toast still arrives and clicking it brings the window back.

Manual on Linux: with GNOME, KDE, and a bare notification daemon (`dunst`, `mako`): the test notification appears as "Mini" with the Mini icon, an "Open Mini" click (or the banner itself) opens Settings; a second request updates the first banner. GNOME *Do Not Disturb* on (`gsettings get org.gnome.desktop.notifications show-banners` is `false`) and KDE *Do not disturb*: nothing is shown for a normal item. Without a notification service Settings shows "No notification service is running."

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
and the lease. Then pops the view out into a second native window and checks that the page is placed in it (not in the main window)
and aligned with that window's iframe, that its menu hides only its own page, and that "Move back to main window" and
Ctrl+W close the window and its page. Screenshots `1-page.png`, `2-palette.png`, `3-menu.png`, `4-after.png`,
`5-popout.png`, `6-popout-menu.png`, `7-after-close.png`. `Ready::shell_eval`, `Ready::shell_eval_in(window, ..)`,
`Ready::windows` and `Ready::frames` (with each page's `window` and a `windows` list) exist for this.

`tools/desktop-check.sh` does the same with the real `mini` binary: it pops Notes and the Browser out through
`POST /views/open` (`slot: "window"`), moves the Browser's tab into its pop-out the way "Move to new window" does
(`params: {tabId, adoptFrom, moveTab}`, not a click at a pixel offset), asserts that the pop-out made its own page (a native
page cannot change window: a new id, the old one gone), closes each window with Ctrl+W and asserts that the window, its page
and nothing else went away and that WebKit logged no errors.

`tools/desktop-edit-keys.sh` (macOS) checks the Edit menu's chords in the real window with a key pressed through the
OS. It runs `examples/drive.rs` on Canvas, draws three shapes, presses Command-A and asserts that no page text is
selected, that no selection popover opened and that Backspace then removes all three shapes; then it types into the
shell's command bar, presses Command-A and asserts that the field's text is selected. The key is the driver's `oskey`
op (`Ready::os_key`): a Quartz event posted to the driver's own process, so AppKit routes it like the keyboard (key
equivalents, the menu bar, then the view with the keyboard) and no other app receives it. The driver's `key` op
cannot stand in for it: it hands the key to the web view directly and passes with or without the menu bar's cooperation.

```bash
pnpm build && git checkout packages/catalog.json     # the shell and the packages
cargo build -p mini-desktop --example drive
tools/desktop-edit-keys.sh                           # or: tools/desktop-edit-keys.sh path/to/drive
```

It prints a line starting `SKIP:` and exits 0 when it cannot run: not macOS, macOS has not let the process post events
(System Settings > Privacy & Security > Accessibility, for the terminal that runs it), or its window is not in front.
It opens a window, so it is not part of `pnpm test` or `cargo test`.

## Smoke test (Linux)

```
crates/mini-desktop/scripts/smoke-linux.sh [output-dir]
```

Builds `examples/smoke.rs`, runs it under `xvfb-run` (real window, real WebKitGTK), installs a tiny app through the
host API, drives a child webview through the capability (create, eval, find, fill, navigate, setBounds, zoom,
uninstall closes pages), checks that shell IPC reaches a fake `xdg-open` and an app iframe's IPC does not (no nonce),
and saves `screenshot.png` when ImageMagick's `import` exists. It also covers cookies: the page sets one, `cookies.export` lists it, the store is cleared, `cookies.import`
restores it and the page sees it again; HttpOnly, SameSite and expiry survive; apps and `private` are refused. Only
names and counts are printed.

## Layout

| file | what |
| --- | --- |
| `src/app.rs` | `run`, `run_with`, the event loop, shutdown |
| `src/capabilities.rs` | live session reports and built-in browser feature flags |
| `src/platform.rs`, `src/platform/` | shared desktop operations and the Linux, Windows and macOS backends |
| `src/native/shell.rs`, `appearance.rs`, `auxiliary.rs`, `overlays.rs` | shell construction, window effects, floating windows and page visibility |
| `src/native/pages.rs`, `stores.rs`, `inspector.rs` | child page commands, browser data and developer tools |
| `src/native/browser.rs` | browser profiles, page automation, capture, inspection and policy |
| `src/native.rs` | main-thread window and webview code: all windows (main and pop-outs), their pages, occlusion and viewport (macOS `build_as_child`, Linux `GtkOverlay`) |
| `src/cap.rs` | the `host.webview` capability, routing, janitor |
| `src/ops.rs` | op parsing and validation, bounds, URL policy |
| `src/geometry.rs` | shell CSS rect → native frame (zoom, inset, device pixels, AppKit flip), traffic light origins |
| `src/occlusion.rs` | the pop-ups-over-native-pages state machine |
| `src/registry.rs` | ownership and page state; the window table and `route` (`viewInstance` to window) |
| `src/scripts.rs` | injected JavaScript (init, eval wrapper, find, fill) |
| `src/events.rs` | `webview.event` |
| `src/ipc.rs` | shell IPC messages, `window.open` requests and the pop-out URL, `openExternal` |
| `src/window_state.rs` | `window.json` (main) and `windows.json` (pop-outs): placement, cascade, clamping |
| `src/cookies.rs` | cookie type, validation, JSON and per-engine conversions (platform neutral, unit tested) |
| `src/gtk_window.rs`, `src/gtk_appearance.rs` | Linux windows: title bar colours, content size, icons, focus, page menu, spell checking; light, dark and accent |
| `src/gtk_cookies.rs` | Linux cookie export/import (`cfg(target_os = "linux")`) |
| `src/win.rs` | Windows: backdrop, title bar theme, the right-click menu, snapshots, cookies, folders, links, random bytes (`cfg(windows)`) |
| `src/winlook.rs` | Windows, decided without Win32 and tested everywhere: icon sizes, the smallest size, menu entries, start-up messages, shortcuts |
| `src/win_frame.rs`, `src/win_start.rs` | Windows: the frame, activation and icons of Mini's windows; the start-up message and the taskbar name (`cfg(windows)`) |
| `src/notifications/` | native OS notifications: `mod.rs` (backend trait, wiring to the host), `linux.rs` (+ mock-server tests), `macos.rs`, `windows.rs` |
| `src/macos.rs` | menu bar, glass (`NSVisualEffectView`), traffic lights, appearance, page frames, snapshots (`cfg(target_os = "macos")`) |
