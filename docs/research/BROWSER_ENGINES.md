# Browser engines for Mini: system webview, WebKit and Chromium as mini apps

Status: study plus a working spike, 2026-11-07. Owner: engines agent. Every number below was either measured in this repo's container (marked **measured**) or taken from the source linked next to it. Sources are listed at the end.

## 1. The decision in one page

**The question.** Can Mini have more than one Browser mini app: today's system webview, a WebKit build, and a downloadable Chromium? Each would be installed and uninstalled from the marketplace, and each would be worked toward feature parity later.

**Answer: yes.** The clean way is not three Browser apps. It is **one Browser UI app plus installable *engine packs***. An engine pack is a new package kind: a signed, per-platform native helper, downloaded on demand and run out of process. It speaks the `host.webview` op set Mini already has (CONTRACT § 3.1), so the Browser UI picks an engine per profile or per tab without code changes. "System" is the engine that is always there and costs nothing.

**The spike proves the Chromium half end to end, here.**

* A new host capability, `host.service`, runs app-owned helpers. It ships with a token-checked loopback proxy.
* A new app, `apps/browser-chromium`, runs a real Chrome for Testing 157 build that was downloaded from the CfT JSON endpoint into the app's own folder. It drives that build over CDP: tabs, navigation, back/forward, and screencast frames drawn to a canvas. Mouse, wheel and keyboard input are forwarded back.
* Uninstalling the app kills the engine and deletes its folder.

| | System webview (today) | Dedicated WebKit pack | Chromium pack |
| --- | --- | --- | --- |
| Download | 0 | 65–106 MB (Playwright WebKit builds) | 197–211 MB (CfT `chrome`), 105–128 MB (`chrome-headless-shell`), 135–333 MB (CEF minimal) |
| RAM, 1 page | WebKitGTK: 117–196 MB PSS, 3 processes (**measured**) | about the same as the system engine | 388–397 MB PSS for one blank tab, 12 processes (**measured**, CfT 157 headless) |
| Idle CPU | ≈ 0 | ≈ 0 | 1.6 % hidden, 3.6–3.7 % static and visible, 59–74 % of a core while animating over screencast (**measured**) |
| Extensions | Safari-style `WKWebExtension` (macOS 15.4+) | same API, if you ship your own WebKit you also maintain it | Chrome extensions (CfT/Chromium `--load-extension`, CDP `Extensions.loadUnpacked`) |
| Automation | WebKit inspector; `eval` today | Playwright's WebKit protocol | CDP (Playwright/Puppeteer-grade) |
| Windows | WebView2 (Chromium) | no system WebKit; WinCairo port only | yes |

**Recommendation.**

1. Keep the **system webview as the default** engine. It is the lightest by far, and Mini's budget is about RAM, CPU and disk.
2. Ship **Chromium as the first engine pack**, for sites that need Chrome, for Chrome extensions, and for agent automation over CDP.
   * **Phase 1 (now, the spike):** Chrome for Testing in headless mode, driven over CDP, shown through screencast. It is good for agent browsing and "open this one site in Chromium".
   * **Phase 2:** move the pixel path to a native CEF helper with off-screen rendering and shared GPU textures, for daily browsing.
3. Treat a **dedicated WebKit pack as low priority.**
   * On macOS the system *is* WebKit.
   * On Linux the system is WebKitGTK.
   * On Windows the only WebKit is a WinCairo/Playwright build: a large maintenance burden for a small audience.

The phased plan and its risks are in § 10.

## 2. What exists today

The Browser app (`apps/browser`) calls `host.webview` (`create`, `navigate`, `setBounds`, `show`/`hide`, `back`/`forward`/`reload`/`stop`, `close`, `eval`, `find`, `zoom`, `list`, plus `webview.event`). `mini-desktop` places native child views over the app iframe's rectangle: `WKWebView` children on macOS, and `WebKitGTK` views in a `GtkOverlay` on Linux (`crates/mini-desktop/README.md`). In `mini serve` the SDK falls back to an iframe. The shell already handles native views drawn above HTML: it snapshots and hides them while an overlay is open (CONTRACT § 5, "Pop-ups over native pages"). Any new engine must take part in that occlusion protocol.

## 3. The three options

### 3a. System webview (today)

* **macOS: WKWebView.** It shares the OS's WebKit: no download, security updates come with macOS, and media codecs and FairPlay come from the OS.
  * Web Inspector is now a public opt-in. `isInspectable` exists since macOS 13.3 / iOS 16.4, is off by default, and is set per view ([WebKit blog](https://webkit.org/blog/13936)).
  * Web extensions are now a public API. `WKWebExtension` (with `WKWebExtensionController` and `WKWebExtensionContext`) is available on macOS 15.4 / iOS 18.4 and later ([Apple docs](https://developer.apple.com/documentation/webkit/wkwebextension.md)). So "fuller features" on macOS mostly means adopting public APIs Mini does not use yet.
  * Some private SPI is still tempting: a custom data-store location before macOS 14, `_setDeveloperExtrasEnabled`, and process-pool tuning. Private SPI risks App Store rejection and breakage on OS updates. The desktop README already notes that wry's `devtools` feature uses a private API and is off in release builds.
* **Linux: WebKitGTK.** It is the distro package, shared by all apps; here it is 2.52.6 (**measured**: `dpkg`). The libraries take about 122 MB on disk (`libwebkit2gtk-4.1` 91 MB plus `libjavascriptcoregtk-4.1` 31 MB, **measured**), already paid by the system. The effective license is LGPLv2+ ([webkit-gtk list](https://lists.webkit.org/pipermail/webkit-gtk/2016-June/002715.html)); linking it dynamically is fine.
* **Windows (future): WebView2** is Chromium. On Windows the "system" engine and the "Chromium" engine are the same family.

### 3b. A dedicated WebKit engine

What it means differs per platform:

* **macOS.** There is nothing to download. A "WebKit engine pack" would be WKWebView with features the system app does not turn on yet (`WKWebExtension`, `isInspectable`, separate data stores). That is a capability of the existing engine, not a new engine. Shipping your *own* WebKit.framework on macOS (as Playwright does for testing) is possible, but it duplicates the OS copy, loses OS media and DRM integration, and you then own its security patching.
* **Linux.** WebKitGTK is the desktop port. **WPE WebKit** is the embedded-device port: graphics and input are abstracted behind backends (`libwpe`, with WPEBackend-fdo as the freedesktop.org/Wayland reference), and its API "is very similar to the WebKitGTK API" ([WPE overview](https://wpewebkit.org/blog/02-overview-of-wpe.html)). WPE renders off screen into buffers the embedder composites, which is the WebKit analogue of CEF's off-screen rendering. A WPE helper is the most realistic dedicated-WebKit engine pack on Linux: it gives a newer WebKit than the distro's, with the same pixel-sharing design as the Chromium pack (§ 5).
* **Windows.** There is **no system WebKit**. The redistributable upstream port is **WinCairo**: 64-bit only, WebKit2. "Microsoft Playwright ships a modified version of it" ([Fujii, WebKit on Windows](https://fujii.github.io/2019/07/05/webkit-on-windows)). Playwright's builds speak Playwright's own WebKit inspector protocol over a pipe ([ferridriver's WebKit backend](https://docs.rs/crate/ferridriver/latest/source/src/backend/webkit/mod.rs)). There is no stable embedding SDK. Current Playwright WebKit 27.2 (revision 2388) zips are **65.4 MB (win64), 85.2 MB (mac-15-arm64), 106.1 MB (ubuntu-24.04)** (**measured**, HTTP HEAD on `cdn.playwright.dev`). They are testing builds: no codecs or DRM, and no security update promise.

**Verdict.** A WebKit pack is worth it only for (a) Windows users who want Safari rendering, or (b) Linux users on old distros. Both are small groups, and the cost is a maintained WebKit fork. Spend the effort on the system engine's public APIs (extensions, inspector) instead.

### 3c. A downloadable Chromium engine

| Approach | What you ship | Pixels | Input / IME / a11y | Fit for Mini |
| --- | --- | --- | --- | --- |
| **Chrome for Testing + CDP** (the spike) | Google's CfT zip, unmodified | `Page.startScreencast` JPEG frames over WebSocket, or a headful window | `Input.dispatch*`; IME through `Input.imeSetComposition`/`insertText`; no native a11y | Easiest, no build farm. Good for agents and "open in Chromium". Screencast costs CPU (§ 7) |
| **CEF** (Chromium Embedded Framework) | `libcef` plus resources, built by CEF/Spotify CDN, BSD-licensed wrapper | Off-screen rendering: `OnPaint` (CPU BGRA buffer) or `OnAcceleratedPaint` (shared GPU texture) | Full: `SendMouse/Key events`, `ImeSetComposition`, `OnImeCompositionRangeChanged`, an accessibility handler | Best long-term native engine. A small C++/Rust helper per platform |
| **Chromium Content API** | Your own Chromium build of `//content` (what Electron does) | Whatever you build | Full | Most control, but a Chromium build farm and a 6-weekly rebase. Too heavy for Mini |
| **Electron-style** | A Chromium plus Node runtime per app | Own windows | Full | Mini's architecture rules out Electron ("no Electron", ARCHITECTURE.md). Its lesson is that the Content module is the embeddable layer: Electron "does not need to modify Chromium's code under most cases" ([Electron internals](https://electronjs.org/blog/electron-internals-building-chromium-as-a-library)) |

**CEF details that matter.**

* Off-screen rendering with `shared_texture_enabled` delivers each frame as a GPU texture handle instead of a CPU buffer. On macOS it is an IOSurface (`shared_texture_io_surface`; see the [bevy_cef render handler](https://docs.rs/crate/bevy_cef_core/0.13.0/source/src/browser_process/renderer_handler.rs)). On Windows it is a D3D11 shared texture. On Linux it is a dmabuf (the [`cef` crate's texture import](https://docs.rs/crate/cef/latest/source/src/osr_texture_import/mod.rs) handles all three).
* The older CEF header documents `OnAcceleratedPaint` as Windows-only ([cef_render_handler.h mirror](https://third-party-mirror.googlesource.com/cef/+/refs/heads/master/src/include/cef_render_handler.h)). macOS and Linux support was added later, so pin a CEF version that has it.
* The same header gives the IME hooks: `OnImeCompositionRangeChanged` reports "the bounds of each character in view coordinates", which is what you need to place the IME candidate window. It also gives an accessibility handler and `GetScreenInfo` with a device scale factor.
* CEF builds are large. Stable CEF 156 *minimal* distributions are **135.0 MB (macosarm64), 175.0 MB (windows64), 333.4 MB (linux64)**, compressed `.tar.bz2` (**measured** from `cef-builds.spotifycdn.com/index.json`).

**Chrome for Testing details.**

* CfT has JSON endpoints, e.g. `last-known-good-versions-with-downloads.json` and `latest-versions-per-milestone-with-downloads.json`. Builds exist for `linux64`, `linux-arm64` (since 153), `mac-arm64`, `mac-x64`, `win32` and `win64`, each as `chrome`, `chromedriver` and `chrome-headless-shell` ([CfT README](https://github.com/GoogleChromeLabs/chrome-for-testing)).
* Stable is **157.0.8103.38** today. `chrome` zips are **203.5 MB (linux64), 196.6 MB (mac-arm64), 210.6 MB (win64)**; `chrome-headless-shell` zips are **128.2 / 104.8 / 126.5 MB** (**measured**, HTTP HEAD).
* The linux64 zip downloaded in **1.6 s** here and unpacks to **409 MB**: the `chrome` binary alone is 293 MB, `locales` 50 MB, and the zip even includes `WidevineCdm` (21 MB) (**measured**).
* CfT is meant for testing: it does not auto-update and is not a consumer browser. Its advantage is that `--load-extension` still works: Chrome 137 removed that flag from branded Chrome but "will continue to function as before in non Chrome brands, such as Chromium and Chrome For Testing" ([chromium-extensions PSA](https://groups.google.com/a/chromium.org/g/chromium-extensions/c/1-g8EFx2BBY/m/S0ET5wPjCAAJ?hl=ru)).

## 4. How a native engine fits "mini apps": the engine pack

### 4.1 Package kind

An engine pack is a normal `.minipkg` (so the marketplace, portal approval, install review, scopes and uninstall all work unchanged) with one new manifest block:

```jsonc
{
  "schema": "mini.app/v1",
  "id": "dev.mini.engine.chromium",
  "name": "Chromium engine",
  "category": "browser",
  "engine": {
    "protocol": "mini.webview/1",            // the host.webview op set + events (CONTRACT § 3.1)
    "family": "chromium",                    // chromium | webkit
    "version": "157.0.8103.38",
    "artifacts": {                           // fetched on first use, never inside the .minipkg
      "mac-arm64": { "url": "https://…/engine-mac-arm64.zip", "sha256": "…", "size": 196600000, "entry": "Engine.app/Contents/MacOS/engine" },
      "linux64":   { "url": "https://…/engine-linux64.zip",   "sha256": "…", "size": 203500000, "entry": "engine/chrome" },
      "win64":     { "url": "https://…/engine-win64.zip",     "sha256": "…", "size": 210600000, "entry": "engine\\chrome.exe" }
    },
    "pixels": ["iosurface", "dxgi", "dmabuf", "screencast"],   // what the helper can deliver (§ 5)
    "features": { "extensions": "chrome", "devtools": "cdp", "widevine": false, "codecs": ["vp9", "av1", "opus"] }
  },
  "capabilities": [ { "id": "host.service", "commands": ["${dataDir}/engine/…"], "reason": "Run the engine" } ]
}
```

* **The `.minipkg` stays tiny.** The spike's is 31 KB; CONTRACT § 1 caps packages at 50 MB. The artifact is downloaded **on demand** the first time a profile or tab picks the engine. The host shows progress in the island, verifies `sha256`, and unpacks to `<profile>/services/<appId>/engine/` (the `${dataDir}` of § 4.3).
* **Signatures.** The `.minipkg` signature (CONTRACT § 1, "Signing (later)": ed25519 over the archive sha256) covers the manifest, so it also pins the artifact hashes. On macOS the artifact must also carry a Developer ID signature and be notarized (§ 8.1).

### 4.2 The Browser UI picks an engine; its code does not change

Add one optional argument to `host.webview/create`: `engine?: "<engine app id>" | "system"` (default `"system"`). The desktop routes ops for that webview id to the engine's helper instead of to WKWebView/WebKitGTK. Every other op, every event, ownership, limits and occlusion stay the same. The Browser app exposes the choice in two places:

* **per profile:** Settings › Browser › Engine, stored like the other browser settings;
* **per tab:** "Reopen in Chromium", via the context menu, or forced by a site rule such as "always open `meet.google.com` in Chromium".

An engine helper implements `mini.webview/1`. The spike's `apps/browser-chromium/src/engine.ts` shows the mapping is direct; it is the same table a native helper or a host-side adapter would implement:

| `host.webview` op / event | CDP (Chromium) | WebKit (WPE / WKWebView) |
| --- | --- | --- |
| `create {url, bounds}` | `Target.createTarget` + `Target.attachToTarget {flatten}` + `Emulation.setDeviceMetricsOverride` | new `WebKitWebView` / `WKWebView` |
| `navigate`, `reload`, `stop` | `Page.navigate`, `Page.reload`, `Page.stopLoading` | `load_uri`, `reload`, `stop_loading` |
| `back` / `forward` | `Page.getNavigationHistory` + `Page.navigateToHistoryEntry` | `go_back` / `go_forward` |
| `setBounds`, `zoom` | `Emulation.setDeviceMetricsOverride`, `Emulation.setPageScaleFactor` | widget size, `zoom_level` |
| `show` / `hide` | start/stop the frame stream (`Page.startScreencast` / `stopScreencast`) | map/unmap |
| `eval`, `find` | `Runtime.evaluate {returnByValue, awaitPromise}` | `evaluate_javascript`, `find_controller` |
| `close`, `list` | `Target.closeTarget`, own registry | destroy, own registry |
| events `navigated`/`title`/`loading`/`loaded`/`newWindow`/`closed` | `Page.frameNavigated`, `Target.targetInfoChanged` (+ `Target.getTargetInfo`), `Page.frameStartedLoading`, `Page.loadEventFired`, `Target.targetCreated {openerId}`, `Target.targetDestroyed` | `notify::uri`, `notify::title`, `load-changed`, `create`, `close` |

### 4.3 Lifecycle, crash isolation, updates, uninstall (implemented by `host.service`)

`host.service` (CONTRACT § 3.5, `crates/mini-host/src/service.rs`) is the runtime half of an engine pack, and it is generic: any app can use it.

* **Start.** `host.service/start {id, command, args}` checks the command against the manifest allowlist (accepted at install review). It fills in `${port}` (a free loopback port) and `${dataDir}` (`<profile>/services/<appId>`, mode 0700), and starts the helper with a scrubbed environment as the **leader of its own process group**. It returns once the port accepts connections.
  * On Linux the helper also gets `PR_SET_PDEATHSIG`, so even a host crash takes it down.
  * Limits: 4 helpers per app, 16 in all.
* **Crash isolation.** The engine is a separate process tree. If it dies, the host records `{code, signal}` and emits `service.exited {expected: false}`, and the app offers "Start again" (the spike does). The host and the shell never touch engine memory.
* **Stop.** SIGTERM to the group (so Chromium flushes its profile), then SIGKILL after 3 s. The host does this on `stop`, on app stop, disable or uninstall, and on quit.
* **Updates.** The new version's artifacts go in beside the old one (`engine/<version>/`). The host switches on the next engine start and deletes the old folder after a successful start. Security updates are a portal publish of a new manifest. For CfT, a portal job can read `last-known-good-versions-with-downloads.json`, then publish a new pack version with new hashes.
* **Uninstall and disk.** Uninstall with purge deletes `<profile>/services/<appId>` (engine, profile, caches) once no install of the app remains in any scope. **Measured in the spike:** the engine process is gone and the folder deleted within a second, while a shared download outside the profile is untouched. Library should show the engine's disk use, which is `du` of `${dataDir}`.

**Proxy.** The sandboxed app iframe cannot reach `127.0.0.1:<random>`: its CSP allows only the host's own origin. `host.service` therefore proxies `GET|PUT|POST|DELETE|WS /api/v1/service/{appId}/{id}/…` to the helper, accepting only that app's own token. Responses always carry `Content-Security-Policy: sandbox`, so a helper's HTML can never run with the host's origin (where the shell lives).

## 5. Getting pixels into Mini's window

| Platform | Child view / window reparenting | Remote layer / shared GPU surface | CDP screencast (the spike) |
| --- | --- | --- | --- |
| **macOS** | Not across processes: an `NSView` cannot be hosted in another process. Embedding another process's window "is forbidden on macOS" ([TeamDev](https://teamdev.com/jxbrowser/blog/cross-process-rendering-using-calayer)) | **Best.** (1) `CAContext` + `CALayerHost`: the helper sends a `contextId`, the host adds a `CALayerHost` layer; this is Chromium's own default, but it is runtime/private API ([TeamDev](https://teamdev.com/jxbrowser/blog/cross-process-rendering-using-calayer), [Chromium remote_layer_api](https://chromium.googlesource.com/chromium/src/+/HEAD/ui/base/cocoa/remote_layer_api.mm)). (2) Public route: CEF `OnAcceleratedPaint` IOSurface → `IOSurfaceCreateMachPort` → host sets it as a `CALayer`'s contents. Zero-copy, about one frame of latency | Works, CPU-heavy |
| **Windows** | `SetParent` across processes "is technically legal", but it attaches the threads' input queues and "the consequences can be very difficult to manage" ([Raymond Chen](https://devblogs.microsoft.com/oldnewthing/20130412-00/?p=4683)). Workable, fragile | CEF D3D11 shared texture → DirectComposition visual in Mini's window. Zero-copy | Works |
| **Linux X11** | `XReparentWindow`/XEmbed work (CEF's own windowed mode does this) | dmabuf → GL/Vulkan texture in a `GtkGLArea` overlay | Works |
| **Linux Wayland** | No protocol for embedding another client's surface: xdg-foreign "is currently limited to toplevel surfaces" ([wayland-protocols #74](https://gitlab.freedesktop.org/wayland/wayland-protocols/-/issues/74)) | dmabuf import (as X11) is the only clean path | Works |

**Latency.**

* Shared GPU surfaces add about one compositor frame (≈ 16 ms at 60 Hz).
* Screencast adds JPEG encode, a WebSocket hop through the host, base64 decode and canvas draw. **Measured** (2-core container, software GL): input→next frame p50 **19–32 ms**, p95 **58–113 ms** (the high end when other builds loaded the 2 cores); keystroke→DOM, including one `eval` round trip, **34–56 ms**; CDP round trip **1.4–4.3 ms**.

**Input forwarding.**

* All non-native paths own their input: Mini converts DOM events to engine events (`apps/browser-chromium/src/input.ts`: CDP modifier bits, buttons, click count, wheel line→px, virtual key codes). CEF's equivalents are `SendMouseClickEvent`, `SendKeyEvent` and `SendMouseWheelEvent`.
* Reparented child windows receive OS input directly, but they break Mini's occlusion and focus model.

**IME.** Native child views get IME for free. Off-screen engines must bridge it: a hidden, focused `<textarea>` collects `compositionstart`/`update`/`end`, which are sent as `Input.imeSetComposition`/`insertText` (CDP) or `ImeSetComposition`/`ImeCommitText` (CEF). CEF's `OnImeCompositionRangeChanged` gives character rectangles for positioning the candidate window. The spike does `insertText` on paste and skips composing key events; full IME is phase-2 work.

**Accessibility.**

* Child views and remote layers keep the engine's accessibility tree only if the host exposes the helper's tree. On macOS that means AX remote elements, which Chromium does internally.
* With screencast or off-screen rendering the page is a bitmap. You must mirror the tree: CEF's accessibility handler, or CDP `Accessibility.getFullAXTree`, rendered into an off-screen ARIA tree.
* This is the biggest functional gap of the off-screen paths and **a blocker for making Chromium the default engine**.

**DPI.** Off-screen engines render at `viewport × deviceScaleFactor`. The spike sets `deviceScaleFactor` to `devicePixelRatio` (capped at 2) and sizes the canvas to the frame. CEF uses `GetScreenInfo().device_scale_factor`. Shared surfaces must be re-created on display changes.

**Recommended pixel path.**

* **Phase 1:** screencast (done; works everywhere, including `mini serve` in any browser).
* **Phase 2:** CEF off-screen rendering with shared textures: IOSurface → `CALayer` on macOS, dmabuf on Linux, DXGI on Windows. The host wraps the surface as one more native layer in the existing `host.webview` overlay stack, so occlusion snapshots keep working.

## 6. Costs

| | System (WebKitGTK here / WKWebView on macOS) | Chromium pack (CfT 157 headless, spike) | Notes |
| --- | --- | --- | --- |
| Download | 0 | 203.5 MB zip (linux64); 104.8–128.2 MB for `chrome-headless-shell` | CEF minimal: 135–333 MB |
| Disk | 0 extra (system libs about 122 MB on Linux) | 409 MB unpacked (linux64) plus profile | the profile grows with the cache |
| RAM, engine with 1 tab | 117 MB PSS (form page) to 196 MB (animated page), 3 processes: `MiniBrowser` UI, web, network | 388–397 MB PSS (blank tab), 12 processes | PSS counts shared pages once. Container uses SwiftShader software GL, which inflates Chromium's GPU process |
| RAM per extra tab (same site) | about −15 to +20 MB (noise-level) | +15–40 MB (435–467 MB for 3 tabs, 13–15 processes) | Chromium site isolation: a new site means a new renderer |
| Idle CPU | 0.0 % (static page) | 1.6 % hidden (stream stopped), 3.6–3.7 % static and visible | |
| Animating page | 7.7–9.4 % (Xvfb, compositing off) | 59–74 % of one core at 32–55 fps (lower when the machine was busy), 27–28 KB per JPEG frame at about 1100×660 | screencast encode cost. A shared-texture path would cost what Chrome itself costs |
| Host overhead | — | host RSS 23–25 MB idle → 28–30 MB with the engine running; host CPU 2–4 % while proxying frames and polling stats each second | the host stays inside its 40 MB idle budget |

WebKitGTK numbers come from `/usr/lib/x86_64-linux-gnu/webkit2gtk-4.1/MiniBrowser` under Xvfb with the same two test pages (process-group PSS from `/proc/*/smaps_rollup`). Chromium numbers come from `host.service/status` (`stats` = the helper's whole process group) during the Playwright run below.

## 7. The spike: "Chromium engine as a downloadable mini app"

**What was built.**

* `crates/mini-host/src/service.rs` (new) implements the `host.service` capability, the loopback proxy (HTTP and WebSocket) and lifecycle handling.
  * It is wired with a few lines in `lib.rs`: registration, the proxy router merged before CORS, the lifecycle watcher, and kill-all on shutdown.
  * It adds one line to `mini-contract` `CAPABILITIES`, documents itself in CONTRACT § 3.5 and HOST_API, and has tests in `crates/mini-host/tests/service.rs` plus unit tests.
* `apps/browser-chromium` (`dev.mini.browser-chromium`, "Chromium engine (preview)") contains:
  * `cdp.ts`: a CDP client with flat sessions over one browser WebSocket.
  * `engine.ts`: the `host.webview` op set over CDP.
  * `input.ts`: DOM → `Input.dispatch*` conversion.
  * `stats.ts`: fps and latency meters.
  * `main.tsx`: tabs, URL bar, back/forward/reload, the canvas, a stats strip, and engine-missing, sandbox and stopped states.
  * 13 vitest tests.
* **The download step.** The manifest's first allowed command is `${dataDir}/engine/chrome-linux64/chrome` (plus the macOS CfT paths), with `google-chrome`/`chromium` on `PATH` as fallbacks.
  * The check script really downloaded `chrome-linux64.zip` (CfT 157.0.8103.38) from the URL in `last-known-good-versions-with-downloads.json` and placed it at that path. `probe` picked it over the system Chrome.
  * In the product, the host performs this step from `engine.artifacts` (§ 4.1); the spike's check script did it by hand.

**Results** (Playwright against the real `target/debug/mini serve`; script `/tmp/engines-e2e/run.mjs`; all 20 checks pass):

* Install from Library: Get → scope → permission review ("host.service: Run the Chromium engine in the background while you browse") → Install and allow.
* First start as root: Chromium refuses to run without its sandbox. The app explains this in plain words and offers "Run without the sandbox". After that, the cold start to first tab took **0.55–1.25 s** (2.3 s on the very first run).
* Local test page: streamed at **32–55 fps** with an animation (across runs on a shared 2-core machine). The mouse wheel scrolls (`scrollY` 1138). A link clicked at its real on-page position navigates.
* Interactive form: click and type the name, click and type the message, tick the checkbox, click "+1" three times, Send. The page answers `Thanks, Vinny! You wrote: "Streamed by CDP, typed through Mini." (and you like small browsers)`.
* Back and forward work. Forward restores from Chromium's back/forward cache with the page's state intact.
* Three tabs (CDP targets) can be opened and switched between. No console errors appear in the shell or the app.
* Uninstall with purge: the engine pid is gone and `<profile>/services/dev.mini.browser-chromium` is deleted.

Screenshots: `/tmp/engines-e2e/shots/00-library.png`, `01b-permissions.png`, `02-sandbox-explained.png`, `03-test-page.png`, `04-scrolled.png`, `05-form-filled.png`, `06-form-sent.png`, `07-three-tabs.png`, `08-switched-tab.png`.

**Known gaps of the spike** (fine for a preview, listed so nobody mistakes them for done):

* no IME composition and no accessibility tree (§ 5);
* no cursor shapes, no file chooser, downloads, permission prompts or `<select>` popups (CDP offers `Page.fileChooserOpened`, `Browser.downloadWillBegin` and others to wire later);
* alerts are auto-accepted;
* the engine is not yet routed through `host.webview`, so the existing Browser app cannot pick it;
* the host does not download artifacts yet;
* stats need Linux `/proc` (`null` elsewhere);
* the app reads its token from bridge messages (CR EN2).

## 8. Platform and legal

### 8.1 macOS: signing, notarization, quarantine

* **Quarantine and Gatekeeper.** Gatekeeper checks notarization when an item carries the quarantine flag. Browsers set the flag on downloads, while tools like `curl` do not, and "the arrangement was, and is still, essentially voluntary" ([Eclectic Light, Quarantine](https://eclecticlight.co/2021/12/11/explainer-quarantine/)). A helper Mini downloads with its own HTTP client would not be quarantined and would not get a Gatekeeper check.
  * **Mini must do the checks itself:** verify the manifest's `sha256` (pinned by the signed `.minipkg`), then run `SecStaticCodeCheckValidity` with a Developer ID requirement (team ID pinned in the engine manifest) before the first launch, and on every start in a cheap form.
  * The CfT FAQ notes that ZIPs fetched by a browser can show the "damaged" warning, and that removing the xattr fixes it ([CfT README](https://github.com/GoogleChromeLabs/chrome-for-testing)). Mini should never strip quarantine from something it did not verify.
* **Hardened runtime and library validation.**
  * A CEF helper is Mini's own code, so it can be signed and notarized under Mini's team ID.
  * CfT is signed by Google. Launching it as a separate process is fine.
  * Never load Chromium *into* Mini's process. That would also break the 25 MB binary and 40 MB RSS budgets.
* **Mac App Store.** Downloading and executing code is not allowed there. Engine packs are a direct-distribution feature.

### 8.2 Sandboxing

* Chromium needs its own sandbox: the setuid/namespace sandbox on Linux, Seatbelt on macOS, restricted tokens on Windows.
  * The spike hit the root-in-container refusal and surfaces it to the person with a warning instead of passing `--no-sandbox` silently.
  * On macOS the helper must **not** run inside Mini's App Sandbox (Chromium's Seatbelt profiles need to apply themselves). On Linux, unprivileged user namespaces must be available (some distros restrict them).
* The engine profile lives in `${dataDir}` (0700), separate from the system WebKit stores, and per Mini profile.
* `host.service` passes only an allowlisted environment, so Mini's tokens and keys never reach the engine.

### 8.3 Licensing

* **Chromium/CEF:** BSD-3-Clause, plus third-party notices that must be shipped (CfT includes `ABOUT`/credits).
* **WebKitGTK/WPE:** LGPLv2+ in effect. Dynamic linking, shipping source offers for modified parts, and allowing relinking are all fine for a separate helper.
* **Proprietary codecs (H.264/AAC).**
  * CEF/Chromium builds have them **off by default**. Turning them on with `proprietary_codecs=true ffmpeg_branding=Chrome` ships a software decoder of patented technology, which brings patent-licensing exposure ([CEF issue 3559](https://github.com/chromiumembedded/cef/issues/3559)).
  * The CEF proposal is to use **hardware/OS decoders only**, because "the OS manufacturers (Microsoft and Apple respectively) allow applications to use these OS platform APIs".
  * CfT is Google's build. Check its codec set and redistribution terms before shipping it to people; it is meant for testing.
  * The system engine gets OS codecs for free.
* **Widevine.**
  * Not available to a self-built Chromium/CEF without a license and VMP (Verified Media Path) signing.
  * castlabs' Electron fork shows the shape: development builds are VMP-signed for the Widevine test environment, and production needs their EVS signing service; a direct Google agreement is no longer required ([castlabs electron-releases](https://github.com/castlabs/electron-releases)).
  * Plan on **no Widevine in the Chromium pack.** Netflix-class sites stay on the system engine (Safari's FairPlay on macOS).

## 9. Capabilities per engine

| | System WKWebView | System WebKitGTK | WebKit pack (Playwright/WPE) | Chromium pack |
| --- | --- | --- | --- | --- |
| Extensions | `WKWebExtension` (macOS 15.4+), Safari Web Extension format | WebKitGTK web extensions (in-process C API), not WebExtensions | same as its port | Chrome extensions: `--load-extension` (CfT/Chromium), CDP `Extensions.loadUnpacked`, WebDriver BiDi `webExtension.install` ([PSA thread](https://groups.google.com/a/chromium.org/g/chromium-extensions/c/1-g8EFx2BBY/m/S0ET5wPjCAAJ?hl=ru)). CEF: Chrome-style browsers only |
| DevTools | Safari Web Inspector via `isInspectable` | WebKit inspector (`enable-developer-extras`) | Web Inspector / Playwright protocol | Chrome DevTools frontend over the same CDP proxy |
| Agent automation | `eval` and events (today) | `eval`; WebKitWebDriver | Playwright WebKit protocol over a pipe | **CDP**: input, screenshots, network, accessibility tree, downloads. The spike's `window.__chromium.engine` already drives clicks and typing |

## 10. Recommendation, phased plan, risks

**Phase 0: done in this spike.**

* `host.service` with its proxy, lifecycle and tests.
* The Chromium preview app (CfT + CDP + screencast).
* Numbers.

**Phase 1: engine packs for agents and "open in Chromium" (about 2–3 weeks).**

1. Host-side artifact download for `engine.artifacts`: progress in the island; sha256 check; macOS code-signature check; disk use shown in Library.
2. Add `host.webview/create {engine}`. Implement the CDP adapter **in the host** (Rust, using the same proxy plumbing), so the existing Browser app opens a Chromium tab with no UI changes, and the agent's `browser.*` actions can run in Chromium.
3. Wire the missing CDP events: file chooser, downloads, permission prompts, dialogs, `newWindow` adoption (the spike has adoption).
4. Use `chrome-headless-shell` for agent-only browsing: it is smaller (105–128 MB) and has no UI.

**Phase 2: daily-driver Chromium (about 6–10 weeks).**

1. A small native helper per platform built on CEF, using off-screen rendering with shared textures. It speaks `mini.webview/1` over a Unix socket / named pipe and hands over IOSurface Mach ports, dmabuf fds or DXGI handles.
2. The desktop composites the surface as a native layer in the existing overlay stack, which keeps occlusion working.
3. IME bridging and an accessibility tree mirror. These are required before Chromium can be offered as a default.
4. CEF builds per platform, signed and notarized, and published to the portal as engine pack versions.

**Phase 3: optional.**

* A WPE WebKit pack for Linux.
* A WinCairo/Playwright pack for Safari rendering on Windows, if anyone asks.
* `WKWebExtension` and `isInspectable` in the system engine (cheap; do these early, independently).

**Risks.**

| Risk | Impact | Mitigation |
| --- | --- | --- |
| RAM: Chromium is about 2–3× WebKit per first tab (388–397 vs 117–196 MB **measured**) | breaks Mini's lightweight promise if it becomes the default | system engine stays the default; the engine stops when its view closes (`stopWhenClosed`, default on) and on app stop; per-site rules instead of a global switch |
| Screencast CPU (59–74 % of a core while animating) | battery drain | phase 2 shared textures; stop streaming when hidden (done: 1.6 %); lower JPEG quality setting |
| Accessibility and IME missing in off-screen paths | excludes people; not shippable as the default | phase 2 items 3; keep the preview label until done |
| macOS trust of downloaded executables | malware vector if verification is skipped | signed manifest + sha256 + Developer ID check; never strip quarantine blindly |
| Codecs and Widevine | sites that need them fail | OS hardware decoders only; route DRM sites to the system engine |
| Security patch cadence (Chromium about every 4 weeks; CfT/CEF follow) | stale engines | portal job tracks CfT/CEF stable; host refuses engines older than N weeks |
| `CALayerHost` is private API on macOS | breakage, App Store | use IOSurface + public `CALayer` contents instead |
| Wayland has no cross-process embedding | Linux pixel path limited | dmabuf import; screencast fallback |
| `host.service` misuse (any declared command runs with the person's rights) | as powerful as `host.process` | install review (not auto-granted), exact-match allowlist, scrubbed environment, per-app limits, app-token-only proxy with `CSP: sandbox` |

## 11. Open questions for the person

1. Should Chromium ever be selectable as the **default** engine, or only per site and per tab? This decides whether phase 2's accessibility and IME work is required.
2. Is shipping Google's Chrome for Testing to people acceptable, given that it is meant for testing and has no auto-update? The alternative is CEF builds Mini signs itself, which need a build pipeline.
3. Is Widevine/DRM in scope at all, or always "use the system engine"?
4. Which platforms matter first for engine packs: macOS only, or Linux and Windows too? Windows changes the picture: its system engine is already Chromium (WebView2).
5. Should engine data (cookies, logins) be shared with the system engine's profile through import/sync, or stay fully separate as in the spike?

## Sources

* WebKit blog, "Enabling the Inspection of Web Content in Apps": https://webkit.org/blog/13936
* Apple, `WKWebExtension`: https://developer.apple.com/documentation/webkit/wkwebextension.md
* WPE WebKit overview: https://wpewebkit.org/blog/02-overview-of-wpe.html
* Fujii Hironori, "Running WebKit on Windows": https://fujii.github.io/2019/07/05/webkit-on-windows
* ferridriver WebKit backend (Playwright WebKit protocol): https://docs.rs/crate/ferridriver/latest/source/src/backend/webkit/mod.rs
* Chrome for Testing: https://github.com/GoogleChromeLabs/chrome-for-testing (and the JSON endpoints, queried 2026-11-07)
* CEF builds index: https://cef-builds.spotifycdn.com/index.json (queried 2026-11-07)
* CEF `cef_render_handler.h` (mirror): https://third-party-mirror.googlesource.com/cef/+/refs/heads/master/src/include/cef_render_handler.h
* `cef` crate, OSR texture import: https://docs.rs/crate/cef/latest/source/src/osr_texture_import/mod.rs
* bevy_cef render handler (IOSurface): https://docs.rs/crate/bevy_cef_core/0.13.0/source/src/browser_process/renderer_handler.rs
* CEF issue 3559 (proprietary codecs): https://github.com/chromiumembedded/cef/issues/3559
* Electron internals, "Building Chromium as a library": https://electronjs.org/blog/electron-internals-building-chromium-as-a-library
* TeamDev, "Cross-process rendering using CALayer": https://teamdev.com/jxbrowser/blog/cross-process-rendering-using-calayer
* Chromium `remote_layer_api.mm`: https://chromium.googlesource.com/chromium/src/+/HEAD/ui/base/cocoa/remote_layer_api.mm
* Raymond Chen, cross-process parent/child windows: https://devblogs.microsoft.com/oldnewthing/20130412-00/?p=4683
* wayland-protocols issue 74, embedding foreign surfaces: https://gitlab.freedesktop.org/wayland/wayland-protocols/-/issues/74
* Eclectic Light, "Explainer: Quarantine": https://eclecticlight.co/2021/12/11/explainer-quarantine/
* Chromium extensions PSA, `--load-extension` removal: https://groups.google.com/a/chromium.org/g/chromium-extensions/c/1-g8EFx2BBY/m/S0ET5wPjCAAJ
* castlabs Electron for Content Security: https://github.com/castlabs/electron-releases
* WebKitGTK license (webkit-gtk list): https://lists.webkit.org/pipermail/webkit-gtk/2016-June/002715.html
* Playwright WebKit builds (sizes by HTTP HEAD): https://cdn.playwright.dev/builds/webkit/2388/
