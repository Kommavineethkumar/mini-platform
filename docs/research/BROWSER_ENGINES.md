# Browser engines for Mini: built-in webview, WebKit and Chromium packs

Status: decision-ready, 2026-11-07. Owner: engines-research agent. This revision applies the person's answers (§ 1.1) and the decisions in CONTRACT § 3.6. Numbers marked **measured** come from this repo's container. Every other claim links a source, and the sources were checked on 2026-11-07 (list at the end). A claim marked **unverified** needs a spike before anyone relies on it.

## 1. The decision in one page

**Shape.** There is one Browser UI app and several *engines*:

* **Built-in**, which is always there and costs nothing: WKWebView on macOS, WebKitGTK on Linux, WebView2 on Windows.
* **Downloadable engine packs**: Chromium, and WebKit where the built-in engine is not WebKit (Windows), or where a newer WebKit is wanted (Linux, WPE).

An engine pack is a tiny `.minipkg` with an `engine` block (§ 4.1). The host downloads the per-platform artifact on demand and runs the engine out of process behind the `host.webview` op set, so the Browser UI does not change (CONTRACT § 3.6).

**What changed with the person's answers.**

| Topic | Before | Now |
| --- | --- | --- |
| Default | system webview, Chromium only per tab | **Light by default.** The person picks an engine at onboarding (Built-in, or Chromium for developers) and can switch any time in Settings |
| Chromium artifact | Chrome for Testing (CfT) in the spike | **CfT only for agent automation and development.** People get a **CEF build that Mini signs** (§ 8): Google's terms forbid redistributing its software, and CfT is "purely for browser automation and testing" |
| DRM | "none in Chromium; use the system engine" | **Aim for parity.** Built-in engines already carry DRM on macOS (FairPlay) and Windows (PlayReady and Widevine L3). Linux gets Widevine through the Chromium pack. Widevine in Chromium on macOS and Windows needs VMP signing, so it is phase 3 (§ 9) |
| Platforms | macOS first | **Linux, macOS and Windows now; iOS and Android later** (§ 10) |
| Profiles | separate per engine | **One logical profile.** Cookies move on every switch. What cannot move is listed, with a warning (§ 11) |

**Recommendation in five lines.**

1. Ship the built-in engine on all three desktops, including **WebView2 on Windows**, which is Chromium-class and has DRM.
2. Make the Chromium pack a **CEF build Mini signs itself**. Start from the prebuilt CEF binaries, so there is no Chromium build farm in phase 2.
3. Get DRM from the built-in engines first. Route a protected-video page to Built-in when the current engine cannot play it. Add Widevine to the Chromium pack on Linux in phase 2, and on macOS and Windows in phase 3.
4. Carry cookies across engines. Never carry site storage. Say so in the switch dialog.
5. Plan iOS on WKWebView only. On Android, use the system WebView as Built-in and treat GeckoView or Chromium packs as later options.

### 1.1 Decisions (2026-11-07)

| # | The person said | What it means for the design |
| --- | --- | --- |
| 1 | Light by default. Offer the choice up front (Built-in/WebKit for simplicity, Chromium for developers), make it clear what is available per platform, and make switching seamless in Settings | Onboarding shows `GET /api/v1/engines` as cards: Built-in (0 MB, recommended), Chromium (about 135–333 MB download, "for developers"), WebKit only where it is a separate download. An engine with `available: false` shows its `reason` (for example "Built-in on macOS" or "Not on this platform yet"). The default card is Built-in. Switching runs `POST /engines/switch` with cookie migration (§ 11) |
| 2 | "We can try to sign [our own builds]. Are we losing something? If we sign ourselves, let me know" | Yes, Mini signs its own CEF builds. What we lose and how to make up for it is in § 8. In short: Google's API-keyed services (Sync is gone for every non-Google build anyway; Safe Browsing is non-commercial only), H.264/AAC software decoders, Widevine on macOS and Windows until we have VMP signing, plus our own update, crash and reputation pipelines |
| 3 | DRM: "try to have it, see if it is possible… keep the feature set as compatible as possible" | It is possible. Built-in engines on macOS and Windows already expose a CDM. Linux needs the Chromium pack plus Google's Widevine CDM, under a free Widevine license. Chromium on macOS and Windows needs VMP signing (castLabs). The matrix and path are in § 9 |
| 4 | Linux, macOS and Windows now; iOS and Android later | WebView2 becomes a first-class built-in engine (§ 10.1). iOS is WKWebView only; outside the EU and Japan there is no engine choice (§ 10.2). Android maps cleanly to the pack design (§ 10.3) |
| 5 | Share one profile across engines; isolate what is incompatible; warn that cookies and sessions might be lost | Mini owns history, bookmarks, passwords and tabs. Cookies are exported and imported through each engine's public API. Site storage, IndexedDB, service workers, cache and HSTS stay per engine. The switch dialog says "some sites may sign you out" (§ 11) |

## 2. What exists today

The Browser app (`apps/browser`) calls `host.webview` (`create`, `navigate`, `setBounds`, `show`/`hide`, `back`/`forward`/`reload`/`stop`, `close`, `eval`, `find`, `zoom`, `list`, plus `webview.event`). `mini-desktop` places native child views over the app iframe's rectangle: `WKWebView` children on macOS, and `WebKitGTK` views in a `GtkOverlay` on Linux (`crates/mini-desktop/README.md`). In `mini serve` there is no window, so the built-in engine is `available: false` in `GET /api/v1/engines` and a `create` on it answers `unsupported_role`; the Browser (`apps/browser/src/pages.ts`) and the SDK's webview helper then fall back to an iframe (CONTRACT § 3.6). The shell already handles native views drawn above HTML: it snapshots and hides them while an overlay is open (CONTRACT § 5, "Pop-ups over native pages"). Any new engine must take part in that occlusion protocol. On Windows, the snapshot is WebView2's `CapturePreview` (§ 10.1).

## 3. The engine options

### 3a. Built-in engine

* **macOS: WKWebView.** It shares the OS's WebKit: no download, security updates come with macOS, and media codecs and FairPlay come from the OS (§ 9.1).
  * Web Inspector is a public opt-in: `isInspectable` exists since macOS 13.3 / iOS 16.4 and is set per view ([WebKit blog](https://webkit.org/blog/13936)).
  * Web extensions are a public API: `WKWebExtension` exists on macOS 15.4 / iOS 18.4 and later ([Apple](https://developer.apple.com/documentation/webkit/wkwebextension.md)).
  * Avoid private SPI. wry's `devtools` feature uses one and stays off in release builds.
* **Linux: WebKitGTK.** It is the distro package, shared by all apps. Here it is 2.52.6 (**measured**, `dpkg`), and its libraries take about 122 MB of disk that the system has already paid (**measured**). It is LGPLv2+, and linking it dynamically is fine. It has **no DRM** (§ 9.3).
* **Windows: WebView2.** It is Chromium-based, evergreen, and preinstalled on Windows 11 (§ 10.1). On Windows, "Built-in" and "Chromium" are the same family, so the Chromium pack matters there mainly for Chrome extensions and full CDP.

### 3b. A WebKit engine pack

* **macOS:** there is nothing to download, because the built-in engine *is* WebKit. Shipping our own WebKit.framework would duplicate the OS copy, lose OS media and DRM integration, and make us own its patching. **Not offered.**
* **Linux:** a **WPE WebKit** helper gives a newer WebKit than the distro's, rendering off screen like CEF ([WPE overview](https://wpewebkit.org/blog/02-overview-of-wpe.html)). It has no DRM unless the vendor has its own Widevine license (§ 9.3). It is optional, phase 3.
* **Windows:** the only redistributable WebKit is WinCairo; Playwright ships a modified one ([Fujii](https://fujii.github.io/2019/07/05/webkit-on-windows)). Its zips are 65.4 MB (win64) (**measured**). These are testing builds, with no codecs, no DRM and no security promise. **Phase 3, only on demand.**

### 3c. Chromium engine pack: which artifact

| Artifact | Who builds/signs | Can we give it to people? | Fit |
| --- | --- | --- | --- |
| **Chrome for Testing** (the spike) | Google | **No.** See § 8.1 | Agent automation, developer mode, CI |
| **CEF prebuilt** (Spotify CDN), re-packaged and signed by Mini | CEF project builds; Mini signs | **Yes.** BSD license plus third-party notices | **Phase 2 default for people** |
| **CEF built by Mini** | Mini | Yes | Only if we need build flags the prebuilt lacks (OS-decoder codecs, our own patches) |
| **castLabs ECS** (Electron for Content Security) as the helper | castLabs builds; Mini signs and VMP-signs through free EVS | Yes, under castLabs' terms | The cheapest Widevine route on macOS and Windows, but it is Electron. ARCHITECTURE.md says "no Electron", so this needs an explicit exception (§ 9.5) |
| Chromium Content API, our own fork | Mini | Yes | Too heavy for Mini |

CEF details still hold:

* Off-screen rendering with `shared_texture_enabled` gives IOSurface, D3D11 or dmabuf frames (see the [`cef` crate's texture import](https://docs.rs/crate/cef/latest/source/src/osr_texture_import/mod.rs)).
* IME hooks (`OnImeCompositionRangeChanged`) and an accessibility handler are in [`cef_render_handler.h`](https://third-party-mirror.googlesource.com/cef/+/refs/heads/master/src/include/cef_render_handler.h).
* Minimal distributions are **135.0 MB (macosarm64), 175.0 MB (windows64), 333.4 MB (linux64)** (**measured**, `cef-builds.spotifycdn.com/index.json`).

## 4. How an engine fits "mini apps": the engine pack

### 4.1 Package kind

An engine pack is a normal `.minipkg` (marketplace, portal approval, install review, scopes and uninstall all work unchanged) with one more manifest block:

```jsonc
{
  "schema": "mini.app/v1",
  "id": "dev.mini.engine.chromium",
  "name": "Chromium engine",
  "category": "browser",
  "engine": {
    "protocol": "mini.webview/1",            // host.webview ops + events (CONTRACT § 3.1, § 3.6)
    "family": "chromium",                    // chromium | webkit
    "version": "159.0.8154.112",
    "artifacts": {                           // fetched on first use, never inside the .minipkg
      "mac-arm64": { "url": "https://…/engine-mac-arm64.zip", "sha256": "…", "size": 141000000, "entry": "Mini Engine.app/Contents/MacOS/Mini Engine", "teamId": "XXXXXXXXXX" },
      "linux64":   { "url": "https://…/engine-linux64.tar.zst", "sha256": "…", "size": 340000000, "entry": "engine/mini-engine" },
      "win64":     { "url": "https://…/engine-win64.zip",       "sha256": "…", "size": 180000000, "entry": "engine\\mini-engine.exe", "publisher": "CN=…" }
    },
    "pixels": ["iosurface", "dxgi", "dmabuf", "screencast"],
    "features": { "extensions": "chrome", "devtools": "cdp", "drm": ["com.widevine.alpha"], "codecs": ["vp9", "av1", "opus"] },
    "minUpstream": "2026-10-28"               // upstream Chrome stable date this build includes (§ 8.3)
  },
  "capabilities": []                          // the host owns the helper (CONTRACT § 3.6); no host.service grant needed
}
```

* **The `.minipkg` stays tiny** (31 KB in the spike; CONTRACT § 1 caps packages at 50 MB). The host downloads the artifact, verifies `sha256` and `size`, and unpacks it to `<profile>/engines/<packId>/<version>/` (CONTRACT § 3.6).
* **`features.drm` is advisory.** The host fills in the real list at runtime by probing `requestMediaKeySystemAccess` in a hidden page of that engine, and reports it in `GET /api/v1/engines` (§ 9.7).
* **Signatures.** The `.minipkg` signature (ed25519) pins the artifact hashes. The artifact also carries the platform signature: Developer ID plus notarization on macOS, Authenticode on Windows. The host checks it before first launch (§ 8.6, § 8.7).

### 4.2 The Browser UI picks an engine; its code does not change

`host.webview/create` takes `engine?: "system" | <pack id>`, defaulting to the core setting `browser.engine`. The person chooses in onboarding or in Settings › Browser engine. Per-tab "Reopen in …" and per-site rules ("always open `meet.google.com` in Chromium") use the same argument.

The op mapping is the spike's, now done by the host's Chromium provider (`crates/mini-host/src/engines/chromium.rs` over `cdp.rs`):

| `host.webview` op / event | CDP (Chromium) | WebKit (WKWebView / WebKitGTK / WPE) | WebView2 |
| --- | --- | --- | --- |
| `create {url, bounds}` | `Target.createTarget` + `attachToTarget {flatten}` + `Emulation.setDeviceMetricsOverride` | new `WKWebView` / `WebKitWebView` | `CreateCoreWebView2Controller` (child HWND) |
| `navigate`, `reload`, `stop` | `Page.navigate`, `Page.reload`, `Page.stopLoading` | `load_uri`, `reload`, `stop_loading` | `Navigate`, `Reload`, `Stop` |
| `back` / `forward` | `Page.getNavigationHistory` + `navigateToHistoryEntry` | `go_back` / `go_forward` | `GoBack` / `GoForward` |
| `setBounds`, `zoom` | `setDeviceMetricsOverride`, `setPageScaleFactor` | widget size, `zoom_level` | `put_Bounds`, `put_ZoomFactor` |
| `show` / `hide` | start/stop screencast | map/unmap | `put_IsVisible` |
| `eval`, `find` | `Runtime.evaluate`, own find | `evaluate_javascript`, find controller | `ExecuteScript`, Find API |
| snapshot (occlusion) | `Page.captureScreenshot` | `takeSnapshot` / `webkit_web_view_get_snapshot` | `CapturePreview` (PNG/JPEG) |

### 4.3 Lifecycle, crash isolation, updates, uninstall

Under CONTRACT § 3.6, the **host** owns engine helpers. `host.service` (§ 3.5) stays the generic mechanism, and the engine runtime reuses its pieces: process group, scrubbed environment, `PR_SET_PDEATHSIG`, SIGTERM then SIGKILL after 3 s.

* There is one helper per engine and profile store. It starts on first use and stops after 5 minutes idle, on uninstall and on quit.
* **Crash isolation.** A dead engine emits `service.exited {expected: false}`, and the Browser offers "Start again". The host never touches engine memory.
* **Updates.** A new version unpacks beside the old one. The host switches at the next engine start and deletes the old folder after a good start. The update policy is in § 8.3.
* **Uninstall with purge** deletes the engine folder and that engine's physical profile. Mini-owned data (history, bookmarks, vault) stays. The spike measured process exit and folder deletion within 1 s.
* **Proxy and CSP.** These are as in the spike: the app never gets raw CDP; the host maps ops and enforces page ownership (CONTRACT § 3.6).

## 5. Getting pixels into Mini's window

| Platform | Child view / reparenting | Shared GPU surface | CDP screencast (spike) |
| --- | --- | --- | --- |
| **macOS** | Not across processes ([TeamDev](https://teamdev.com/jxbrowser/blog/cross-process-rendering-using-calayer)) | CEF `OnAcceleratedPaint` IOSurface → Mach port → host `CALayer` contents (public API). `CALayerHost` is private API, so avoid it | Works, CPU-heavy |
| **Windows** | Cross-process `SetParent` is "technically legal" but fragile ([Raymond Chen](https://devblogs.microsoft.com/oldnewthing/20130412-00/?p=4683)). WebView2 is in-process (a child HWND that Microsoft manages), so it needs none of this | CEF D3D11 shared texture → DirectComposition visual | Works |
| **Linux X11** | XEmbed works | dmabuf → GL texture in a `GtkGLArea` overlay | Works |
| **Linux Wayland** | No foreign-surface embedding ([wayland-protocols #74](https://gitlab.freedesktop.org/wayland/wayland-protocols/-/issues/74)) | dmabuf import only | Works |

* **Latency (measured, screencast).** Input→next frame p50 19–32 ms, p95 58–113 ms. Keystroke→DOM 34–56 ms. CDP round trip 1.4–4.3 ms.
* **IME and accessibility.** Native child views get both for free. Off-screen paths must bridge IME and mirror the accessibility tree; until they do, they are **not shippable to everyone**. Because Chromium is now a choice offered up front, phase 2's IME and accessibility work is **required**, not optional.

## 6. Costs (unchanged, measured unless linked)

| | Built-in (WebKitGTK here) | Chromium pack (CfT 157 headless) |
| --- | --- | --- |
| Download | 0 | 203.5 MB zip (CfT linux64); CEF minimal 135–333 MB |
| Disk | 0 extra | 409 MB unpacked plus the profile |
| RAM, one tab | 117–196 MB PSS, 3 processes | 388–397 MB PSS, 12 processes |
| Idle CPU | 0.0 % | 1.6 % hidden, 3.6–3.7 % visible static |
| Animating | 7.7–9.4 % | 59–74 % of a core over screencast |
| Host overhead | — | host RSS 23–25 → 28–30 MB while proxying |

## 7. The spike (done)

`crates/mini-host/src/service.rs` adds `host.service` with its proxy and lifecycle. `apps/browser-chromium` is a CfT 157 engine over CDP with screencast, tabs, back/forward and input. All 20 end-to-end checks passed against the real `mini serve`: install, sandbox explanation, form typing, scrolling, three tabs, and uninstall with purge (screenshots in `/tmp/engines-e2e/shots/`). Known gaps: no IME, no accessibility tree, no file chooser, downloads, permission prompts or `<select>` popups; alerts are auto-accepted; not yet routed through `host.webview`; no host-side artifact download.

Since the spike, the app in `apps/browser-chromium` has become the engine pack `dev.mini.engine.chromium`. The host runs the engine itself (`crates/mini-host/src/engines/`, CONTRACT § 3.6), and the pack's own view only shows the engine's status (`src/Runtime.tsx`, `src/status.ts`; the spike's DOM input conversion in `src/input.ts` is still there with its tests, but the view does not use it). The spike's `src/engine.ts`, `src/cdp.ts` and `src/stats.ts` are gone, and the old id `dev.mini.browser-chromium` with its `dev.mini.browser-chromium.minipkg` is replaced by `packages/.local/dev.mini.engine.chromium.minipkg` (built by `tools/pack-apps.mjs`, not in git).

## 8. Signing our own engine builds vs shipping Google's Chrome for Testing

### 8.1 Can we ship CfT to people? No

* **Intended use.** Google says CfT "has been created purely for browser automation and testing purposes" and "should only be used to consume trustworthy content". It ships "without auto-update" ([Chrome for Developers, updated 2023-06-12](https://developer.chrome.com/blog/chrome-for-testing)). Its build notes also say automatic component updates are off by default ([CfT differences doc](https://chromium.googlesource.com/chromium/src.git/+show/main/docs/chrome_for_testing/README.md)).
* **Terms.** CfT is a Google Chrome flavor, so Google's terms apply. Chrome's additional terms (last modified 2025-09-30) say using Chrome means agreeing to the Google Terms of Service ([Chrome ToS](https://www.google.com/chrome/terms/)). Those terms (effective 2026-07-30) say: "You may not copy, modify, distribute, sell, or lease any part of our services or software". The license is "personal" and "non-assignable" ([Google ToS](https://policies.google.com/terms?hl=en)). The CfT repository itself says nothing about redistribution ([CfT README](https://github.com/GoogleChromeLabs/chrome-for-testing)).
* **The H.264 notice inside Chrome's terms** limits the AVC patent license to "personal use of a consumer or other uses in which it does not receive remuneration… no license is granted… for any other use" ([Chrome ToS](https://www.google.com/chrome/terms/)). That is fine for a person's own Chrome. It is not a license *we* can pass on.

**Conclusion.** Hosting or bundling CfT in Mini's marketplace is redistribution, and Google's terms forbid it. Even if the host fetches CfT straight from Google's CDN for the person, every person would be using a testing build for daily browsing, against its stated purpose and with no auto-update. **Keep CfT only for developer mode and agent automation**: fetched from Google's own URL at the person's request, labelled "Chrome for Testing (testing build, not for everyday browsing)", and never the default.

### 8.2 Building or packaging Chromium/CEF ourselves

| Route | Infrastructure | Effort per release | Notes |
| --- | --- | --- | --- |
| **Re-sign prebuilt CEF** (recommended for phase 2) | One CI job per platform: download from the Spotify CDN, check its hash, add our helper (Rust/C++ against the CEF C API), sign, notarize, upload | Minutes of CI per platform; about 0.5–1 engineer-day per Chromium milestone to rebase our helper on CEF API changes (**estimate**) | CEF builds every Chromium stable milestone, usually some days after Chrome ([CEF branches](https://bitbucket.org/chromiumembedded/cef/wiki/BranchesAndBuilding.md)). Codecs stay off; there are no Google API keys |
| **Build CEF from source** | CEF's automated build needs "at least 16GB of RAM and 200GB of free disk space" per platform, one builder each for Linux, macOS (Apple hardware, Xcode) and Windows (VS2022) ([CEF AutomatedBuildSetup](https://bitbucket.org/chromiumembedded/cef/wiki/AutomatedBuildSetup.md)). Chromium asks for >16 GB RAM and 100 GB disk ([Chromium Linux build](https://chromium.googlesource.com/chromium/src/+/main/docs/linux/build_instructions.md)) | A clean official build takes several hours per platform on a 32–64-core machine without Google's remote execution, which external projects get only by invitation (**estimate**, not measured here). Plan on 3 dedicated builders (one Mac) and a weekly rebuild | Only needed for OS-decoder H.264/AAC (§ 8.5) or our own patches. Budget: cloud builders cost hundreds to low thousands of USD a month, plus a Mac and about 2–4 engineer-days per milestone (**estimate**) |
| **castLabs ECS** | castLabs builds; we sign; EVS VMP-signs | Track castLabs releases | Widevine route (§ 9.5) |

### 8.3 Security patch cadence

* Chrome ships **weekly** stable security updates since Chrome 116. Google measured the "patch gap" (fix landed → fix shipped) at about 35 days before Chrome 77 and about 15 days under the old biweekly cadence. Because Chromium is open source, fixes are visible before they ship, which invites "n-day exploitation" ([Google Security Blog, 2023-08](https://security.googleblog.com/2023/08/an-update-on-chrome-security-updates.html)).
* A useful outside yardstick: Apple's EU rules for alternative engines require fixing actively exploited bugs "e.g., 30 days for the simplest classes". Apps that embed an engine must ship an engine update within **15 days** of its release ([Apple, alternative browser engines](https://developer.apple.com/support/alternative-browser-engines/)).
* **Policy for Mini.** Publish a new engine pack within **7 days** of each CEF stable build, and within **72 hours** when the Chrome release notes say "exploit in the wild". The host warns when an engine is more than 21 days behind `minUpstream`. Past 42 days it refuses to start the engine and offers Built-in. (These are proposed numbers for the integrator to adopt.)

### 8.4 Google API keys and the features behind them

* Keys are needed for "features which use Google APIs" in a custom build. "Software distribution with keys acquired for yourself is allowed", but keys "must not be shared" ([Chromium API keys](https://www.chromium.org/developers/how-tos/api-keys/)).
* **Sync:** gone for every third-party Chromium. Google limited its private Chrome APIs (Chrome Sync, Click to Call) from **2021-03-15** ([Chromium blog](https://blog.chromium.org/2021/01/limiting-private-api-availability-in.html?m=0)). This is no loss for Mini, which owns sync of history, bookmarks and passwords itself.
* **Safe Browsing:** the API is "for non-commercial use only"; commercial products must use **Web Risk**, which is paid ([Safe Browsing permitted use](https://developers.google.com/safe-browsing/reference/Appropriate.Usage)). Mini needs a decision: Web Risk, or a non-Google list.
* **Geolocation:** needs a billed Geolocation API key; otherwise "geolocation features of Chrome will not work" ([API keys](https://www.chromium.org/developers/how-tos/api-keys/)). Alternative: the OS location services (CoreLocation, Windows.Devices.Geolocation, GeoClue) through our helper.
* **Translate:** the Cloud Translation API, paid and optional. Mini can offer its own translate action instead.

### 8.5 Proprietary codecs (H.264/AAC)

* Prebuilt CEF ships **without** proprietary codecs. Enabling `proprietary_codecs=true ffmpeg_branding=Chrome` ships a software decoder of patented formats.
* CEF's own proposal is to use OS decoders only, because Microsoft and Apple "allow applications to use these OS platform APIs with no added licensing requirements or costs". Chromium itself has "potentially problematic code" behind that flag, and the work is not finished ([CEF #3559](https://github.com/chromiumembedded/cef/issues/3559)).
* CfT does enable H.264, AAC and MP3 ([CfT differences](https://chromium.googlesource.com/chromium/src.git/+show/main/docs/chrome_for_testing/README.md)). That is one more reason it looks attractive, but those decoders are covered only by Google's personal-use notice (§ 8.1).
* **Impact.** Without H.264, many `<video>` sites still work (YouTube serves VP9/AV1), but some news and social sites, and nearly all DRM streams (CENC H.264), fail. **This is the biggest functional loss of signing ourselves.**
* **Mitigation.** Phase 2 routes H.264-only pages to Built-in. Phase 3 either builds CEF with OS decoders (Media Foundation on Windows, VideoToolbox on macOS, VA-API on Linux, where it is hardware only) or adopts ECS, which includes proprietary codecs under castLabs' licensing (**unverified**: check castLabs' terms).

### 8.6 macOS: Developer ID, hardened runtime, notarization

* Notarization requires every executable to be signed with a **Developer ID** certificate, the **hardened runtime** on, a secure timestamp, and no `get-task-allow` ([Apple, notarizing](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution.md)). The service "usually takes less than an hour".
* A CEF app has the main app plus four helper bundles: `Helper`, `Helper (GPU)`, `Helper (Plugin)` and `Helper (Renderer)`. They exist so each "Helper type" can get different entitlements ([CEF announce, 2019-11-06](https://groups.google.com/g/cef-announce/c/YK6CTvGNhlY)). Renderer helpers need `com.apple.security.cs.allow-jit` for V8 ([Apple, allow-jit](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.security.cs.allow-jit.md)). Sign inside out: framework, helpers, then the app.
* **With Widevine:** EVS VMP signing must happen **before** Apple code signing on macOS, and after Authenticode on Windows ([castLabs EVS wiki](https://github.com/castlabs/electron-releases/wiki/EVS)).
* **Quarantine.** Mini downloads with its own client, so Gatekeeper does not check the artifact. The host must run `SecStaticCodeCheckValidity` with a requirement pinned to our team ID (`teamId` in § 4.1) before first launch ([Eclectic Light](https://eclecticlight.co/2021/12/11/explainer-quarantine/)).
* **Mac App Store:** downloading engines is not allowed there. Engine packs are a direct-distribution feature.

### 8.7 Windows: Authenticode, SmartScreen, EV

* SmartScreen weighs publisher and file-hash reputation. Reputation "can take several weeks and hundreds of clean installs".
* "**EV certificates no longer bypass SmartScreen**… paying a premium for EV solely to avoid SmartScreen warnings is no longer justified" ([Microsoft Learn, updated 2026-05-06](https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation)).
* Microsoft recommends **Artifact Signing** (formerly Trusted Signing): from USD 9.99 a month, no hardware token, works from CI. Store-distributed apps never see SmartScreen warnings (same page).
* **For Mini:** sign Mini and every engine artifact with the *same* publisher identity through Artifact Signing, so reputation accumulates on one publisher. Engine artifacts are downloaded by Mini rather than a browser, so they carry no Mark of the Web, and SmartScreen does not prompt for them. The host still checks the Authenticode signature (`WinVerifyTrust`) and the pinned publisher before launch.

### 8.8 Linux packaging

* Ship the engine as a tarball unpacked under the profile (no root needed).
* **Sandbox.** Chromium needs unprivileged user namespaces or a setuid helper. Ubuntu 24.04's AppArmor `unprivileged_userns` restriction breaks Chromium builds that have no AppArmor profile ([AppArmor #394](https://gitlab.com/apparmor/apparmor/-/issues/394)). Mini's installer (`.deb`/`.rpm`) should install an AppArmor profile for the engine's path. The host must detect the failure and explain it, as the spike does for root.
* **Flatpak.** If Mini ships as a Flatpak, Chromium's sandbox must go through **zypak**, which "the majority of the Electron and Chrome-based Flatpaks on Flathub" use ([zypak](https://github.com/refi64/zypak)).
* EVS does not sign Linux binaries, and the Linux Widevine CDM does not use VMP ([EVS wiki](https://github.com/castlabs/electron-releases/wiki/EVS)).

### 8.9 Auto-update

CfT never updates itself. With our own builds we own updates: a portal job tracks CEF stable, builds and signs per platform, publishes a pack version with new hashes, and the host fetches it in the background and swaps at the next engine start (§ 4.3). Keep the Widevine CDM on Chromium's component updater, which handles CDM updates from Google ([castLabs components](https://github.com/castlabs/electron-releases/blob/master/docs/api/components.md)).

### 8.10 Crash reporting

CEF uses Crashpad on Windows and macOS and Breakpad on Linux. It is configured by `crash_reporter.cfg`; with `ServerURL` set, minidumps are POSTed there, otherwise they stay on disk ([CEF CrashReporting](https://bitbucket.org/chromiumembedded/cef/wiki/CrashReporting.md)). CfT only keeps local dumps. **For Mini:** keep dumps local by default, offer "Send crash report" after an unexpected `service.exited`, and upload to a Mini endpoint with symbols stored per pack version. Never upload without consent.

### 8.11 Gain/loss table

| Area | Ship CfT | Sign our own CEF | What we do about the loss |
| --- | --- | --- | --- |
| Legal right to distribute | **Lose**: Google ToS forbids it | **Gain**: BSD plus notices | — |
| Intended use | testing only; "trustworthy content" | a product engine | — |
| Build infrastructure | none | none (prebuilt) or 3 builders (source) | start from prebuilt |
| Security updates | none automatic; we would re-publish CfT | our pipeline; about 7-day lag target | § 8.3 policy, staleness refusal |
| Google API services | keys absent in CfT anyway | absent | Sync: not needed. Safe Browsing: Web Risk or another list. Geolocation: OS services. Translate: Mini action |
| H.264/AAC | yes (personal-use license) | **Lose** with prebuilt CEF | route to Built-in; later OS decoders or ECS |
| Widevine | CDM bundled (21 MB, **measured**); production use **unverified** and not ours to ship | **Lose** on macOS/Windows until VMP signing; Linux needs no VMP | § 9 |
| macOS signing | Google's signature | Our Developer ID, 5 bundles, notarization | CI job; team-ID pinning |
| Windows reputation | Google's | ours | Artifact Signing, one publisher identity |
| Linux | zip | tarball, AppArmor profile, zypak in Flatpak | installer ships the profile |
| Crash reports | local only | ours (Crashpad/Breakpad) | consented upload endpoint |
| Our own patches (OSR, IME, a11y, branding) | no | yes | — |
| Chrome extensions (`--load-extension`) | yes | CEF: Chrome-style browsers only | verify in phase 2 |

**Recommendation.** Sign our own builds. Phase 2 starts from **prebuilt CEF re-signed by Mini**, which needs no build farm and keeps legal clarity. Accept two temporary losses, H.264/AAC and Widevine on macOS/Windows, and cover both by routing those pages to Built-in, which has both on macOS and Windows. Decide in phase 3 between building CEF with OS decoders plus castLabs 3PL VMP certification, and an ECS-based helper (an Electron exception). Keep CfT only for agents and developers.

## 9. DRM

### 9.1 FairPlay in WKWebView (macOS; iOS later)

* Safari on macOS supports FairPlay through EME (`com.apple.fps`), and Netflix lists Safari 14+ on Mac at Ultra HD ([Netflix](https://help.netflix.com/en/node/23742)).
* In third-party WKWebView apps the evidence is indirect:
  * A WebKit bug from 2024-12-17 reports that FairPlay EME "works in WKWebView on iOS without issue" and fails only in Mac Catalyst WKWebView ([WebKit #284841](https://bugs.webkit.org/show_bug.cgi?id=284841)). It is still open. Mini uses AppKit WKWebView, not Catalyst.
  * Older Apple-forum threads (2017–2018) are inconclusive ([forum 84880](https://developer.apple.com/forums/thread/84880), [forum 108377](https://developer.apple.com/forums/thread/108377)).
  * WKWebView-based Netflix wrappers exist ([macos-netflix](https://github.com/jellybeansoup/macos-netflix)).
  * Orion (WKWebView) saw Netflix and Disney+ failures in 2022 that were fixed by a WebKit update ([Orion feedback](https://orionfeedback.org/d/2785-netflix-stream-error/31)).
* **Entitlements:** none documented for FairPlay EME in WKWebView. Hardened runtime is enough for the WebKit content processes, which are Apple's. Element fullscreen (`isElementFullscreenEnabled`) must be turned on for players.
* **Status: likely, unverified.** Services may also sniff the user agent and give non-Safari WKWebView apps a lower tier.
* **Spike:** run `requestMediaKeySystemAccess('com.apple.fps', …)` plus Netflix, Disney+, Prime and Spotify in Mini's WKWebView on Apple silicon. Record the resolution with each service's debug overlay.

### 9.2 PlayReady and Widevine in WebView2 (Windows)

* A third-party probe on WebView2 Runtime 156.0.4314.50 (2026-10-30) found:
  * Widevine available at no robustness and `SW_SECURE_CRYPTO`, but **not** `HW_SECURE_ALL`;
  * PlayReady `com.microsoft.playready.recommendation` available, but **not** SL3000;
  * ClearKey available;
  * "no browser argument or setting was required";
  * Spotify played for 20 minutes ([OmniDeck spike](https://raw.githubusercontent.com/poli0981/OmniDeck/main/docs/spikes/01-drm-widevine.md)).
* Another project reports "Disney+ passed" in WebView2 ([Syrinx #146](https://github.com/Fledge-Software/Syrinx-app/issues/146)).
* Microsoft's feedback repo has a request for Widevine and a statement that WebView2 "support playready already" ([WebView2Feedback #4828](https://github.com/MicrosoftEdge/WebView2Feedback/issues/4828)).
* **Conclusion:** software-level DRM works. Hardware DRM (Netflix 4K, some HD tiers) does not.

### 9.3 Widevine in WebKitGTK/WPE (Linux)

* There is **no supported path for a desktop app.** WPE has EME code, but "you will need a license agreement with DRM CDM providers… this part is not open source". The options are a licensed Thunder OCDM plugin, or writing your own CDM backend ([WPE FAQ](https://wpewebkit.org/about/faq.html)).
* Igalia's Thunder work supports Widevine only "with the proper credentials as it is closed source" (2020) ([Igalia](https://blogs.igalia.com/xrcalvar/category/planets/planet-webkitgtk/)).
* This targets set-top-box vendors with a Widevine device license. **On Linux, DRM comes from the Chromium pack.**

### 9.4 Widevine in CEF/Chromium and VMP

* Widevine lists "Chromium Embedded Framework/Electron" among supported browsers. "A license agreement is required", and "Widevine does not assess any fee" ([Widevine overview](https://developers.google.cn/widevine/drm/overview?hl=en)).
* The CDM is delivered by Chromium's component updater. On Linux, a first install needs a restart ([castLabs components](https://github.com/castlabs/electron-releases/blob/master/docs/api/components.md)).
* **VMP** (Verified Media Path) applies on **macOS and Windows**. The host app's binaries must carry a VMP signature; license servers that enforce VMP refuse others ("Verified media path cannot be verified") ([Kodi VMP wiki](https://github.com/xbmc/inputstream.adaptive/wiki/Verified-Media-Path-%28VMP%29)).
* **Linux has no VMP.** EVS does not sign Linux, and the Linux CDM "doesn't support VMP" ([EVS wiki](https://github.com/castlabs/electron-releases/wiki/EVS)). So a Mini-signed CEF on Linux can use Widevine L3 once we have the (free) Widevine agreement. Persistent (offline) licenses are not available on Linux ([castLabs](https://github.com/castlabs/electron-releases)).

### 9.5 castLabs ECS and EVS

* ECS builds are "VMP-signed for development". For production, "sign up for our EVS service". "Previously a license agreement with Google Widevine was required… with EVS this is no longer necessary". Support is full on Windows and macOS and partial on Linux ([castLabs electron-releases](https://github.com/castlabs/electron-releases)).
* **EVS is free** ("free service, but requires signup"). Version 1.3.3 was released 2026-11-02 ([PyPI castlabs-evs](https://pypi.org/project/castlabs-evs)).
* **Custom (non-ECS) builds, which includes our CEF,** need commercial certification: "once an implementation is audited commercial 3PL access to EVS is granted", for select accounts only ([EVS wiki](https://github.com/castlabs/electron-releases/wiki/EVS)).
* Widevine's 3PL program lists castLabs (`3pl@castlabs.com`) among its partners. **Costs and timelines are not public** ([Widevine 3PL](https://developer.widevine.com/solutions/widevine-3pl)). Expect a paid engagement and weeks to months; ask castLabs for a quote.
* Persistent licenses were removed from the browser CDM as of ECS v42 (EVS wiki).
* **Two routes for macOS/Windows Widevine in the Chromium pack:**
  * **(a) CEF plus castLabs 3PL audit:** paid, keeps "no Electron".
  * **(b) An ECS-based helper**, an Electron main process with no Node exposed to pages and off-screen rendering with shared textures: free EVS, but Electron enters the dependency tree. That breaks ARCHITECTURE.md's "no Electron", although it stays outside Mini's own binary and RSS budget.
* **Recommendation:** ask castLabs for the 3PL quote now. Choose in phase 3.

### 9.6 Widevine in Chrome for Testing

The CfT linux64 zip contains `WidevineCdm` (21 MB, **measured**), and its component updates are off by default ([CfT differences](https://chromium.googlesource.com/chromium/src.git/+show/main/docs/chrome_for_testing/README.md)). Whether CfT's macOS/Windows binaries carry production VMP signatures that license servers accept is **unverified**. The question is moot for people: CfT cannot be distributed (§ 8.1).

### 9.7 What the services require

| Service | Requirement (source) |
| --- | --- |
| **Netflix** | Supported: Edge, Chrome, Firefox and Opera on Windows, Mac and Linux; Safari 14+ on Mac. Max resolution: Chrome Ultra HD on Windows, Full HD on Mac/Linux; Edge Ultra HD on Windows; Safari Ultra HD on Mac; Firefox Full HD. "We can't guarantee Netflix will work… with a Linux OS" ([Netflix, accessed 2026-11-07](https://help.netflix.com/en/node/23742)). UHD on PC needs hardware DRM and HDCP 2.2 ([PallyCon](https://medium.com/pallycon/why-cant-i-watch-netflix-in-ultra-hd-on-my-chrome-browser-525933dad5bb); its "720p in Chrome" claim is outdated per Netflix's own table) |
| **Disney+** | Briefly required the highest Widevine level, then lowered it in Dec 2019, so Linux browsers (L3, "software encryption only") work ([BleepingComputer, 2019-12-05](https://www.bleepingcomputer.com/news/linux/disney-now-works-in-linux-after-drm-tweak/)). WebView2 reported working ([Syrinx #146](https://github.com/Fledge-Software/Syrinx-app/issues/146)) |
| **Prime Video** | Chrome, Firefox, Edge, Safari and Opera; "up to HD" on Windows and macOS; on other OSes "playback is restricted to standard definition" ([Prime Video](https://primevideo.com/supported-browsers)) |
| **Spotify** | Chrome, Firefox, Edge, Opera and Safari. "Playback of protected content is not enabled" means Widevine is off ([Spotify](https://support.spotify.com/in-en/article/web-player-help/)). WebView2 confirmed (OmniDeck) |

Services also gate on the **user agent**. Mini's engines should send their family's stock UA (Safari-like for WKWebView, Edge-like for WebView2, Chrome-like for CEF) and must not add a "Mini" token that breaks allowlists.

### 9.8 Matrix: streaming service × engine × platform, "likely works?"

Legend: **Yes** = documented or observed by a third party; **Likely** = expected, needs our spike; **No** = no CDM or VMP blocked; resolution in brackets where a source gives it.

| Service | macOS Built-in (WKWebView, FairPlay) | Windows Built-in (WebView2, PlayReady/Widevine SW) | Linux Built-in (WebKitGTK) | Chromium pack, Linux (Widevine L3) | Chromium pack, macOS/Windows, no VMP | Chromium pack, macOS/Windows, VMP-signed | CfT |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Netflix | Likely (up to Safari tier; UA-dependent) | Likely (HD at most; no HW DRM) | No | Likely (Full HD per Netflix's Linux Chrome row; "no guarantee") | No | Likely (Full HD Mac; UHD Windows needs HW CDM, so no) | n/a |
| Disney+ | Likely | Yes (reported) | No | Likely | No | Likely | n/a |
| Prime Video | Likely (HD) | Likely (HD) | No | Likely (SD) | No | Likely (HD) | n/a |
| Spotify | Likely | Yes | No | Likely | No (Widevine refused) | Likely | n/a |

### 9.9 Recommended path to DRM parity

1. **Phase 1.** Probe EME in every engine at startup (`com.apple.fps`, `com.microsoft.playready.recommendation`, `com.widevine.alpha`, each with robustness levels) and report it in `GET /api/v1/engines` `features.drm`. When a page calls `requestMediaKeySystemAccess` and the current engine lacks the key system, show "This video needs protected playback. Open in Built-in?" (or "…in Chromium" on Linux), carrying cookies across (§ 11). Run the macOS and Windows service spikes from § 9.1–9.2.
2. **Phase 2 (Linux).** Sign the Widevine license agreement (free) and enable Widevine through the component updater in our CEF build. Verify Netflix, Disney+, Prime and Spotify.
3. **Phase 3 (macOS/Windows Chromium).** Use castLabs 3PL plus EVS for our CEF, or the ECS helper. Add OS-decoder H.264/AAC at the same time, since CENC streams need it.
4. **Never** ship Widevine without VMP on macOS/Windows "to try": license servers refuse it, and people see broken players.

## 10. Platforms

### 10.1 Windows: WebView2 as the built-in engine

* **Runtime.** Use Evergreen, which "ensures that your WebView2 app is taking advantage of the latest… security updates". It is part of Windows 11, and "the vast majority of Windows 10 devices" have it. Ship the ~2 MB bootstrapper for the rest. Fixed Version is not updated automatically, so avoid it ([Distribution, updated 2025-10-15](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution)).
* **Child windows.** Windowed hosting puts WebView2 in a child HWND that takes OS input directly; this matches Mini's native child views. Visual hosting (`CompositionController`) makes the app forward input and handle scaling ([Windowed vs visual hosting, updated 2026-05-27](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/windowed-vs-visual-hosting)). Start windowed, through wry, which already uses WebView2 on Windows.
* **Snapshots for occlusion.** `CapturePreview(format, stream, handler)` writes PNG (or JPEG) of "what WebView is displaying". It fails before the first `ContentLoading` ([ICoreWebView2, 2026-11-03](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2)).
* **Cookies.** `ICoreWebView2CookieManager` has `GetCookies` (an empty URI returns all cookies in the profile), `CreateCookie`, `AddOrUpdateCookie`, `CopyCookie` and the `DeleteCookie*` family ([CookieManager, 2026-10-23](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2cookiemanager)). Each profile is a WebView2 user data folder plus profile name, which maps to Mini's stores.
* **DRM:** see § 9.2. **DevTools:** WebView2 has CDP through `CallDevToolsProtocolMethod`, so agent automation largely works on Built-in on Windows.
* **Engine packs on Windows:** Chromium (CEF) for Chrome extensions and full CDP; WebKit (WinCairo) only on demand.

### 10.2 iOS (later)

* **Rule:** outside the EU and Japan, browsers must use WKWebView. In the **EU** (iOS 17.4+ / iPadOS 18), Apple offers a **Web Browser Engine Entitlement** (dedicated browser apps with the default-browser entitlement) and an **Embedded Browser Engine Entitlement** (in-app browsing, which must link to the default browser) ([Apple](https://developer.apple.com/support/alternative-browser-engines/)). Both:
  * are EU-distributed only;
  * must pass 90 % of WPT and 80 % of Test262;
  * must fix exploited bugs within about 30 days;
  * must use memory-safe languages for code that processes web content;
  * must block third-party cookies by default and partition storage.
  * Embedded engines must ship engine updates within 15 days. A dedicated-browser engine must not sync state with other apps without permission.
* **Japan** got alternative engines with iOS 26.2 ([Engadget, 2025-12-18](https://www.engadget.com/mobile/apple-opens-up-ios-in-japan-in-response-to-new-regulations-174854950.html)).
* **For Mini:** Built-in (WKWebView) only. FairPlay in iOS WKWebView reportedly works (§ 9.1). Passkeys: WebKit "automatically handles WebAuthentication challenges"; an alternative engine would use `ASAuthorizationController` ([Apple, passkeys in browsers](https://developer.apple.com/documentation/authenticationservices/passkey-use-in-web-browsers.md)). Engine packs on iOS would mean a BrowserEngineKit Chromium port for EU/Japan only. **Not planned.**

### 10.3 Android (later)

* **Built-in:** Android System WebView (Chromium-based, updated through Play). Widevine works through `MediaDrm` after the app grants the `PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID` resource; L1 is available on many devices. The system WebView does not support Widevine VMP ([Vuplex](https://support.vuplex.com/articles/how-to-enable-widevine/)), but Android needs none.
* **GeckoView** is Mozilla's embeddable Gecko. It supports EME with an app approval hook (`media.eme.require-app-approval`) ([Bugzilla 1524091](https://bugzilla.mozilla.org/show_bug.cgi?id=1524091)). It would be a pack with WebExtensions support.
* **Chromium-based:** an app may bundle its own Chromium (as Samsung Internet and Brave do), so a Chromium engine pack is allowed. It is large (about 100 MB or more per ABI) and must be updated weekly.
* **Mapping:** engine packs fit as on desktop, except that Play policy on downloading executable code means an engine is delivered as a separate app or a Play Feature Delivery module, not an arbitrary download (**unverified**; check Play's policy before planning).

### 10.4 How the pack design maps

| Platform | Built-in | Packs offered | Pixel path | DRM |
| --- | --- | --- | --- | --- |
| macOS | WKWebView | Chromium | IOSurface → CALayer | FairPlay (Built-in) |
| Linux | WebKitGTK | Chromium, WPE (optional) | dmabuf; screencast fallback | Widevine via Chromium pack |
| Windows | WebView2 | Chromium (extensions, CDP), WinCairo (on demand) | DXGI shared texture | PlayReady/Widevine SW (Built-in) |
| iOS | WKWebView | none | native | FairPlay |
| Android | System WebView | GeckoView or Chromium, as separate installs | native/SurfaceView | Widevine L1/L3 |

## 11. One profile across engines

Mini already owns history, bookmarks, passwords (the vault), tabs and site rules, so those always carry over. The engine-side state is below.

### 11.1 What can be shared or moved, per data type

| Data | Move between engines? | How / why |
| --- | --- | --- |
| Cookies, persistent | **Yes** | Export and import through engine APIs (§ 11.2) |
| Cookies, HttpOnly | **Yes** | Native cookie APIs and CDP see HttpOnly cookies (CDP `Cookie.httpOnly`); JavaScript-based copying would miss them, so never use it |
| Cookies, SameSite | **Yes, carefully** | Keep `None`, `Lax` and `Strict` exactly. Keep "unspecified" as unspecified: some browsers default to `Lax`, others do not ([MDN Set-Cookie](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie)) |
| Cookies, session | **Yes, only during a running Mini session** | They have no expiry (CDP `expires: -1`, `session: true`). Move them on a live switch, and drop them at quit as any browser would |
| Cookies, partitioned (CHIPS) | **Chromium↔Chromium only** | CDP carries `partitionKey {topLevelSite, hasCrossSiteAncestor}`, and if it is not set "the cookie will be set as not partitioned" ([CDP Network.pdl](https://github.com/ChromeDevTools/devtools-protocol/blob/master/pdl/domains/Network.pdl)). No partition field was found in WebKit's `HTTPCookie` or WebView2's cookie API. **Skip partitioned cookies across families**, and never import them unpartitioned (that would leak cross-site state). Count them as `skipped` |
| localStorage, sessionStorage | No | No public import API in WebKit. CDP `DOMStorage` could read Chromium's, but there is no symmetric write into WKWebView/WebKitGTK |
| IndexedDB, Cache Storage, OPFS | No | Engine-specific formats; CDP only tracks or inspects them |
| Service workers, push subscriptions | No | Registrations are engine-bound; push endpoints belong to the engine's push service |
| HTTP cache | No | Rebuilt automatically; no loss beyond speed |
| Site permissions (camera, mic, location, notifications) | **Yes, Mini-owned** | Store decisions in Mini and answer each engine's prompt from them: WKUIDelegate media-capture decision, WebKitGTK `permission-request`, WebView2 `PermissionRequested`, CDP `Browser.grantPermissions` |
| Passkeys / WebAuthn | **Shared through the OS** where the engine uses the platform authenticator | WKWebView handles WebAuthn itself ([Apple](https://developer.apple.com/documentation/authenticationservices/passkey-use-in-web-browsers.md)). A macOS browser app needs Apple's gated `com.apple.developer.web-browser.public-key-credential` entitlement for full passkey access ([forum 829169](https://developer.apple.com/forums/thread/829169)); request it early. Windows engines use Windows Hello. Chromium-pack passkeys on macOS without that entitlement: security keys only (**unverified**) |
| Client certificates | **OS store on macOS and Windows** (shared). **Linux: separate** (Chromium uses NSS, WebKitGTK uses GnuTLS/PKCS#11) | On Linux, Mini lists which engine has the certificate |
| HSTS (dynamic) | No | Preload lists are built in. Dynamic entries are re-learned on the first HTTPS visit. Mini upgrades typed URLs to HTTPS by default, which removes the one-request downgrade window |
| Saved passwords, autofill | Mini vault | Never in an engine store |

### 11.2 APIs per engine

| Engine | Read | Write | Notes |
| --- | --- | --- | --- |
| WKWebView | `WKHTTPCookieStore.getAllCookies` / `getCookies(for:)` | `setCookie` / `setCookies`, `delete` | macOS 10.13+; from `WKWebsiteDataStore`; observer for changes ([Apple](https://developer.apple.com/documentation/webkit/wkhttpcookiestore.md)) |
| WebKitGTK / WPE | `webkit_cookie_manager_get_all_cookies` | `webkit_cookie_manager_replace_cookies`, `add_cookie` | 2.42+ API ([WebKitGTK `replace_cookies`](https://webkitgtk.org/reference/webkit2gtk/stable/method.CookieManager.replace_cookies.html)); `SoupCookie` values |
| WebView2 | `CookieManager.GetCookies("")` | `CreateCookie` + `AddOrUpdateCookie` | per user data folder/profile ([Microsoft](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2cookiemanager)) |
| Chromium pack (CDP) | `Storage.getCookies` | `Storage.setCookies` (`CookieParam` with `url`, `sameSite`, `partitionKey`, `sourceScheme`) | browser-wide, per browser context ([CDP Storage](https://chromedevtools.github.io/devtools-protocol/tot/Storage/)) |

### 11.3 Pitfalls

* **Cookie encryption at rest.** Chromium encrypts its cookie database with the Keychain (macOS), DPAPI plus **App-Bound Encryption** since Chrome 127 (Windows), or kwallet/libsecret (Linux) ([Google Security Blog, 2024-07-30](https://security.googleblog.com/2024/07/improving-security-of-chrome-cookies-on.html)). Never read engine SQLite files. Always use the live APIs above, with the engine running. The host holds exported cookies only in memory, never in logs, and zeroes them after import.
* **`__Host-` cookies** must be Secure, set from HTTPS, with no `Domain` and `Path=/` ([MDN](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie)). Import them as *host-only* cookies: CDP `url: "https://host/"` without `domain`. In WKWebView use `HTTPCookie` without a leading-dot domain. If you add a domain, the import is rejected or turns into a different cookie.
* **Host-only vs domain cookies.** A leading dot (`.example.com`) means domain cookie in WebView2 and Soup; WebKit's `HTTPCookie` distinguishes them by the domain string. Keep the original form exactly.
* **`__Secure-` and `Secure`**: import only for HTTPS. Keep `sourceScheme` where CDP has it.
* **Expiry.** Copy expiry as is. Do not extend. Safari's tracking prevention caps some script-set cookies; re-importing those with a longer expiry would defeat it.
* **Partitioned cookies:** see § 11.1. Must be Secure ([MDN CHIPS](https://developer.mozilla.org/en-US/docs/Web/Privacy/Guides/Privacy_sandbox/Partitioned_cookies)).
* **Bound sessions** (device-bound session credentials, token binding) and sites that pin a session to a fingerprint or user agent will sign the person out anyway. This is why the warning exists.
* **Private store:** never exported (CONTRACT § 3.6).

### 11.4 Recommended migration design

1. `POST /engines/switch {to, migrate: true}`. The host starts the target engine if needed, exports from the source with its API, filters and imports, then sets `browser.engine` and emits `engine.changed`.
2. Filter: drop expired cookies, partitioned cookies across families, and cookies for `localhost`/IP origins (unless the person opts in). Keep everything else, flags exactly as they were.
3. Before a single tab opens in another engine ("Reopen in Chromium"), do a **targeted sync** of that site's cookies (both registrable-domain and host cookies) in both directions, newest `lastAccess` wins where the API exposes it, otherwise the source wins.
4. Result: `{cookies: {moved, skipped}, notMoved: [...], warnings}`. Show it as one line after the switch.
5. Keep each engine's physical store. Switching back finds its own site storage intact, and cookies are re-synced.

**Warning copy (switch dialog):**

> **Switch to Chromium?**
> Your bookmarks, history, passwords and open tabs come with you, and we'll move your sign-ins (cookies) so most sites keep you signed in.
> Some things stay with the old engine: offline site data, site caches and some cross-site sign-ins. A few sites may ask you to sign in again.
> Private windows are never moved.
> [Switch] [Cancel]

After the switch: "Switched to Chromium. Moved 412 sign-in cookies; 9 couldn't be moved."

## 12. Capabilities per engine

| | WKWebView | WebKitGTK | WebView2 | Chromium pack (CEF) |
| --- | --- | --- | --- | --- |
| Extensions | `WKWebExtension` (macOS 15.4+) | in-process C extensions, not WebExtensions | Edge extensions: limited (**unverified**) | Chrome extensions (CEF Chrome-style) |
| DevTools | Web Inspector (`isInspectable`) | WebKit inspector | Edge DevTools / CDP | Chrome DevTools over CDP |
| Agent automation | `eval` and events | `eval`, WebKitWebDriver | CDP via `CallDevToolsProtocolMethod` | full CDP |
| DRM | FairPlay | none | PlayReady, Widevine (SW) | Widevine: Linux phase 2, macOS/Windows phase 3 |
| H.264/AAC | OS | GStreamer (distro plugins) | yes | no (prebuilt); OS decoders later |

## 13. Phased plan and risks

**Phase 0: done.** `host.service`, the CfT preview app, and the measurements.

**Phase 1 (about 3–4 weeks): choice up front, Windows built-in, cookies, DRM routing.**

1. The engine registry (`GET /api/v1/engines`), the onboarding cards and Settings › Browser engine, with availability per platform.
2. **WebView2 as Built-in on Windows** (wry): child HWND, `CapturePreview` for occlusion snapshots, profiles mapped to user data folders, Evergreen bootstrapper.
3. Cookie export/import for WKWebView, WebKitGTK, WebView2 and CDP; `POST /engines/switch`; the warning dialog; per-tab targeted sync.
4. Startup EME probe into `features.drm`; the "Open in Built-in for protected video" route.
5. Spikes: FairPlay in AppKit WKWebView and WebView2 against Netflix, Disney+, Prime and Spotify (§ 9.1–9.2).
6. CfT stays as "developer mode" for agents (fetched from Google at the person's request, labelled a testing build).

**Phase 2 (about 8–12 weeks): Chromium pack for people.**

1. A CEF helper (Rust/C++), off-screen rendering with shared textures, IME and accessibility mirroring (required, because Chromium is offered up front).
2. CI: download prebuilt CEF, sign, notarize (macOS), Authenticode via Artifact Signing (Windows), tarball plus AppArmor profile (Linux). Portal publish within 7 days of CEF stable; staleness refusal.
3. Crashpad/Breakpad with consented uploads.
4. Widevine on Linux after signing the Widevine license agreement.
5. Decide Safe Browsing (Web Risk vs another list) and geolocation (OS services).
6. Start the castLabs 3PL conversation (quote, timeline).

**Phase 3: parity and reach.**

* Widevine plus H.264/AAC in the Chromium pack on macOS/Windows: CEF from source with OS decoders and 3PL VMP, or the ECS helper with an architecture exception.
* The WPE pack (Linux) and WinCairo (Windows) only on demand.
* iOS (WKWebView) and Android (System WebView; packs as separate installs).

**Risks.**

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Redistributing CfT | ToS breach; no updates | CfT only in developer mode, fetched from Google, labelled |
| Chromium patch lag | exploitable engine | 7-day / 72-hour policy; refuse after 42 days; offer Built-in |
| No H.264/AAC in prebuilt CEF | broken videos, DRM streams | route to Built-in; OS decoders or ECS in phase 3 |
| VMP signing for our CEF is paid and slow (3PL) | no Netflix-class playback in the Chromium pack on macOS/Windows | Built-in engines already play there; start the 3PL conversation early; ECS fallback |
| WKWebView FairPlay or UA gating fails for some services | DRM gap on macOS | phase 1 spike; stock Safari UA; fall back to "Open in Safari" |
| WebView2 lacks hardware DRM | no UHD on Windows | state it in the engine card; acceptable for parity with "HD" |
| Cookie migration signs people out or leaks partitioned state | trust | warning copy; skip partitioned across families; exact flag copy; never touch private |
| RAM: Chromium 2–3× WebKit | breaks the light promise if chosen | Built-in is the default card; stop engines after 5 min idle |
| IME and accessibility missing in off-screen engines | excludes people | phase 2 blocker for release to everyone |
| macOS trust of downloaded engines | malware vector | signed manifest, sha256, team-ID pinned code-signature check |
| Ubuntu AppArmor / Flatpak sandbox | Chromium will not start | ship an AppArmor profile; zypak in Flatpak; explain failures |
| Passkey entitlement denied by Apple | passkeys limited in the Browser | request early; security keys still work |

## 14. Answers for the person

* **Light by default:** Built-in is the recommended first choice everywhere. Chromium is one tap away for developers, and Settings shows exactly what each platform offers.
* **Windows:** the built-in engine is Microsoft's WebView2, which is already Chromium-based, so most Windows users never need the download.
* **Signing ourselves:** yes, we should. We cannot legally hand out Google's "Chrome for Testing", and it is meant only for testing.
* **What we lose by signing ourselves:** Google's sync (no non-Google browser has it), free Safe Browsing (we need a paid or alternative list), built-in H.264/AAC video, and Netflix-style DRM in our Chromium on Mac and Windows until it is VMP-signed. We also take on our own updates, crash reports and Windows reputation.
* **What we gain:** permission to ship it, our own fixes (input, accessibility), our own update speed, and no dependence on a testing build.
* **Security:** Chrome fixes ship weekly. We commit to updating our engine within a week (3 days for actively exploited bugs) and refuse to run a badly outdated one.
* **DRM on Mac:** Safari's FairPlay is in the built-in engine. It should play Netflix, Disney+, Prime and Spotify; we will confirm with a test.
* **DRM on Windows:** WebView2 already plays Widevine and PlayReady in software (others have seen Spotify and Disney+ work), but not 4K.
* **DRM on Linux:** the built-in WebKitGTK cannot do DRM. Our Chromium pack can, with Google's free Widevine license, at up to HD (Netflix Full HD, Prime SD).
* **DRM in our Chromium on Mac and Windows:** needs a special signature (castLabs). It is free for their Electron build and paid for a custom build. We will get a quote; until then those videos open in Built-in automatically.
* **One profile:** bookmarks, history, passwords and tabs always follow you, and sign-in cookies move when you switch. Offline site data does not, so a few sites may ask you to sign in again, and we will say so.
* **iOS and Android later:** iPhone uses Apple's engine (other engines are allowed only in the EU and Japan). Android uses its built-in WebView first.

## Sources (all checked 2026-11-07 unless a date is given)

* Chrome for Developers, "Chrome for Testing" (updated 2023-06-12): https://developer.chrome.com/blog/chrome-for-testing
* Chromium, CfT differences: https://chromium.googlesource.com/chromium/src.git/+show/main/docs/chrome_for_testing/README.md
* CfT repository: https://github.com/GoogleChromeLabs/chrome-for-testing
* Google Chrome Additional Terms (modified 2025-09-30): https://www.google.com/chrome/terms/
* Google Terms of Service (effective 2026-07-30): https://policies.google.com/terms?hl=en
* Chromium Linux build instructions: https://chromium.googlesource.com/chromium/src/+/main/docs/linux/build_instructions.md
* CEF AutomatedBuildSetup: https://bitbucket.org/chromiumembedded/cef/wiki/AutomatedBuildSetup.md
* CEF BranchesAndBuilding: https://bitbucket.org/chromiumembedded/cef/wiki/BranchesAndBuilding.md
* CEF CrashReporting: https://bitbucket.org/chromiumembedded/cef/wiki/CrashReporting.md
* CEF helper bundles (2019-11-06): https://groups.google.com/g/cef-announce/c/YK6CTvGNhlY
* CEF issue 3559, proprietary codecs: https://github.com/chromiumembedded/cef/issues/3559
* CEF builds index: https://cef-builds.spotifycdn.com/index.json
* Google Security Blog, weekly Chrome updates (2023-08): https://security.googleblog.com/2023/08/an-update-on-chrome-security-updates.html
* Google Security Blog, App-Bound Encryption (2024-07-30): https://security.googleblog.com/2024/07/improving-security-of-chrome-cookies-on.html
* Chromium API keys: https://www.chromium.org/developers/how-tos/api-keys/
* Chromium blog, private API limits (2021-01): https://blog.chromium.org/2021/01/limiting-private-api-availability-in.html
* Safe Browsing permitted use: https://developers.google.com/safe-browsing/reference/Appropriate.Usage
* Widevine DRM overview: https://developers.google.cn/widevine/drm/overview?hl=en
* Widevine 3PL: https://developer.widevine.com/solutions/widevine-3pl
* castLabs electron-releases: https://github.com/castlabs/electron-releases ; EVS wiki: https://github.com/castlabs/electron-releases/wiki/EVS ; components: https://github.com/castlabs/electron-releases/blob/master/docs/api/components.md
* castlabs-evs on PyPI (1.3.3, 2026-11-02): https://pypi.org/project/castlabs-evs
* Kodi inputstream.adaptive, VMP: https://github.com/xbmc/inputstream.adaptive/wiki/Verified-Media-Path-%28VMP%29
* WPE FAQ (EME): https://wpewebkit.org/about/faq.html ; Igalia EME (2020-09-02): https://blogs.igalia.com/xrcalvar/category/planets/planet-webkitgtk/
* WebKit bug 284841 (2024-12-17): https://bugs.webkit.org/show_bug.cgi?id=284841
* Apple forums 84880, 108377, 829169: https://developer.apple.com/forums/thread/84880 , https://developer.apple.com/forums/thread/108377 , https://developer.apple.com/forums/thread/829169
* Orion feedback, Netflix (2022): https://orionfeedback.org/d/2785-netflix-stream-error/31 ; macos-netflix: https://github.com/jellybeansoup/macos-netflix
* Apple, notarization: https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution.md ; allow-jit: https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.security.cs.allow-jit.md
* Apple, WKHTTPCookieStore: https://developer.apple.com/documentation/webkit/wkhttpcookiestore.md ; passkeys in browsers: https://developer.apple.com/documentation/authenticationservices/passkey-use-in-web-browsers.md
* Apple, alternative browser engines (EU): https://developer.apple.com/support/alternative-browser-engines/ ; Engadget, Japan (2025-12-18): https://www.engadget.com/mobile/apple-opens-up-ios-in-japan-in-response-to-new-regulations-174854950.html
* Microsoft Learn, SmartScreen reputation (2026-05-06): https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation
* Microsoft Learn, WebView2 distribution: https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution ; hosting: https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/windowed-vs-visual-hosting ; ICoreWebView2: https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2 ; CookieManager: https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2cookiemanager
* WebView2Feedback 4828: https://github.com/MicrosoftEdge/WebView2Feedback/issues/4828
* OmniDeck WebView2 DRM spike (2026-10-30): https://raw.githubusercontent.com/poli0981/OmniDeck/main/docs/spikes/01-drm-widevine.md ; Syrinx issue 146 (2026-10-24): https://github.com/Fledge-Software/Syrinx-app/issues/146
* Netflix supported browsers: https://help.netflix.com/en/node/23742 ; Prime Video: https://primevideo.com/supported-browsers ; Spotify: https://support.spotify.com/in-en/article/web-player-help/
* BleepingComputer, Disney+ on Linux (2019-12-05): https://www.bleepingcomputer.com/news/linux/disney-now-works-in-linux-after-drm-tweak/ ; PallyCon on Netflix UHD: https://medium.com/pallycon/why-cant-i-watch-netflix-in-ultra-hd-on-my-chrome-browser-525933dad5bb
* Vuplex, Widevine per platform: https://support.vuplex.com/articles/how-to-enable-widevine/ ; Mozilla Bugzilla 1524091: https://bugzilla.mozilla.org/show_bug.cgi?id=1524091
* CDP Network.pdl: https://github.com/ChromeDevTools/devtools-protocol/blob/master/pdl/domains/Network.pdl ; CDP Storage: https://chromedevtools.github.io/devtools-protocol/tot/Storage/
* WebKitGTK `CookieManager.replace_cookies`: https://webkitgtk.org/reference/webkit2gtk/stable/method.CookieManager.replace_cookies.html
* MDN Set-Cookie: https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Set-Cookie ; MDN partitioned cookies: https://developer.mozilla.org/en-US/docs/Web/Privacy/Guides/Privacy_sandbox/Partitioned_cookies
* AppArmor issue 394: https://gitlab.com/apparmor/apparmor/-/issues/394 ; zypak: https://github.com/refi64/zypak
* Earlier study sources still cited: WebKit blog 13936, Apple `WKWebExtension`, WPE overview, Fujii on WinCairo, TeamDev CALayer, Raymond Chen, wayland-protocols 74, Eclectic Light quarantine, `cef` crate OSR import, `cef_render_handler.h` mirror.
