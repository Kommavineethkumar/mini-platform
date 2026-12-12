# Engine performance phase (bottleneck #10): what landed, what others must wire

Scope: `crates/mini-host/src/engines/chromium/**` (+ the `prewarm_default` hook in `engines/mod.rs`), `apps/browser/src/engines/`,
`apps/browser/src/thumbs.ts`. Nothing is committed.

## 1. Binary frame transport

Landed:
- `crates/mini-host/src/engines/chromium/frame_wire.rs`: `encode_fields(&Value) -> Option<Vec<u8>>` turns the fields of a
  `webview.frame` event into a binary message: a 36-byte little-endian header (magic `MWF1`, mime, flags, id/cursor lengths,
  seq, generation, width, height, scale, offsetTop, pageScale), then the id, the cursor, and the raw JPEG. It returns `None` when the
  frame can't be carried that way, so the caller falls back to text. 3 tests.
- `apps/browser/src/engines/frameWire.ts`: `parseWireFrame` / `isWireFrame` / `encodeWireFrame`, using the same layout. The image is a
  view into the message buffer, with no copy. 5 tests, including the byte layout the Rust test checks.
- `offscreen.ts`: `FrameEvent.data` is `string | Uint8Array`. `decodeFrame` passes bytes straight to `createImageBitmap`, and base64
  uses `Uint8Array.fromBase64` where available. `startFrames` accepts both a parsed text event and a raw `ArrayBuffer`/view.
  The old text path is unchanged, so existing hosts and tests keep working.

Not yet switched on. This needs files outside my scope:
- `state.rs`: give `Frame` an optional `bin: Option<bytes::Bytes>`. In `HostState::send_frame`, fill it from
  `engines::chromium::frame_wire::encode_fields(&event.data)`, and only when a receiver negotiated binary.
- `ws.rs`: on the frame bus, a socket opened with `?frames=binary` sends `Message::Binary(frame.bin)` when it is present, and
  `Message::Text(frame.text)` otherwise. Other sockets stay on text, which is how the two sides negotiate.
- `sdk/js/src/events.ts` (`EventsSocket`): for the frame subscription, add `frames=binary` to the URL, set
  `ws.binaryType = "arraybuffer"`, and dispatch an `ArrayBuffer` whose first 4 bytes are `MWF1` to the `webview.frame` subscribers
  as it is. The Browser already accepts that. The `appId` filter moves to the host, which already scopes the bus per app.

## 2. Pixel count

Landed in `chromium.rs` / `interaction.rs`: every tab renders and streams at `stream_scale(scale) = min(scale, MAX_STREAM_SCALE = 2)`.
That applies to `setDeviceMetricsOverride.deviceScaleFactor`, to the screencast `maxWidth`/`maxHeight` (visible box × capped scale),
and to the scale reported with each frame. `--force-device-scale-factor=2` is still a launch flag on macOS, but every page
overrides it per tab, so it only sets the default before the first override.
Not done: lowering quality during scroll. That needs a scroll signal from the Browser (`pages.ts`) to restart the screencast.

## 3. Thumbnails

Landed in `thumbs.ts`:
- `shrinkSource(src)` scales any canvas, bitmap, or image once to 200 px with `createImageBitmap(..., {resizeWidth})`.
- It then encodes only that small image as JPEG with `OffscreenCanvas.convertToBlob`, falling back to `canvas.toBlob`. Encoding is
  async and never touches a full-size PNG.
- The output is the same format consumers already store: a `data:image/jpeg` URL ≤ 64 KB, saved in the same kv entry.
- `maybeCapture`'s capture callback may now return `{ source }`. `shrink(png)` stays for hosts whose `capture` returns a PNG.

**Needed in `pages.ts` (≈ line 1882)**, the line that still encodes a full-size PNG on the main thread:
```ts
const cap = isOff(pages.value[tabId]) ? async () => ({ source: surfaceOf(id)?.canvas ?? null }) : () => wv.capture(id);
```

## 4. Lifecycle

Landed:
- `Chromium::prewarm(launch)`, plus `Engines::prewarm_default()`, starts the default engine's personal browser with no page.
  It returns `false` for the system webview.
- `Chromium::set_foreground(bool)`: while the app is in the foreground, `reap_idle` keeps personal browsers that have no pages.
  When the app goes to the background, it restarts their idle clock, and the 300 s teardown applies again.
- Test: `reap_idle_keeps_the_personal_browser_only_while_in_the_foreground`.
- `foreground` defaults to `false`, so behaviour is unchanged until it is wired.

**Needed in `crates/mini-desktop`**:
- Call `engines.set_foreground(focused)` on window focus and blur (or app activate and deactivate).
- About 2 s after the shell reports idle, spawn `engines.prewarm_default()`. Don't await it on the startup path, and ignore errors.
