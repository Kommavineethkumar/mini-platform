# Native Browser interaction evidence

Use a disposable fixture build on a visible desktop with provider discovery disabled. Keep an existing Mini session separate. The runner launches the binary with a temporary profile, serves a local page on loopback and deletes that profile after the test process exits. Run once per OS for the system webview. Allow a quiet half-second audio tone. Use synthetic text only.

## Existing coverage

| Check | What it measures |
| --- | --- |
| `tools/desktop-check.sh` and `crates/mini-desktop/scripts/smoke-linux.sh` | Linux CI runs the real window under Xvfb. It tests native page creation, shell hooks, page transfer, pop-out closure and the desktop bridge. |
| `crates/mini-desktop/scripts/align-linux.sh` | The alignment example checks native bounds within one pixel during layout changes, palette and menu occlusion, and pop-out placement. |
| `tools/e2e/native-address-focus-fixture.e2e.mjs` | An isolated Chrome test validates the focus fixture's trusted input rules. It supplies no native Mini result. |
| `crates/mini-desktop/README.md` and `docs/design/browser-chrome-in-topbar.md` | Platform-specific manual checks and the address click-away procedure. Building the Windows and macOS targets alone leaves these interactions unobserved. |

## Run one observed session

Use Node 22 or newer, a terminal, the full source revision of the executable and a new report path. Use the executable inside the application bundle on macOS. Replace the example values with the exact runtime, operating system input method and address field being exercised.

```sh
node tools/native-evidence.mjs run --binary "$MINI_BINARY" --revision "$REVISION" \
  --webview-version "$ENGINE_VERSION" --ime "$INPUT_METHOD" --address topbar --out linux.json
```

1. Open the printed loopback URL in the **system Browser** of the new Mini window. Use WebKitGTK on Linux, WKWebView on macOS and WebView2 on Windows. Keep the window active. Set the layout for the requested address field. Use `--address pane` in a separate run to test the in-pane address bar.
2. Open the address field and type an unsubmitted draft. Click **Page input** exactly once, then type lowercase **k** once. Check the address closes, the URL stays put and the page receives exactly one character. Extra keys or clicks invalidate the focus check.
3. In the other input, use a real OS input method to compose and commit a character. Confirm the candidate window is positioned beside the field and the committed text appears exactly once. Paste and direct insertion cannot replace a composition event.
4. Drag the pane divider until the page width changes. Compare all four edges while moving it. Check that clicks land where shown. Open Mini's command palette across the page. Check the overlay stays visible and interactive above the native content. Dismiss it and click the confirmation button on the page.
5. Click **Play a short quiet test tone**. Confirm the tone is heard once. The page records completion of its local Web Audio clock. It cannot hear the output.
6. Wait for **Ready**. Use Browser's **Move to new window** on this tab. Confirm the page appears in the pop-out only. Click **I am in the new Browser window** there and wait for **Move recorded**. Close the pop-out. Verify the original window has no orphaned page or blocked input, then quit only this test instance.
7. Type `observed` at the terminal only if all visual and audio checks were correct. Otherwise press Enter and keep the failed report with a note describing what happened. Reload to restart the page checks after a mistaken gesture. Use a new report file for each invocation.

The report contains the revision provided by the operator, binary SHA-256, OS, system engine and input method labels, observed booleans, page dimensions and process exit status. The fixture sends neither typed text nor audio. Window ownership, overlay visibility, runtime identification and audible playback require human observation. The JSON is an operator record and cannot authenticate a presenter or detect fabricated reports. Do not submit a hidden window, a headless browser, or a synthetic protocol test as desktop evidence.

## Check the release matrix

```sh
node tools/native-evidence.mjs verify --revision "$REVISION" linux.json macos.json windows.json
node --test tools/native-evidence.test.mjs
```

Verification requires one complete observed report for each platform at the same source revision. Use separate report sets for different address fields. Keep the original reports with the tested builds. The self-tests check collection and validation only. They do not start Mini.
