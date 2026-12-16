# Cross-platform and mobile architecture (design)

Written 2026-11-11. This is a design spec: it sets the target for desktop parity, an Android and iOS host, a touch shell mode and how capabilities degrade. It adds no code. The shell work it builds on is in `ui/shell` (the hidden-sidebar sheet under 800 px, `layout.mode` single-surface modes, the sidebar's keyboard reorder and the palette's combobox). Read it with `docs/ARCHITECTURE.md`, `docs/CONTRACT.md` and `developer/ui-guidelines.md`.

## 1. Goals and non-goals

**Goals**

1. One contract everywhere. A `.minipkg` that runs on macOS runs on Linux, Windows, iPadOS, iOS and Android with no rebuild. Hosts differ only in which capabilities they grant and in the layout the shell picks.
2. One shell. `@mini/shell` and `@mini/kit` are the UI on every platform. Native code hosts webviews and does only what a webview cannot.
3. The same security model. Actors, grants, requests, the vault and the activity log behave the same on a phone. A phone is never a weaker way in.
4. Honest degradation. When a platform cannot do something (a PTY on iOS), the shell says so in plain words and offers a paired desktop or an org runner. It never fails silently.

**Non-goals (this round)**

* App Store or Play Store packaging, signing and review. These are covered later in `docs/DISTRIBUTION.md`.
* WebExtensions on mobile.
* A native (UIKit or Compose) UI. The shell stays web; only the host shell around it is native.

## 2. Desktop parity matrix

Mini's desktop host is `mini-desktop` (Tao window plus WRY webview). The shell runs in the main webview and app UIs run in sandboxed iframes inside it. The Browser app's pages are native child webviews placed over the iframe's rectangle (`host.webview`, see ARCHITECTURE § Desktop).

| Area | macOS | Linux | Windows | Chromium engine pack (all three) |
| --- | --- | --- | --- | --- |
| Shell webview | WKWebView (WRY) | WebKitGTK 4.1 (WRY, GtkOverlay) | WebView2 (WRY, Evergreen runtime) | n/a: the shell stays on the system webview |
| Browser pages (`host.webview`) | Child WKWebViews | Child WebKitGTK views in the overlay | Child WebView2 controllers | CEF (Chrome for Testing build) child windows, downloaded on demand (D22) |
| Glass / vibrancy | NSVisualEffectView: the sidebar is transparent (`.sidebar.glass`) | None: an opaque `--side` | Mica where available, else opaque | Follows the system webview |
| Occlusion (pop-ups over native pages) | `takeSnapshot` swap (state/occlusion.ts) | `webkit_web_view_get_snapshot` | `CapturePreview` | CEF off-screen capture |
| Window drag | Traffic-light inset, `windowDrag` | Client-side decorations, `windowDrag` | Custom title bar, `windowDrag` | n/a |
| Menus and shortcuts | NSMenu, ⌘ | GTK menu bar, Ctrl | Win32 menu, Ctrl | n/a |
| Drag and drop of files | `text/uri-list` file URLs (install dialog PL-14) | `text/uri-list` | `text/uri-list`, `File.path` absent | `File.path` exposed by CEF |
| Clipboard | `navigator.clipboard` (user gesture) | Same; Wayland needs focus | Same | Same |
| Inspect element | Developer mode only (D21) | Same | Same | DevTools in developer mode |
| Verified in CI | No (BL6) | Yes (headless WebKitGTK) | No (CR D8) | Linux only |

The shell has to behave the same on all of these. That means it uses tokens, not platform hex values. It must not rely on `-webkit-` behaviour without a fallback (the drag hairline in `sidebar.css` uses standard properties only), and it uses HTML5 drag and drop with no assumption that a `File` carries a path (see `pages/library/drop.ts`). Platform detection reads `window.__MINI__.platform` and does no user-agent sniffing.

## 3. Android and iOS host architecture

### 3.1 Shape

On a phone or tablet the host runs **in-process**, as it does in the desktop binary. A thin native app owns the window, the webviews and the OS integrations, and it links the Rust core as a static library.

```
┌──────────────── iOS app (Swift) / Android app (Kotlin) ────────────────┐
│  Native host shell                                                     │
│   • one WKWebView / android.webkit.WebView for @mini/shell             │
│   • child WKWebViews / WebViews for the Browser app's pages            │
│   • Keychain / Android Keystore  • notifications  • share sheet        │
│   • lifecycle (foreground, background, memory warnings)                │
│                      │ C ABI (uniffi)                                  │
│  ┌───────────────────▼───────────────────────────────────────────┐    │
│  │ libmini_core (Rust, staticlib / cdylib)                        │    │
│  │  mini-contract · mini-store (SQLite) · mini-seal · mini-caps   │    │
│  │  (mobile subset) · mini-runtime (QuickJS) · mini-host (HTTP    │    │
│  │  on 127.0.0.1 or a custom scheme, see 3.3)                     │    │
│  └───────────────────────────────────────────────────────────────┘    │
└────────────────────────────────────────────────────────────────────────┘
```

| Crate | On mobile | Notes |
| --- | --- | --- |
| `mini-contract` | As is | No I/O. Compiles for `aarch64-apple-ios`, `aarch64-linux-android`, `x86_64` simulators. |
| `mini-store` | As is | SQLite (bundled, WAL) in the app's sandbox: `Application Support/Mini` (iOS) and `filesDir/mini` (Android). Excluded from iCloud backup by default; the person can opt in. |
| `mini-seal` | As is, key from the OS | The data-protection key is wrapped by the Secure Enclave (iOS, `kSecAttrAccessibleWhenUnlockedThisDeviceOnly`) or by Android Keystore (StrongBox when present). Unlock can use biometrics through the native shell, which hands an unwrap token to `mini-seal`. |
| `mini-caps` | Feature-gated subset | `storage.kv`, `storage.person`, `net.fetch`, `vault`, `model`, `notify` and a scoped `host.fs` (app container plus files the person picks). `storage.person` is local and sealed like every kv value, so it works on a phone as on a desktop, with the same organisation-context rule (D19: `aboutMe: true`, read by no portal endpoint). Without `host.pty` and `host.process` (§ 5). Build with `--no-default-features --features mobile`. |
| `mini-runtime` | As is | QuickJS is an interpreter: no JIT, no writable executable pages. That is allowed on iOS (App Store rule 2.5.2 covers code that is not downloaded; app workers are data run by a bundled interpreter, the same as JS in a webview) and on Android. Worker memory is capped at 32 MB per app on phones. |
| `mini-host` | As is, smaller listener | Same HTTP API and WebSocket events. On mobile it listens only on loopback, or behind a custom URL scheme (3.3). |
| `mini-portal`, `mini-mcp`, `mini-desktop` | Not built | Portals are remote servers. MCP on a phone is reached through pairing (§ 5.3). Tao and WRY are replaced by the native host shell. |

There is **no `tao` and no multi-window**. The desktop's pop-out windows (`PopWindow.tsx`, `?pop=`) become sheets on a phone and Stage Manager or split-screen scenes on iPadOS. `popWindows.ts` asks the host `windowsSupported()`; the mobile host answers `false` on phones and `"scenes"` on iPad, and `openNativeWindow` maps to `UIApplication.requestSceneSessionActivation` there.

### 3.2 Native host shell responsibilities

* **Boot.** Start `libmini_core` on a background thread (`mini_core_start(profile_dir, config) -> runtime_info`) and wait for `ready`. Load the shell from the embedded bundle. Inject `window.__MINI__ = { token, platform: "ios" | "android", mobile: true, safeArea, pointer }` with a user script before any page script runs, never in the URL (as the desktop does).
* **Child webviews.** `host.webview` works as on desktop. The shell reports the iframe's rectangle and the native side places a child webview over it. On Android the child is a sibling `WebView` in a `FrameLayout` above the shell webview. Occlusion uses `WKWebView.takeSnapshot` or `View.drawToBitmap`.
* **Lifecycle.** On background, the host flushes SQLite, pauses worker timers and closes idle PTY proxies (§ 5). Scheduled services run only through `BGTaskScheduler` or `WorkManager` and are best-effort. The shell gets `visibility` events (CONTRACT § 5) so apps can pause.
* **Memory pressure.** The frame LRU (`state/frameLru.ts`) drops hidden app frames first, then Browser child webviews behind a snapshot. The host drops worker contexts that are idle for more than 60 s.
* **OS integration.** Share-sheet target ("Send to Mini" becomes an intent, CONTRACT intents), deep links `mini://open?app=…&view=…` (an app's accepted params are listed in the shell, `LINK_PARAMS` in `ui/shell/src/state/openLink.ts`; `docs/CONTRACT.md` § 5; on the desktop a clicked link is held by the host until the shell takes it, `crates/mini-host/src/links.rs`), notifications through `notify`, and the vault fills through the OS password autofill extension where the platform allows. A file opened from the system (iOS "Open in", the Files app, an Android `ACTION_VIEW`) becomes the standard `open.file {path, mime?, page?}` intent (D36, RD1): the host first grants the file to the scoped `host.fs` (a security-scoped bookmark or a SAF document), and the chooser offers only handlers whose `types` and `extensions` fit it, as on a desktop. Large files are read in ranges (RD2), so a phone never loads a whole book to open it.

### 3.3 Transport between shell and host

On desktop the shell talks to `http://127.0.0.1:<port>`. Mobile keeps that as the default, because the HTTP API, CORS for app tokens and WebSocket events all work unchanged. It adds a hardened option:

* **iOS:** `WKURLSchemeHandler` for `mini-host://`, which forwards requests to `mini-host` through the C ABI with no socket. WebSocket events become a streamed `mini-host://events` response or a `postMessage` channel.
* **Android:** `WebViewAssetLoader` plus `shouldInterceptRequest` for `https://appassets.mini/`, and `WebMessagePort` for events.

The SDK already reads the host URL from `hostUrl()`. A scheme host only changes that base. App iframes keep their opaque origin, and app tokens are still checked by `mini-host`.

## 4. Mobile and touch shell mode

### 4.1 Breakpoints

The shell picks a layout from the window's width, not from the device type. An iPad in split view behaves like a phone. The breakpoints extend today's `sidebarMode` (hidden under 800 px, rail under 1100 px):

| Width | Name | Layout |
| --- | --- | --- |
| < 640 px | **Phone stack** | One surface at a time, full screen. The sidebar becomes a **bottom bar** with up to five entries: the active workspace's pinned apps, then More. A **swipeable sheet switcher**: swipe up from the bottom bar or tap the stack button to see open views as cards, swipe a card to close it, tap one to bring it forward. The top band shrinks to title, island and ⌘K (a search button). Panes and the dock collapse into the stack, and `layout.mode` modes are the default. |
| 640–1024 px | **Tablet** | Two panes at most (`maxPanesFor`). The sidebar is a **slide-over** from the leading edge (today's `sidebarSheet`), pinned open at ≥ 900 px in landscape. A second app opens as a **split** (50/50, draggable divider) or a **slide-over** card on the trailing edge (iPadOS Slide Over feel), and the drag grip is 44 px wide. |
| > 1024 px | **Desktop panes** | Today's shell: sidebar, rail, up to three panes, dock, sidebar panel. |

`layout.mode` (X8) carries across: on a phone, `browser`, `harness` (Agent), `ide` and `terminal` choose what the stack opens first. `shell` shows the bottom bar plus the switcher.

### 4.2 Adaptive density tokens (`@mini/kit`)

Shipped: the kit's tokens by Lane 2, the shell's adoption as NU4 (strategy document § 9.2). Density follows the **pointer**, not the width, so a laptop with a touchscreen stays dense under the mouse. `html[data-pointer]` is the switch a host can force: the kit's `platform.ts` writes it from the same media query, and when it is set it wins (it replaces the `data-density="touch"` this section first proposed).

```css
:root { --hit: 28px; --hit-sm: 24px; --icon-hit: 26px; --row: 28px; --field-h: 30px; --menu-row: 24px; --seg-h: 24px; --field-fs: var(--fs-body); }
@media (pointer: coarse) {
  :root:not([data-pointer="fine"]) { --hit: 44px; --hit-sm: 40px; --icon-hit: 40px; --row: 40px; --field-h: 44px; --menu-row: 40px; --seg-h: 40px; --field-fs: max(16px, var(--fs-body)); }
}
:root[data-pointer="coarse"] { /* the same values: a host, or a test, chooses touch density */ }
```

* Every interactive kit part sizes its target with the tokens as a `min-height` (a button's `min-width` too, so a short label is a full target). Glyphs keep their size; padding grows to fill the area. Body text does not grow with the pointer: text size is its own setting (§ 4.4).
* Shell parts read the tokens with their design size as the floor: sidebar rows (`.sb-item`) are `min-height: max(32px, var(--row))`, 32 px under a mouse and 40 under a finger; the top band's island grows from 30 to 44 px and stays centred in the 48 px band; pane headers go from 36 to 44 px with 24 to 40 px buttons. No shell CSS has a pointer media query of its own (`ui/shell/src/frame/density.ui.test.ts` works the sizes out under both densities; `density.browser.mjs` measures them in Chrome, including a touch phone).
* Drag-to-reorder on touch starts with a **long press (350 ms)** and gives haptic feedback through the host (`navigator.vibrate` on Android, `UIImpactFeedbackGenerator` on iOS through a bridge message). Plain swipes keep scrolling. Alt+↑/↓ stays the keyboard path, and an iPad with a keyboard gets it too. (Not built: NU6, NU10.)
* Hover-only controls (`.sb-hov`) are always visible under `pointer: coarse`, or move into a long-press menu. (Not built: the sidebar's close buttons are still hover-only; the row's context menu has the same commands. The 14 px disclosure button needs a touch gutter, a design decision for NU6.)
* Motion keeps the same rules: transform and opacity only, `prefers-reduced-motion` / `data-motion="reduced"` turn movement into fades, and the sheet switcher's card physics falls back to a cross-fade.

### 4.3 Safe areas and the virtual keyboard

Shipped as NU5 (strategy document § 9.2), except the bottom bar (NU6) and the apps' `viewport` events.

* The shell sets `viewport-fit=cover`. Chrome uses `env(safe-area-inset-*)` through the kit's `--safe-*` tokens: the top band pads `inset-top`, the sidebar pads `inset-top`, `inset-bottom` and `inset-left` (and grows by the left inset, so a landscape rail keeps its width), the panes, the slide-over sheet, the palette, the launcher, the lightbox and first run keep clear of all four, and the bottom bar will pad `inset-bottom`.
* **Heights.** Full-height surfaces use the kit's `--dvh` (1 % of the dynamic viewport, `1vh` on an engine without `dvh`, so no declaration is ever dropped there) instead of `vh`, which phones measure with their toolbars hidden.
* **Keyboard.** The shell turns `visualViewport` resize and scroll events into `--kb` (the keyboard's height over the page) and `--vvh` (the height left visible) on `<html>` (`ui/shell/src/frame/viewport.ts`); a pinch zoom reports no keyboard. `--kb` falls back to `env(keyboard-inset-height)` where a host lets the keyboard overlay the page (the VirtualKeyboard API's `overlaysContent`), which Mini does not turn on. `--bottom-inset` is whichever of the home indicator and the keyboard is taller: the palette, the launcher, dialogs, side and bottom sheets and toasts end 8 to 12 px above it, menus fit inside `--vvh`, and the focused field is scrolled into view with `scrollIntoView({ block: "nearest" })` when the keyboard comes up. Apps will get the inset in `viewport` events so a terminal or editor can resize its rows (not built: it needs a `BridgeMessage` and a CONTRACT § 5 entry).
* ⌘K stays: a hardware keyboard sends it as on desktop. On touch, the search button in the top band and a two-finger swipe down open the palette. The palette becomes a full-height sheet under 640 px, keeps its combobox and listbox semantics (Z1) and shows 44 px options.

### 4.4 Accessibility on mobile

VoiceOver and TalkBack read the same ARIA the desktop does. Sidebar reorder announces through the sidebar's polite live region. A screen-reader person reorders with the rotor's actions ("Move up", "Move down"), which the native host exposes as `accessibilityCustomActions` that send the same `sidebar.move` command. Dynamic Type and Android font scale map to `--text-scale` (NU8): the host writes it on `<html>` from the OS size, clamped to 1–1.46 (a 13–19 px body), until the person picks a size in Settings › General › Text size, which then wins on that device. Every type token is a multiple of it, text controls have minimum heights rather than fixed ones, and rows grow with the text. (Shipped: the variable, the type tokens, the setting and the minimum heights; not built: the host side, and app frames following the size, which needs a `BridgeMessage`.)

## 5. Capability degradation and remote host pairing

### 5.1 What a phone cannot do

iOS forbids spawning processes and PTYs in third-party apps, and Android sandboxes them heavily (no `fork`/`exec` of arbitrary binaries from app storage on API 29+, W^X for downloaded executables). So the mobile host does **not** grant:

| Capability | iOS | Android | Mobile host answer |
| --- | --- | --- | --- |
| `host.pty` | Not available | Not available (W^X, no bundled shell worth offering) | `unavailable` with `reason: "platform"`, plus pairing offer |
| `host.process` | Not available | Bundled, allow-listed tools only (none by default) | Same |
| `host.fs` | App container plus files the person picks (UIDocumentPicker, security-scoped bookmarks) | App storage plus SAF documents | Granted with narrower roots; the review says so |
| `host.webview` | Yes | Yes | Granted |
| `net.fetch`, `storage.kv`, `storage.person`, `vault`, `model`, `notify` | Yes | Yes | Granted (a local model only if a small one fits; otherwise providers). `storage.person` keeps its rules: local, sealed, readable in every context, written from an organisation context only with `aboutMe: true` |
| `open.file` intent | Yes ("Open in", Files) | Yes (`ACTION_VIEW`, SAF) | Handled: the picked file is granted to the scoped `host.fs` first, then offered to handlers that declare its type (RD1) |

The contract gets one additive field. `GET /api/v1/capabilities` (HOST_API) lists each capability with `{ available: boolean, reason?: "platform" | "policy" | "paired", via?: hostId }`. The install review shows "Needs a computer for Terminal sessions" instead of a permission the device cannot honour. An app that *requires* `host.pty` installs as **remote-only** (§ 5.2), or the review says it cannot run here.

### 5.2 Routing to a paired desktop or an org runner

A phone can **pair** with a desktop running `mini` or `mini serve`, or with an org **workspace runner** (a headless `mini serve` the org operates, listed by the portal). Capabilities the phone lacks are then served remotely:

1. **Pairing.** The desktop shows a QR code in Settings › Devices with `{ hostId, endpoint (LAN address or portal relay), one-time code, public key }`. The phone scans it, and both sides run a Noise XX handshake bound to the code (no trust on first use). The result is a device grant on the desktop, `actor: device:<id>`, scoped to the person and revocable there. Over the portal relay the traffic stays end-to-end encrypted, and the portal sees only ciphertext and timing.
2. **Routing rule.** The phone's dispatcher sends an action or capability call to the paired host when (a) the capability is `available: false, reason: "platform"` locally and (b) a paired host or runner in the active context grants it. The call carries the original actor (`user` or `agent:<run>`) plus `via: device:<id>`. The remote host runs its normal grant check and approval requests, so a phone cannot do on the desktop what the person could not do sitting there. Requests that need approval show on both devices, and the first answer wins.
3. **What moves.** `host.pty` sessions run on the remote host. The Terminal app's UI on the phone streams the PTY over the paired channel (the same `pty_stream` frames the desktop uses, compressed). `host.process` jobs return their bounded output. Files stay where they are: the phone shows remote `host.fs` roots labelled with the computer's name.
4. **Org runners.** In an org workspace the portal can name a runner for the workspace. Phones in that context route there by default, under org policy (`devices.allowRemoteRunner`) and the audit log (PA9).
5. **Offline.** With no paired host reachable, remote-only views show an empty state: "Terminal needs your Mac. Open Mini on it or pair a computer in Settings › Devices." Agent runs that need a PTY step pause as a request until a host is reachable or the person cancels.

### 5.3 What the shell shows

* **Hide, don't break.** Palette commands, sidebar entries and app actions whose capability is unavailable and unrouted are left out of `buildItems` and of `PALETTE_COMMANDS.available()`, the same way layout-mode commands hide when their app is missing.
* **Say where it runs.** A routed view's pane header and the sidebar row show a small "on <computer>" label and a link glyph, and the island shows when a remote session is active.
* **Layout modes.** `layout.mode: "terminal"` on a phone opens Terminal attached to the paired host. With none, it falls back to `shell` with a toast that says why.
* **External agents.** `mini mcp` on a phone is not offered. External agents reach a phone's data only through the paired desktop's MCP endpoint, as `external:<id>` under the phone owner's grants.

### 5.4 Reviewing from a phone without Mini

Someone who has no Mini on their phone can still review a request: the Portal serves a phone page at `/review` (`crates/mini-portal/src/review_page.rs`). It shows the request, its files and the decision, and lets them approve, request changes or comment. Actions that still need the desktop are labelled on the page instead of hidden: opening the board, editing the task, moving it, reading file changes or a diff, and running agent work.

Test status: `tools/e2e/phone-review.e2e.mjs` checks the page against a disposable Portal in headless Chrome on a 390 × 844 touch viewport (layout, target sizes, focus order, the accessibility tree and the page's behaviour). No real phone and no VoiceOver or TalkBack run has been done, so touch target size, zoom and what a screen reader announces are measured in the DOM only.

## 6. Build and test plan

| Step | Scope | Check |
| --- | --- | --- |
| M0 | `mini-caps` `mobile` feature; `mini-host` without `mini-desktop`; uniffi C ABI `mini_core_start/stop/handle_request` | `cargo build --target aarch64-apple-ios` and `aarch64-linux-android` in CI; contract golden tests unchanged |
| M1 | iOS and Android host shells with one webview, loopback transport | The shell boots on a simulator or emulator; `tools/shell-shots.mjs` gains phone (390×844) and tablet (820×1180) sizes |
| M2 | Breakpoints, bottom bar, sheet switcher, safe areas, keyboard inset (safe areas and the inset are done: NU5) | `tools/ui-audit.mjs` target-size check at 44 px under `pointer: coarse`; no horizontal scroll at 320 px. Until then `ui/shell/src/frame/density.browser.mjs` checks 40 px targets on a 390 × 844 touch phone, the notch, the home indicator and the keyboard against the real CSS |
| M3 | Capability availability field, install-review copy, hide-don't-break in palette and sidebar | Unit tests for availability filtering; a review fixture for a `host.pty` app on mobile |
| M4 | Pairing (QR, Noise XX, device grants, relay), PTY streaming, approvals on both devices | E2E: phone pairs, runs `terminal.run.v1` on the desktop, the approval appears on both, revoke cuts the session |
| M5 | Scheme transport, Keychain and Keystore `mini-seal` keys, biometric unlock, OS autofill | Sealed store unreadable after key revoke; scheme host passes the HOST_API conformance suite |

## 7. Open questions

1. Should a phone be able to *serve* (be a paired host for a tablet)? This proposal says no: phones are clients of pairing, and tablets may serve only capabilities they hold.
2. Can a local model ship on phones (a 1–3 B parameter model through Core ML or NNAPI), or are phones provider-only at first?
3. Background sync: does iOS background refresh cover `sidebar.changed` catch-up, or does the portal send silent pushes?
4. Do org policies need a separate ceiling for mobile devices (`devices.mobile.*`) or do the current device keys cover it?
